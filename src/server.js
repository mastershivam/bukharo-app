import { DurableObject } from 'cloudflare:workers';
import { newMatch, applyMove, viewFor, normRules } from './rules.js';
import { summarize, logKey, overview } from './log.js';
import { isOpen, markAway, markSeen } from './presence.js';
import { cleanChat, appendChat } from './chat.js';
import { encryptPayload } from './push.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
const ROUTES = new Map([
  ['get', 'GET'],
  ['join', 'POST'],
  ['move', 'POST'],
  ['subscribe', 'POST'],
  ['away', 'POST'],
  ['chat', 'POST'],
  ['log', 'GET'],
  ['metrics', 'GET'],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const cleanName = (n) => {
  const name = typeof n === 'string' ? n.trim() : '';
  if (!name || name.length > 20) throw new HttpError(400, 'Name must be 1-20 characters');
  return name;
};

// Returns the seat (0 or 1) for a name, case-insensitive, or -1.
const seatOf = (names, name) =>
  typeof name === 'string' && name.trim()
    ? names.findIndex((n) => n !== null && n.toLowerCase() === name.trim().toLowerCase())
    : -1;

const payload = (game, seat) => ({
  code: game.code,
  players: game.names,
  view: game.state ? viewFor(game.state, seat) : null,
});

function newCode() {
  let out = '';
  while (out.length < 8) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 252) out += ALPHABET[b % 36]; // 252 = 36 * 7, avoids modulo bias
  }
  return out;
}

const b64url = (data) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function checkEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new HttpError(400, 'Bad push subscription');
  }
  const ok = url.protocol === 'https:' && PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h));
  if (!ok) throw new HttpError(400, 'Unsupported push service');
  return url;
}

// Whether a state still has a turn to take (the client's rowIsMyTurn uses the same rule).
const isActive = (s) => s.phase !== 'handOver' && s.phase !== 'matchOver';

// Web Push signed with a VAPID ES256 JWT. Without a body the push carries no payload. With one,
// it is encrypted for the device, which needs the subscription keys (older subscriptions have none).
async function pushTo(env, sub, body) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) return null;
  const endpoint = sub.endpoint;
  const url = checkEndpoint(endpoint);
  const key = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(env.VAPID_PRIVATE_JWK),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(
    JSON.stringify({
      aud: url.origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: env.VAPID_SUBJECT || 'mailto:admin@example.com', // RFC 8292 requires a sub claim
    }),
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${claims}`));
  const jwt = `${head}.${claims}.${b64url(sig)}`;
  const headers = { TTL: '86400', Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}` };
  if (body && sub.p256dh && sub.auth) {
    headers['Content-Encoding'] = 'aes128gcm';
    return fetch(endpoint, { method: 'POST', headers, body: await encryptPayload(body, sub.p256dh, sub.auth) });
  }
  return fetch(endpoint, { method: 'POST', headers });
}

