import { DurableObject } from 'cloudflare:workers';
import { newMatch, applyMove, viewFor } from './rules.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
const ROUTES = new Map([
  ['get', 'GET'],
  ['join', 'POST'],
  ['move', 'POST'],
  ['subscribe', 'POST'],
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

// Payload-less Web Push signed with a VAPID ES256 JWT. Returns null when push is not configured.
async function pushTo(env, endpoint) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) return null;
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
  return fetch(endpoint, {
    method: 'POST',
    headers: { TTL: '86400', Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}` },
  });
}

// One Durable Object per game code; all state lives in its storage under 'game'.
export class Game extends DurableObject {
  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1);
    try {
      const body = await request.json();
      const handlers = { create: this.create, join: this.join, get: this.get, move: this.move, subscribe: this.subscribe };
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

  async create({ code, name, players = 2 }) {
    if (await this.ctx.storage.get('game')) throw new HttpError(409, 'Code taken, try again');
    if (![2, 3, 4].includes(players)) throw new HttpError(400, 'Choose 2, 3 or 4 players');
    const names = Array(players).fill(null);
    names[0] = cleanName(name);
    const game = { code, names, state: null, subs: Array(players).fill(null) };
    await this.ctx.storage.put('game', game);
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
    if (!game.names.includes(null)) game.state = newMatch(Math.random, game.names.length);
    await this.ctx.storage.put('game', game);
    await this.notifyOthers(game, free);
    return payload(game, free);
  }

  async get({ name }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    return payload(game, seat);
  }

  async move({ name, move }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    if (!game.state) throw new HttpError(400, 'Waiting for the other player to join');
    const prev = game.state;
    try {
      game.state = applyMove(prev, seat, move);
    } catch (e) {
      throw new HttpError(400, e.message);
    }
    await this.ctx.storage.put('game', game);
    const s = game.state;
    if (s.phase !== prev.phase || s.handNo !== prev.handNo) await this.notifyOthers(game, seat);
    else if (s.turn !== prev.turn) await this.notify(game, s.turn);
    return payload(game, seat);
  }

  async subscribe({ name, subscription }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    checkEndpoint(subscription?.endpoint);
    game.subs[seat] = { endpoint: subscription.endpoint };
    await this.ctx.storage.put('game', game);
    return { ok: true };
  }

  // One at a time: notify() may rewrite the saved game.
  async notifyOthers(game, seat) {
    for (let p = 0; p < game.names.length; p++) if (p !== seat) await this.notify(game, p);
  }

  // Push failures never fail the move; subscriptions the service reports gone are dropped.
  async notify(game, seat) {
    const sub = game.subs[seat];
    if (!sub) return;
    try {
      const res = await pushTo(this.env, sub.endpoint);
      if (res && (res.status === 404 || res.status === 410)) {
        // Re-read: moves may have been saved while the push was in flight.
        const latest = await this.ctx.storage.get('game');
        latest.subs[seat] = null;
        await this.ctx.storage.put('game', latest);
      }
    } catch (e) {
      console.error('push failed', e);
    }
  }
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
        return stub.fetch('https://game/create', { method: 'POST', body: JSON.stringify({ code: newId, name: body.name, players: body.players }) });
      }

      if (!/^[a-z0-9]{8}$/.test(code) || ROUTES.get(action) !== request.method) throw new HttpError(404, 'Not found');
      const body = request.method === 'GET' ? { name: url.searchParams.get('name') } : await readBody(request);
      const stub = env.GAME.get(env.GAME.idFromName(code));
      return stub.fetch(`https://game/${action}`, { method: 'POST', body: JSON.stringify({ ...body, code }) });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};
