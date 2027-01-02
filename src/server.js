import { DurableObject } from 'cloudflare:workers';
import { newMatch, applyMove, viewFor, normRules, leaveSeat, joinSeat } from './rules.js';
import { summarize, logKey, overview } from './log.js';
import { isOpen, markAway, markSeen } from './presence.js';
import { cleanChat, appendChat, chatFresh, CHAT_TTL_MS } from './chat.js';
import { encryptPayload } from './push.js';
import { freeSeat, mergeAccountGames, leaveAccountGame } from './leave.js';
import { gameStats, accountStats } from './stats.js';
import { cbor, derToRaw, unb64, b64url } from './webauthn.js';
import { cleanPrefs } from './prefs.js';
import { tokenHash, newSeatCode } from './seats.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
const ROUTES = new Map([
  ['get', 'GET'],
  ['info', 'GET'],
  ['reseat', 'POST'],
  ['join', 'POST'],
  ['leave', 'POST'],
  ['move', 'POST'],
  ['subscribe', 'POST'],
  ['away', 'POST'],
  ['chat', 'POST'],
  ['prefs', 'POST'],
  ['log', 'GET'],
  ['metrics', 'GET'],
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Adds one to today's count for an event (sign-ins, account changes, browser errors). Only the event name and the day are stored.
const count = (env, name) =>
  env.INDEX.get(env.INDEX.idFromName('all'))
    .fetch('https://index/count', { method: 'POST', body: JSON.stringify({ name }) })
    .catch(() => {});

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
  players: game.state ? game.names.map((n) => n ?? 'Empty seat') : game.names,
  view: game.state ? viewFor(game.state, seat) : null,
  prefs: game.prefs?.[seat] ?? null, // this seat's own hand order and staged groups
});

function newCode() {
  let out = '';
  while (out.length < 8) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 252) out += ALPHABET[b % 36]; // 252 = 36 * 7, avoids modulo bias
  }
  return out;
}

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

// Google sign-in. The client sends Google's ID token; we check its signature against Google's published keys,
// then its issuer, audience and expiry. The account id is the Google subject, prefixed so it never clashes.
const GOOGLE_ISS = ['accounts.google.com', 'https://accounts.google.com'];
let googleKeys = { at: 0, keys: [] };
const jsonPart = (s) => JSON.parse(new TextDecoder().decode(unb64(s)));

async function googleKey(kid) {
  if (Date.now() - googleKeys.at > 3600e3 || !googleKeys.keys.some((k) => k.kid === kid)) {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    if (!res.ok) throw new HttpError(503, 'Could not reach Google to check sign-in');
    googleKeys = { at: Date.now(), keys: (await res.json()).keys };
  }
  return googleKeys.keys.find((k) => k.kid === kid) ?? null;
}

async function googleUser(credential, clientId) {
  if (!clientId) throw new HttpError(503, 'Google sign-in is not set up');
  const parts = typeof credential === 'string' ? credential.split('.') : [];
  if (parts.length !== 3) throw new HttpError(401, 'Bad sign-in');
  let header, claims;
  try {
    header = jsonPart(parts[0]);
    claims = jsonPart(parts[1]);
  } catch {
    throw new HttpError(401, 'Bad sign-in');
  }
  if (header.alg !== 'RS256') throw new HttpError(401, 'Bad sign-in');
  const jwk = await googleKey(header.kid);
  if (!jwk) throw new HttpError(401, 'Bad sign-in');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  const fresh = typeof claims.exp === 'number' && claims.exp * 1000 > Date.now();
  if (!ok || !fresh || !GOOGLE_ISS.includes(claims.iss) || claims.aud !== clientId || !claims.sub) {
    throw new HttpError(401, 'Bad sign-in');
  }
  return { sub: `google:${claims.sub}`, name: String(claims.given_name || claims.name || 'Player').slice(0, 20) };
}


// Passkeys (WebAuthn). Sign-in only: no attestation check ("none"), ES256 keys, discoverable credentials.
// Challenges are kept for five minutes and used once. Credentials live in the Index object under pk:<id>.
const CHALLENGE_MS = 5 * 60e3;