// One Durable Object per game code; all state lives in its storage under 'game'.
export class Game extends DurableObject {
  // push endpoint -> time of that device's last poll. Memory only: a restart just means a push is sent.
  seenAt = new Map();

  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1);
    try {
      const body = await request.json();
      const handlers = {
        create: this.create,
        join: this.join,
        get: this.get,
        move: this.move,
        subscribe: this.subscribe,
        away: this.away,
        chat: this.chat,
        log: this.log,
        metrics: this.metrics,
        stats: this.stats,
      };
      if (!Object.hasOwn(handlers, op)) throw new HttpError(404, 'Not found');
      return json(await handlers[op].call(this, body));
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  }

  async need() {
    const game = await this.ctx.storage.get('game');
    if (!game) throw new HttpError(404, 'Game not found');
    return game;
  }

  async create({ code, name, players = 2, rules }) {
    if (await this.ctx.storage.get('game')) throw new HttpError(409, 'Code taken, try again');
    if (![2, 3, 4, 5, 6].includes(players)) throw new HttpError(400, 'Choose 2 to 6 players');
    const names = Array(players).fill(null);
    names[0] = cleanName(name);
    const game = { code, names, state: null, subs: Array(players).fill(null), rules: normRules(rules) };
    await this.record({ type: 'create', seat: 0, name: names[0], ok: true, players }, game);
    return { code };
  }

  async join({ name }) {
    const game = await this.need();
    const cleaned = cleanName(name);
    const seat = seatOf(game.names, cleaned);
    if (seat >= 0) return payload(game, seat); // rejoin
    const free = game.names.indexOf(null);
    if (free < 0) throw new HttpError(409, 'Game is full');
    game.names[free] = cleaned;
    const started = !game.names.includes(null);
    if (started) game.state = newMatch(Math.random, game.names.length, game.rules);
    await this.record(
      { type: 'join', seat: free, name: cleaned, ok: true, started, handNo: null, handNoAfter: started ? 1 : null, phaseAfter: started ? 'play' : null },
      game,
    );
    await this.notifyOthers(game, free);
    return payload(game, free);
  }

  async get({ name, endpoint }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    markSeen(this.seenAt, endpoint, Date.now());
    return { ...payload(game, seat), chat: (await this.ctx.storage.get('chat')) ?? [] };
  }

  async move({ name, move }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    if (!game.state) throw new HttpError(400, 'Waiting for the other player to join');
    const prev = game.state;
    let next;
    try {
      next = applyMove(prev, seat, move);
    } catch (e) {
      const type = typeof move?.type === 'string' ? move.type.slice(0, 20) : null;
      await this.record({ type, seat, name: game.names[seat], ok: false, error: e.message, handNo: prev.handNo, handNoAfter: prev.handNo, phaseAfter: prev.phase });
      throw new HttpError(400, e.message);
    }
    game.state = next;
    const ended = next.phase !== prev.phase && (next.phase === 'handOver' || next.phase === 'matchOver');
    await this.record(
      {
        type: move.type,
        seat,
        name: game.names[seat],
        ok: true,
        move,
        handNo: prev.handNo,
        handNoAfter: next.handNo,
        phaseBefore: prev.phase,
        phaseAfter: next.phase,
        turnAfter: next.turn,
        scores: ended ? next.summary.scores : null,
        winner: ended ? next.summary.winner : null,
      },
      game,
    );
    const s = next;
    if (s.phase !== prev.phase || s.handNo !== prev.handNo) await this.notifyOthers(game, seat);
    else if (s.turn !== prev.turn) await this.notify(game, s.turn, isActive(s));
    return payload(game, seat);
  }

  async subscribe({ name, subscription }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    checkEndpoint(subscription?.endpoint);
    const keys = subscription.keys ?? {};
    const hasKeys = typeof keys.p256dh === 'string' && typeof keys.auth === 'string';
    game.subs[seat] = { endpoint: subscription.endpoint, ...(hasKeys ? { p256dh: keys.p256dh, auth: keys.auth } : {}) };
    await this.record({ type: 'subscribe', seat, name: game.names[seat], ok: true }, game);
    return { ok: true };
  }

  // The app went to the background: this device stops counting as open at once.
  async away({ name, endpoint }) {
    const game = await this.need();
    if (seatOf(game.names, name) < 0) throw new HttpError(403, 'Not a player in this game');
    markAway(this.seenAt, endpoint);
    return { ok: true };
  }

  // Table chat: the stored list keeps the newest 50; the log keeps every message.
  async chat({ name, text }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    let clean;
    try {
      clean = cleanChat(text);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    const seq = ((await this.ctx.storage.get('logSeq')) ?? 0) + 1;
    const at = Date.now();
    const msg = { id: seq, seat, name: game.names[seat], text: clean, at };
    const chat = appendChat((await this.ctx.storage.get('chat')) ?? [], msg);
    await this.ctx.storage.put({ chat, logSeq: seq, [logKey(seq)]: { seq, at, type: 'chat', seat, name: msg.name, ok: true, text: clean } });
    return { ok: true, id: seq };
  }

  // Appends one entry to the game log. Pass the game to save it in the same write.
  async record(entry, game) {
    const seq = ((await this.ctx.storage.get('logSeq')) ?? 0) + 1;
    const items = { [logKey(seq)]: { seq, at: Date.now(), ...entry }, logSeq: seq };
    if (game) items.game = game;
    await this.ctx.storage.put(items);
  }

  async entries() {
    return [...(await this.ctx.storage.list({ prefix: 'log:' })).values()];
  }

  async log({ name }) {
    const game = await this.need();
    if (seatOf(game.names, name) < 0) throw new HttpError(403, 'Not a player in this game');
    return { code: game.code, entries: await this.entries() };
  }

  // Dashboard only: reached through the Worker, which checks the password first.
  async stats() {
    const game = await this.need();
    return { code: game.code, metrics: summarize(game, await this.entries()) };
  }

  async metrics({ name }) {
    const game = await this.need();
    if (seatOf(game.names, name) < 0) throw new HttpError(403, 'Not a player in this game');
    return { code: game.code, metrics: summarize(game, await this.entries()) };
  }

  // One at a time: notify() may rewrite the saved game.
  async notifyOthers(game, seat) {
    const s = game.state;
    for (let p = 0; p < game.names.length; p++) if (p !== seat) await this.notify(game, p, Boolean(s) && p === s.turn && isActive(s));
  }

  // Push failures never fail the move; subscriptions the service reports gone are dropped.
  // turn: this push tells the player it is now their turn, so the device sets its badge.
  async notify(game, seat, turn = false) {
    const sub = game.subs[seat];
    if (!sub) return;
    // The subscribed device has the app open and shows the change itself.
    if (isOpen(this.seenAt, sub.endpoint, Date.now())) {
      await this.record({ type: 'skip', seat, name: game.names[seat], ok: true, reason: 'open' });
      return;
    }
    try {
      const res = await pushTo(this.env, sub, turn ? JSON.stringify({ turn: true }) : null);
      if (res) await this.record({ type: 'push', seat, name: game.names[seat], ok: res.ok, status: res.status });
      if (res && (res.status === 404 || res.status === 410)) {
        // Re-read: moves may have been saved while the push was in flight.
        const latest = await this.ctx.storage.get('game');
        latest.subs[seat] = null;
        await this.ctx.storage.put('game', latest);
      }
    } catch (e) {
      console.error('push failed', e);
      await this.record({ type: 'push', seat, name: game.names[seat], ok: false, error: String(e?.message ?? e) }).catch(() => {});
    }
  }
}