const sha256 = (bytes) => crypto.subtle.digest('SHA-256', bytes);
const eq = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);
const rand = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function passkeys(request, env, url, call) {
  const rpId = url.hostname;
  const origin = url.origin;
  const body = await readBody(request);
  const fresh = async (challenge) => {
    const { at } = await call('chal/take', { challenge });
    if (!at || Date.now() - at > CHALLENGE_MS) throw new HttpError(401, 'Sign-in expired, try again');
  };
  const clientData = (b64, type) => {
    const cd = JSON.parse(new TextDecoder().decode(unb64(b64)));
    if (cd.type !== type || cd.origin !== origin) throw new HttpError(401, 'Bad sign-in');
    return cd;
  };

  if (url.pathname === '/api/auth/passkey/register-options') {
    const challenge = rand(32);
    await call('chal/put', { challenge, at: Date.now() });
    return json({ challenge, rpId, userId: rand(16) });
  }
  if (url.pathname === '/api/auth/passkey/register') {
    const name = String(body.name ?? '').trim().slice(0, 20) || 'Player';
    const cd = clientData(body.response?.clientDataJSON ?? '', 'webauthn.create');
    if (cd.challenge !== body.challenge) throw new HttpError(401, 'Bad sign-in');
    await fresh(body.challenge);
    const att = cbor(unb64(body.response.attestationObject));
    const ad = att.get('authData');
    if (!eq(new Uint8Array(await sha256(new TextEncoder().encode(rpId))), ad.slice(0, 32)) || !(ad[32] & 0x41)) {
      throw new HttpError(401, 'Bad sign-in');
    }
    const credLen = (ad[53] << 8) | ad[54];
    const credId = b64url(ad.slice(55, 55 + credLen));
    const key = cbor(ad.slice(55 + credLen));
    const x = b64url(key.get(-2));
    const y = b64url(key.get(-3));
    const sub = `passkey:${body.userId ?? credId}`;
    await call('pk/put', { id: credId, sub, x, y, name, at: Date.now() });
    const token = rand(32);
    await call('session/put', { token, sub, name, at: Date.now() });
    await count(env, 'passkey-created');
    return json({ token, name });
  }
  if (url.pathname === '/api/auth/passkey/login-options') {
    const challenge = rand(32);
    await call('chal/put', { challenge, at: Date.now() });
    return json({ challenge, rpId });
  }
  if (url.pathname === '/api/auth/passkey/login') {
    const cd = clientData(body.response?.clientDataJSON ?? '', 'webauthn.get');
    if (cd.challenge !== body.challenge) throw new HttpError(401, 'Bad sign-in');
    await fresh(body.challenge);
    const { cred } = await call('pk/get', { id: body.id });
    if (!cred) throw new HttpError(401, 'Bad sign-in');
    const ad = unb64(body.response.authenticatorData);
    if (!eq(new Uint8Array(await sha256(new TextEncoder().encode(rpId))), ad.slice(0, 32)) || !(ad[32] & 0x01)) {
      throw new HttpError(401, 'Bad sign-in');
    }
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: cred.x, y: cred.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const signed = new Uint8Array([...ad, ...new Uint8Array(await sha256(unb64(body.response.clientDataJSON)))]);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(unb64(body.response.signature)), signed);
    if (!ok) throw new HttpError(401, 'Bad sign-in');
    const token = rand(32);
    await call('session/put', { token, sub: cred.sub, name: cred.name, at: Date.now() });
    await count(env, 'signin-passkey');
    return json({ token, name: cred.name });
  }
  throw new HttpError(404, 'Not found');
}

// The signed-in account on this request, if any. Game calls use it so a seat follows its account across devices.
async function sessionSub(request, env) {
  const token = request.headers.get('x-session') ?? '';
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const { session } = await (await env.INDEX.get(env.INDEX.idFromName('all')).fetch('https://index/session/get', { method: 'POST', body: JSON.stringify({ token }) })).json();
  return session && Date.now() - session.at <= 30 * 86400e3 ? session.sub : null;
}