// Index of every game code, so the dashboard can find them. One instance for all games.
export class Index extends DurableObject {
  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1);
    try {
      if (op === 'add') {
        const { code } = await request.json();
        await this.ctx.storage.put(`code:${code}`, Date.now());
        return json({ ok: true });
      }
      if (op === 'list') {
        const map = await this.ctx.storage.list({ prefix: 'code:' });
        return json({ codes: [...map.keys()].map((k) => k.slice('code:'.length)) });
      }
      throw new HttpError(404, 'Not found');
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  }
}

// Metrics for every indexed game. Needs APP_PASSWORD, so the codes are never open to strangers.
async function dashboard(env) {
  if (!env.APP_PASSWORD) throw new HttpError(403, 'Set APP_PASSWORD to use the dashboard');
  const index = env.INDEX.get(env.INDEX.idFromName('all'));
  const { codes } = await (await index.fetch('https://index/list', { method: 'POST', body: '{}' })).json();
  const found = await Promise.all(
    codes.map(async (code) => {
      const res = await env.GAME.get(env.GAME.idFromName(code)).fetch('https://game/stats', { method: 'POST', body: JSON.stringify({ code }) });
      return res.ok ? (await res.json()).metrics : null;
    }),
  );
  const games = found.filter(Boolean);
  return json({ overview: overview(games), games, generatedAt: Date.now() });
}

async function readBody(request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Expected a JSON object');
  return body;
}

// Hashing first gives equal-length inputs for the constant-time compare.
async function samePassword(given, expected) {
  const hash = (v) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return crypto.subtle.timingSafeEqual(await hash(given ?? ''), await hash(encodeURIComponent(expected)));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 }); // assets handled by platform
    try {
      // shortcut: one shared password, no rate limit; use a long one, add accounts if strangers matter.
      if (env.APP_PASSWORD && !(await samePassword(request.headers.get('x-password'), env.APP_PASSWORD))) {
        throw new HttpError(401, 'Wrong password');
      }
      if (url.pathname === '/api/dashboard' && request.method === 'GET') return await dashboard(env);
      if (url.pathname === '/api/push/key' && request.method === 'GET') {
        return json({ key: env.VAPID_PUBLIC_KEY || null });
      }
      const [, , res, code, action = 'get'] = url.pathname.split('/');
      if (res !== 'games') throw new HttpError(404, 'Not found');

      if (!code) {
        if (request.method !== 'POST') throw new HttpError(404, 'Not found');
        const body = await readBody(request);
        const newId = newCode();
        const stub = env.GAME.get(env.GAME.idFromName(newId));
        const res = await stub.fetch('https://game/create', { method: 'POST', body: JSON.stringify({ code: newId, name: body.name, players: body.players, rules: body.rules }) });
        if (res.ok) await env.INDEX.get(env.INDEX.idFromName('all')).fetch('https://index/add', { method: 'POST', body: JSON.stringify({ code: newId }) });
        return res;
      }

      if (!/^[a-z0-9]{8}$/.test(code)) throw new HttpError(404, 'Not found');
      // Lists a game created before the index existed. Reads the game only; its state is not changed.
      if (action === 'index' && request.method === 'POST') {
        const found = await env.GAME.get(env.GAME.idFromName(code)).fetch('https://game/stats', { method: 'POST', body: JSON.stringify({ code }) });
        if (!found.ok) return found;
        await env.INDEX.get(env.INDEX.idFromName('all')).fetch('https://index/add', { method: 'POST', body: JSON.stringify({ code }) });
        return json({ ok: true, code });
      }
      if (ROUTES.get(action) !== request.method) throw new HttpError(404, 'Not found');
      const body =
        request.method === 'GET' ? { name: url.searchParams.get('name'), endpoint: url.searchParams.get('endpoint') } : await readBody(request);
      const stub = env.GAME.get(env.GAME.idFromName(code));
      return stub.fetch(`https://game/${action}`, { method: 'POST', body: JSON.stringify({ ...body, code }) });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};