// Sign-in routes. Sessions and each account's game codes are kept in the Index object.
async function account(request, env, url) {
  const index = env.INDEX.get(env.INDEX.idFromName('all'));
  const call = async (op, body) => (await index.fetch(`https://index/${op}`, { method: 'POST', body: JSON.stringify(body) })).json();
  if (url.pathname === '/api/auth/google' && request.method === 'POST') {
    const body = await readBody(request);
    const user = await googleUser(body.credential, env.GOOGLE_CLIENT_ID);
    const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
    await call('session/put', { token, sub: user.sub, name: user.name, at: Date.now() });
    await count(env, 'signin-google');
    return json({ token, name: user.name });
  }
  if (url.pathname.startsWith('/api/auth/passkey/')) return await passkeys(request, env, url, call);
  const token = request.headers.get('x-session') ?? '';
  if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) throw new HttpError(401, 'Not signed in');
  const { session } = await call('session/get', { token });
  if (!session || Date.now() - session.at > 30 * 86400e3) throw new HttpError(401, 'Not signed in');
  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    await call('session/delete', { token });
    await count(env, 'signout');
    return json({ ok: true });
  }
  if (url.pathname === '/api/me' && request.method === 'GET') {
    const { games, name } = await call('acct/games', { sub: session.sub });
    return json({ name: name || session.name, games });
  }
  if (url.pathname === '/api/me/stats' && request.method === 'GET') {
    const { games } = await call('acct/games', { sub: session.sub });
    // Each game is read as the name the device plays under; a game without that name in it adds nothing.
    const name = url.searchParams.get('name') || session.name;
    // The device sends its seat tokens (x-seat-map: { code: token }); a game without a token on this device adds nothing.
    let tokens = {};
    try { tokens = JSON.parse(request.headers.get('x-seat-map') || '{}'); } catch { tokens = {}; }
    const found = await Promise.all(
      games.map(async (code) => {
        const res = await env.GAME.get(env.GAME.idFromName(code)).fetch('https://game/accountStats', {
          method: 'POST',
          body: JSON.stringify({ name, token: typeof tokens[code] === 'string' ? tokens[code] : '' }),
        });
        return res.ok ? (await res.json()).stats : null;
      }),
    );
    return json({ name, stats: accountStats(found), games: games.length });
  }
  if (url.pathname === '/api/me/games' && request.method === 'POST') {
    const body = await readBody(request);
    const codes = body.codes;
    if (!Array.isArray(codes) || codes.length > 200 || !codes.every((c) => /^[a-z0-9]{8}$/.test(c))) {
      throw new HttpError(400, 'Bad game code');
    }
    await call('acct/add-games', { sub: session.sub, codes, joined: body.joined === true });
    await count(env, 'account-games-added');
    return json({ ok: true });
  }
  if (url.pathname === '/api/me/name' && request.method === 'POST') {
    const body = await readBody(request);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 20) throw new HttpError(400, 'Enter a name, 1 to 20 characters');
    await call('acct/name', { sub: session.sub, name });
    await count(env, 'name-saved');
    return json({ ok: true });
  }
  if (url.pathname === '/api/me/games/remove' && request.method === 'POST') {
    const body = await readBody(request);
    if (!/^[a-z0-9]{8}$/.test(body.code)) throw new HttpError(400, 'Bad game code');
    await call('acct/remove-game', { sub: session.sub, code: body.code });
    await count(env, 'account-game-removed');
    return json({ ok: true });
  }
  throw new HttpError(404, 'Not found');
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
        leave: this.leave,
        get: this.get,
        info: this.info,
        reseat: this.reseat,
        move: this.move,
        subscribe: this.subscribe,
        away: this.away,
        chat: this.chat,
        prefs: this.prefs,
        log: this.log,
        metrics: this.metrics,
        stats: this.stats,
        accountStats: this.accountStats,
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

  async create({ code, name, players = 2, rules, token }) {
    if (!token) throw new HttpError(400, 'Missing seat token');
    if (await this.ctx.storage.get('game')) throw new HttpError(409, 'Code taken, try again');
    if (![2, 3, 4, 5, 6].includes(players)) throw new HttpError(400, 'Choose 2 to 6 players');
    const names = Array(players).fill(null);
    names[0] = cleanName(name);
    const seatTokens = Array(players).fill(null);
    seatTokens[0] = await tokenHash(token);
    const game = { code, names, state: null, subs: Array(players).fill(null), rules: normRules(rules), seatTokens };
    await this.record({ type: 'create', seat: 0, name: names[0], ok: true, players, rules: game.rules }, game);
    return { code };
  }

  async join({ name, token, sub }) {
    const game = await this.need();
    const cleaned = cleanName(name);
    if (!token) throw new HttpError(400, 'Missing seat token');
    const seat = seatOf(game.names, cleaned);
    if (seat >= 0) { await this.authSeat(game, cleaned, token, sub); return payload(game, seat); } // rejoin
    const free = game.names.indexOf(null);
    if (free < 0) throw new HttpError(409, 'Game is full');
    game.names[free] = cleaned;
    game.seatTokens ??= Array(game.names.length).fill(null);
    game.seatTokens[free] = await tokenHash(token);
    game.seatSubs ??= Array(game.names.length).fill(null);
    game.seatSubs[free] = sub ?? null; // a signed-out join clears any old account on this seat
    if (game.state) game.state = joinSeat(game.state, free); // mid-match: sits out until the next hand
    const started = !game.state && !game.names.includes(null);
    if (started) game.state = newMatch(Math.random, game.names.length, game.rules);
    await this.record(
      { type: 'join', seat: free, name: cleaned, ok: true, started, handNo: null, handNoAfter: started ? 1 : null, phaseAfter: started ? 'play' : null },
      game,
    );
    await this.notifyOthers(game, free);
    return payload(game, free);
  }

  // Leaving frees the seat so a new invite can fill it. Mid-match, the leaver's cards go back into the deck and the others play on.
  async leave({ name, token, sub }) {
    const game = await this.need();
    const seat = (await this.authSeat(game, name, token, sub));
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    const turnBefore = game.state?.turn;
    if (game.state) game.state = leaveSeat(game.state, seat, Math.random);
    freeSeat(game, seat);
    await this.record({ type: 'leave', seat, name: cleanName(name), ok: true, handNo: game.state?.handNo ?? null }, game);
    if (game.state?.phase === 'play' && game.state.turn !== turnBefore) await this.notify(game, game.state.turn, true);
    return { ok: true };
  }

  async get({ name, token, sub, endpoint }) {
    const game = await this.need();
    const seat = (await this.authSeat(game, name, token, sub));
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    markSeen(this.seenAt, endpoint, Date.now());
    return { ...payload(game, seat), chat: chatFresh((await this.ctx.storage.get('chat')) ?? [], Date.now()) };
  }

  // Checks the seat's token. Games made before seat tokens have none yet: the first device to present a token for the seat claims it.
  async authSeat(game, name, token, sub) {
    const seat = seatOf(game.names, name);
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    game.seatSubs ??= Array(game.names.length).fill(null);
    if (sub && game.seatSubs[seat] === sub) return seat; // the signed-in account that holds this seat, on any device
    if (!token) throw new HttpError(403, 'This device has no seat token for this game');
    game.seatTokens ??= Array(game.names.length).fill(null);
    const have = await tokenHash(token);
    if (!game.seatTokens[seat]) {
      game.seatTokens[seat] = have;
      await this.ctx.storage.put('game', game);
    } else if (game.seatTokens[seat] !== have) {
      throw new HttpError(403, 'That seat is on another device. Ask the game creator for a seat code.');
    }
    if (sub && game.seatSubs[seat] !== sub) {
      game.seatSubs[seat] = sub;
      await this.ctx.storage.put('game', game);
    }
    return seat;
  }

  // The creator (seat 0) gives a player a new seat code for another device; the old device loses the seat.
  async reseat({ name, token, sub, seat }) {
    const game = await this.need();
    if ((await this.authSeat(game, name, token, sub)) !== 0) throw new HttpError(403, 'Only the game creator can reshare seats');
    const target = Number(seat);
    if (!Number.isInteger(target) || target < 0 || target >= game.names.length || game.names[target] === null) throw new HttpError(400, 'No player in that seat');
    const code = newSeatCode();
    game.seatTokens[target] = await tokenHash(code);
    game.seatSubs ??= Array(game.names.length).fill(null);
    game.seatSubs[target] = null; // the old account loses the seat too
    await this.ctx.storage.put('game', game);
    return { seat: target, name: game.names[target], code };
  }

  // Public before joining: the optional rules and how many seats are open. No names or hands.
  async info() {
    const game = await this.need();
    return { rules: game.rules, players: game.names.length, open: game.names.filter((n) => n === null).length, started: Boolean(game.state) };
  }

  async move({ name, token, sub, move }) {
    const game = await this.need();
    const seat = (await this.authSeat(game, name, token, sub));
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

  async subscribe({ name, token, sub, subscription }) {
    const game = await this.need();
    const seat = (await this.authSeat(game, name, token, sub));
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    checkEndpoint(subscription?.endpoint);
    const keys = subscription.keys ?? {};
    const hasKeys = typeof keys.p256dh === 'string' && typeof keys.auth === 'string';
    game.subs[seat] = { endpoint: subscription.endpoint, ...(hasKeys ? { p256dh: keys.p256dh, auth: keys.auth } : {}) };
    await this.record({ type: 'subscribe', seat, name: game.names[seat], ok: true }, game);
    return { ok: true };
  }

  // A player's hand order and staged groups. Saved on the server so they follow the player to other devices.
  async prefs({ name, token, sub, prefs }) {
    const game = await this.need();
    const seat = (await this.authSeat(game, name, token, sub));
    if (seat < 0) throw new HttpError(403, 'Not a player in this game');
    const clean = cleanPrefs(prefs, Date.now());
    game.prefs ??= Array(game.names.length).fill(null);
    game.prefs[seat] = clean;
    await this.ctx.storage.put('game', game);
    return clean;
  }

  // The app went to the background: this device stops counting as open at once.
  async away({ name, token, sub, endpoint }) {
    const game = await this.need();
    if ((await this.authSeat(game, name, token, sub)) < 0) throw new HttpError(403, 'Not a player in this game');
    markAway(this.seenAt, endpoint);
    return { ok: true };
  }

  // Table chat: the stored list keeps the newest 50; the log keeps every message.
  async chat({ name, token, sub, text }) {
    const game = await this.need();
    const seat = (await this.authSeat(game, name, token, sub));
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
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 86400e3); // daily sweep
    return { ok: true, id: seq };
  }

  // Daily sweep: deletes chat messages older than 30 days, both from the chat list and from the log.
  // Other log entries are kept. The sweep runs again while any chat is left.
  async alarm() {
    const now = Date.now();
    const chat = (await this.ctx.storage.get('chat')) ?? [];
    const fresh = chatFresh(chat, now);
    if (fresh.length !== chat.length) await this.ctx.storage.put('chat', fresh);
    const stale = [];
    let chatLeft = fresh.length > 0;
    for (const [key, entry] of await this.ctx.storage.list({ prefix: 'log:' })) {
      if (entry.type !== 'chat') continue;
      if (now - entry.at >= CHAT_TTL_MS) stale.push(key);
      else chatLeft = true;
    }
    for (let i = 0; i < stale.length; i += 128) await this.ctx.storage.delete(stale.slice(i, i + 128));
    if (chatLeft) await this.ctx.storage.setAlarm(now + 86400e3);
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

  async log({ name, token, sub }) {
    const game = await this.need();
    if ((await this.authSeat(game, name, token, sub)) < 0) throw new HttpError(403, 'Not a player in this game');
    return { code: game.code, entries: await this.entries() };
  }

  // Dashboard only: reached through the Worker, which checks the password first.
  async stats() {
    const game = await this.need();
    return { code: game.code, metrics: summarize(game, await this.entries()) };
  }

  async metrics({ name, token, sub }) {
    const game = await this.need();
    if ((await this.authSeat(game, name, token, sub)) < 0) throw new HttpError(403, 'Not a player in this game');
    return { code: game.code, metrics: summarize(game, await this.entries()) };
  }

  // Account page: this name's numbers in this game, or null when the name is not seated here.
  async accountStats({ name, token }) {
    const game = await this.need();
    const seat = seatOf(game.names, name);
    if (seat < 0) return { stats: null };
    try { await this.authSeat(game, name, token); } catch { return { stats: null }; }
    return { stats: gameStats(await this.entries(), game.names, seat) };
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
      if (op === 'session/put') {
        const s = await request.json();
        await this.ctx.storage.put(`sess:${s.token}`, { sub: s.sub, name: s.name, at: s.at });
        return json({ ok: true });
      }
      if (op === 'session/get') {
        const { token } = await request.json();
        return json({ session: (await this.ctx.storage.get(`sess:${token}`)) ?? null });
      }
      if (op === 'session/delete') {
        const { token } = await request.json();
        await this.ctx.storage.delete(`sess:${token}`);
        return json({ ok: true });
      }
      if (op === 'acct/add-games') {
        const { sub, codes, joined } = await request.json();
        const key = `acct:${sub}`;
        const left = (await this.ctx.storage.get(`left:${sub}`)) ?? [];
        const r = mergeAccountGames((await this.ctx.storage.get(key)) ?? [], left, codes, joined);
        await this.ctx.storage.put({ [key]: r.list, [`left:${sub}`]: r.left });
        return json({ ok: true });
      }
      if (op === 'acct/remove-game') {
        const { sub, code } = await request.json();
        const key = `acct:${sub}`;
        const left = (await this.ctx.storage.get(`left:${sub}`)) ?? [];
        const r = leaveAccountGame((await this.ctx.storage.get(key)) ?? [], left, code);
        await this.ctx.storage.put({ [key]: r.list, [`left:${sub}`]: r.left });
        return json({ ok: true });
      }
      if (op === 'chal/put') {
        const c = await request.json();
        await this.ctx.storage.put(`chal:${c.challenge}`, { at: c.at });
        return json({ ok: true });
      }
      if (op === 'chal/take') {
        const { challenge } = await request.json();
        const key = `chal:${challenge}`;
        const at = (await this.ctx.storage.get(key))?.at ?? null;
        await this.ctx.storage.delete(key); // each challenge works once
        return json({ at });
      }
      if (op === 'pk/put') {
        const c = await request.json();
        await this.ctx.storage.put(`pk:${c.id}`, { sub: c.sub, name: c.name, x: c.x, y: c.y, at: c.at });
        return json({ ok: true });
      }
      if (op === 'pk/get') {
        const { id } = await request.json();
        return json({ cred: (await this.ctx.storage.get(`pk:${id}`)) ?? null });
      }
      if (op === 'acct/games') {
        const { sub } = await request.json();
        return json({ games: (await this.ctx.storage.get(`acct:${sub}`)) ?? [], name: (await this.ctx.storage.get(`name:${sub}`)) ?? null });
      }
      // Daily counters, keyed c:<day>:<event>. Read by the dashboard through 'counts'.
      if (op === 'count') {
        const { name } = await request.json();
        const key = `c:${new Date().toISOString().slice(0, 10)}:${name}`;
        await this.ctx.storage.put(key, ((await this.ctx.storage.get(key)) ?? 0) + 1);
        return json({ ok: true });
      }
      if (op === 'counts') {
        const totals = {};
        const daily = {}; // event -> { day: count }, for the dashboard's per-day drills
        for (const [key, n] of await this.ctx.storage.list({ prefix: 'c:' })) {
          const [, day, ...rest] = key.split(':');
          const name = rest.join(':');
          totals[name] = (totals[name] ?? 0) + n;
          (daily[name] ??= {})[day] = n;
        }
        return json({ totals, daily });
      }
      if (op === 'acct/name') {
        const { sub, name } = await request.json();
        await this.ctx.storage.put(`name:${sub}`, name);
        return json({ ok: true });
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
  const { totals, daily } = await (await index.fetch('https://index/counts', { method: 'POST', body: '{}' })).json();
  return json({ overview: overview(games), games, events: totals, daily, generatedAt: Date.now() });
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
      // A browser error report: counted only, the message and page are not kept.
      if (url.pathname === '/api/client-error' && request.method === 'POST') {
        await count(env, 'browser-error');
        return json({ ok: true });
      }
      if (url.pathname.startsWith('/api/auth/') || url.pathname === '/api/me' || url.pathname.startsWith('/api/me/')) {
        return await account(request, env, url);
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
        const res = await stub.fetch('https://game/create', { method: 'POST', body: JSON.stringify({ code: newId, name: body.name, players: body.players, rules: body.rules, token: request.headers.get('x-seat') || '' }) });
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
      const seatToken = request.headers.get('x-seat') || ''; // this device's seat token, sent on every game call
      const sub = await sessionSub(request, env);
      const body =
        request.method === 'GET' ? { name: url.searchParams.get('name'), endpoint: url.searchParams.get('endpoint'), token: seatToken, sub } : { ...(await readBody(request)), token: seatToken, sub };
      const stub = env.GAME.get(env.GAME.idFromName(code));
      const out = await stub.fetch(`https://game/${action}`, { method: 'POST', body: JSON.stringify({ ...body, code }) });
      if (action === 'prefs' && out.ok) await count(env, 'hand-prefs-saved');
      if (action === 'info' && out.ok) await count(env, 'rules-viewed');
      if (action === 'reseat' && out.ok) await count(env, 'seat-reshared');
      return out;
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 401 && /^\/api\/auth\/(google|passkey\/)/.test(url.pathname)) await count(env, 'signin-failed');
        return json({ error: e.message }, e.status);
      }
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};
