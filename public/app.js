// Bukharo web client. Plain script, no build step. Server text is only ever set via textContent.
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣' };
const SUIT_NAME = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const POLL_MS = 4000;

const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;
const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

const S = {
  name: localStorage.getItem('bukharo.name') || '',
  games: load('bukharo.games', []),
  code: null, // game on screen
  payload: null, // last game payload for S.code
  json: '', // JSON of that payload, to skip redundant re-renders
  sel: new Set(), // selected loose hand card ids
  staged: [], // staged groups (arrays of card ids); kept on the server per seat until declaration
  prefs: null, // the server's copy of this seat's order and staged groups, with its save time
  prefsSent: '', // JSON of the last order and staged groups sent (or adopted), to skip no-op saves
  pendingPrefs: 0, // saves still on their way; a poll does not overwrite them
  joinCode: null,
  pushKey: null,
  endpoint: null, // this device's push endpoint, when alerts are on
  homeJson: '',
  order: [], // full hand order (card ids), staged cards included
  handNo: null,
  seen: false, // a table has been painted; first paint of a game does not animate
  press: null, // pointer down on a hand card
  drag: null, // the press, once it has moved 8px
  dragEndAt: 0, // so the click that ends a drag does not toggle the card
  focusId: null, // hand card to refocus after a keyboard reorder
  chat: [], // table chat for S.code, newest last
  chatJson: '', // JSON of S.chat, to skip redundant re-renders
};

const painted = {}; // container id -> keys last painted, so only new items animate
const FLIP_AFTER_MS = 1500;
const turnedUp = new Set(); // finishing cards already flipped, as code:hand:id
let shownDown = null; // code:hand:id of the card last painted face down
let shownHand = null; // hand number of the last painted hand
let freshIds = new Set(); // cards drawn this hand and not played yet; ringed in the hand

// ---------- helpers ----------

// One secret per game on this device, sent as x-seat. The server keeps only its hash (authSeat in src/server.js).
function seatToken(code) {
  const key = `bukharo.seat.${code}`;
  let t = localStorage.getItem(key);
  if (!t) {
    t = crypto.randomUUID();
    localStorage.setItem(key, t);
  }
  return t;
}

async function api(method, path, body, seat, extra = {}) {
  const code = path.match(/^\/api\/games\/([a-z0-9]{8})\b/)?.[1];
  const token = seat ?? (code ? seatToken(code) : '');
  const res = await fetch(path, {
    method,
    cache: 'no-store',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { 'x-seat': token }),
      ...extra,
      'x-password': encodeURIComponent(localStorage.getItem('bukharo.password') || ''),
      ...(localStorage.getItem('bukharo.session') && { 'x-session': localStorage.getItem('bukharo.session') }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === 'Wrong password') lock();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Counts a browser error on the server. Sends no message or page. shortcut: no rate limit, so a loop of errors inflates the count.
const reportError = () =>
  fetch('/api/client-error', { method: 'POST', headers: { 'x-password': encodeURIComponent(localStorage.getItem('bukharo.password') || '') } }).catch(() => {});
window.addEventListener('error', reportError);
window.addEventListener('unhandledrejection', reportError);

// Element builder: attrs with on* keys become listeners; text children are escaped by the DOM.
function h(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false || v === '') continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  n.append(...kids.flat().filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return n;
}

const run = (fn) => () => fn().catch((e) => setStatus(e.message));
// During a game, messages sit beside the action buttons (a phone can't see the bottom of the table).
const setStatus = (msg) => {
  $($('table').hidden ? 'status' : 'action-msg').textContent = msg;
};
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const show = (id) => {
  if (S.locked) id = 'gate';
  for (const s of ['gate', 'home', 'join', 'game', 'me']) $(s).hidden = s !== id;
  $('install').hidden = standalone() || (id !== 'home' && id !== 'join');
  $('site-footer').hidden = id !== 'home';
  renderNotify();
};

function lock() {
  if (S.locked) return;
  S.locked = true;
  show('gate');
}

async function unlock(e) {
  e.preventDefault();
  localStorage.setItem('bukharo.password', $('password').value);
  S.locked = false;
  try {
    await api('GET', '/api/push/key');
    location.reload();
  } catch (err) {
    setStatus(err.message);
  }
}
const fmt = (n) => (n > 0 ? `+${n}` : String(n));

function readName(id) {
  const n = $(id).value.trim();
  if (!n || n.length > 20) throw new Error('Enter a name, 1 to 20 characters');
  S.name = n;
  localStorage.setItem('bukharo.name', n);
  $('name').value = n;
  $('join-name').value = n;
  return n;
}

function saveGames() {
  localStorage.setItem('bukharo.games', JSON.stringify(S.games));
}

function addGame(code) {
  if (!S.games.includes(code)) {
    S.games.unshift(code);
    saveGames();
  }
  subscribeGames([code]);
  return linkGames([code], true).catch((e) => setStatus(`Saved on this device, but not to your account: ${e.message}`));
}

// Records game codes on the signed-in account. Does nothing when signed out. Throws if the server refuses.
// joined: true only for a game this device just created or joined by invite; a sign-in sync leaves games the account left alone.
async function linkGames(codes, joined = false) {
  const valid = codes.filter((c) => /^[a-z0-9]{8}$/.test(c));
  if (!localStorage.getItem('bukharo.session') || !valid.length) return;
  await api('POST', '/api/me/games', { codes: valid, joined });
}

// ---------- sign-in (optional) ----------

function renderAccount() {
  const signedIn = Boolean(localStorage.getItem('bukharo.session'));
  $('acct-in').hidden = signedIn;
  $('acct-out').hidden = !signedIn;
  $('acct-open').hidden = !signedIn;
  $('acct-name').textContent = localStorage.getItem('bukharo.accountName') || '';
}

// Google's button calls this with an ID token. The server checks it and returns a session token.
window.onGoogleCredential = async (resp) => {
  try {
    await finishSignIn(await api('POST', '/api/auth/google', { credential: resp.credential }));
  } catch (e) {
    setStatus(e.message);
  }
};

async function finishSignIn({ token, name }) {
  localStorage.setItem('bukharo.session', token);
  localStorage.setItem('bukharo.accountName', name);
  // A name already typed on this device goes to the account at sign-in.
  if (S.name) await api('POST', '/api/me/name', { name: S.name }).catch(() => {});
  // Send this browser's games up first, so the pull below does not drop them.
  await linkGames(S.games).catch((e) => setStatus(`Could not link this device's games: ${e.message}`));
  await syncAccount();
}

// Passkeys: base64url helpers for WebAuthn's byte fields.
const b64 = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0)),
};

async function passkeyCreate() {
  const name = $('name').value.trim();
  if (!name) return setStatus('Type your name first, then create the passkey');
  const opts = await api('POST', '/api/auth/passkey/register-options', {});
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: b64.dec(opts.challenge),
      rp: { id: opts.rpId, name: 'Bukharo' },
      user: { id: b64.dec(opts.userId), name, displayName: name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      attestation: 'none',
    },
  });
  await finishSignIn(
    await api('POST', '/api/auth/passkey/register', {
      name,
      challenge: opts.challenge,
      userId: opts.userId,
      response: { clientDataJSON: b64.enc(cred.response.clientDataJSON), attestationObject: b64.enc(cred.response.attestationObject) },
    }),
  );
}

// One passkey button: sign in if a passkey exists here; otherwise create one (which needs the typed name).
// A closed prompt is NotAllowedError, which is shown as "Cancelled" rather than the browser's text.
async function passkeyButton() {
  try {
    return await passkeySignIn();
  } catch (e) {
    if (e.name !== 'NotAllowedError') throw e;
  }
  if (!$('name').value.trim()) return setStatus('No passkey on this device. Type your name, then tap again to create one.');
  return passkeyCreate();
}
const quietError = (e) => setStatus(e.name === 'NotAllowedError' ? 'Cancelled' : e.message);

async function passkeySignIn() {
  const opts = await api('POST', '/api/auth/passkey/login-options', {});
  const cred = await navigator.credentials.get({
    publicKey: { challenge: b64.dec(opts.challenge), rpId: opts.rpId, userVerification: 'preferred' },
  });
  await finishSignIn(
    await api('POST', '/api/auth/passkey/login', {
      id: cred.id,
      challenge: opts.challenge,
      response: {
        clientDataJSON: b64.enc(cred.response.clientDataJSON),
        authenticatorData: b64.enc(cred.response.authenticatorData),
        signature: b64.enc(cred.response.signature),
      },
    }),
  );
}

// Adds the games on the account that this browser does not have yet.
async function syncAccount() {
  renderAccount();
  if (!localStorage.getItem('bukharo.session')) return;
  try {
    const { games, name } = await api('GET', '/api/me');
    // A device with no name takes the account's saved name, so stats and the home list work after sign-in.
    if (name) {
      localStorage.setItem('bukharo.accountName', name);
      if (!S.name) {
        S.name = name;
        localStorage.setItem('bukharo.name', name);
        $('name').value = name;
        $('join-name').value = name;
      }
    }
    const fresh = games.filter((c) => !S.games.includes(c));
    if (fresh.length) {
      S.games.push(...fresh);
      saveGames();
      subscribeGames(fresh);
    }
    renderHome();
  } catch (e) {
    if (/Not signed in/.test(e.message)) {
      localStorage.removeItem('bukharo.session');
      localStorage.removeItem('bukharo.accountName');
    }
    setStatus(e.message);
  }
  renderAccount();
}

async function signOut() {
  await api('POST', '/api/auth/logout').catch(() => {});
  localStorage.removeItem('bukharo.session');
  localStorage.removeItem('bukharo.accountName');
  renderAccount();
}

// ---------- account page ----------

const shown = (n) => (n == null ? '–' : String(n));

// Stats for the signed-in account, as the name this device plays under.
async function renderMe() {
  const signedIn = Boolean(localStorage.getItem('bukharo.session'));
  $('st-sync').textContent = signedIn ? "Your games sync to all devices you're signed in on." : 'Your games stay on this device.';
  $('me-out').hidden = signedIn;
  $('me-body').hidden = !signedIn;
  $('me-name').textContent = localStorage.getItem('bukharo.accountName') || 'Your account';
  $('me-noname').hidden = !signedIn || Boolean(S.name.trim());
  $('me-body').hidden = !signedIn || !S.name.trim();
  if (!signedIn || !S.name.trim()) return;
  const seatMap = Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('bukharo.seat.')).map((k) => [k.slice(13), localStorage.getItem(k)]));
  const { name, stats, games } = await api('GET', `/api/me/stats?name=${enc(S.name)}`, undefined, undefined, { 'x-seat-map': JSON.stringify(seatMap) });
  $('st-games').textContent = shown(stats.games);
  $('st-wins').textContent = shown(stats.wins);
  $('st-avg').textContent = stats.avgPoints == null ? '–' : fmt(stats.avgPoints);
  $('st-hands').textContent = shown(stats.hands);
  $('st-note').textContent = `Games on your account: ${games}. A game is five hands. Figures are for the name ${name} on this device.`;
  $('st-none').hidden = stats.games > 0;
  $('st-opps').replaceChildren(
    ...stats.opponents.map((o) => h('li', {}, `${o.name}: ${o.together} ${o.together === 1 ? 'game' : 'games'} together`)),
  );
}

// Clears cached app files, signs out, forgets the name and this device's game list, then reloads.
// Games on a signed-in account come back on the next sign-in. Games only on this device are gone unless you have their invite link.
async function clearCache() {
  if (!confirm('Clear the cache and sign out on this device? This forgets your name and the games listed here. Games on your account come back when you sign in again. Games that were only on this device may be lost unless you have their invite links. Your app password is kept.')) return;
  await api('POST', '/api/auth/logout').catch(() => {});
  for (const key of Object.keys(localStorage)) if (key.startsWith('bukharo.') && key !== 'bukharo.password') localStorage.removeItem(key);
  for (const reg of (await navigator.serviceWorker?.getRegistrations()) ?? []) await reg.update().catch(() => {});
  for (const key of await caches.keys()) await caches.delete(key);
  sessionStorage.clear();
  location.reload();
}

function seatOf(p) {
  if (!p) return -1;
  const n = S.name.toLowerCase();
  return p.players.findIndex((x) => x && x.toLowerCase() === n);
}

function isRed(c) {
  return c.s === 'H' || c.s === 'D';
}

// Hand order belongs to the user, saved per game. Saved ids still in hand keep their order; new cards go last.
function orderHand(cards, handNo) {
  const kept = S.handNo === handNo ? S.order : [];
  const byId = new Map(cards.map((c) => [c.id, c]));
  const ids = kept.filter((id) => byId.has(id));
  const known = new Set(ids);
  for (const c of cards) if (!known.has(c.id)) ids.push(c.id);
  S.order = ids;
  S.handNo = handNo;
  savePrefs();
  return ids.map((id) => byId.get(id));
}

// Sends this seat's order and staged groups to the server, so the player's other devices see them. Skips saves that change nothing.
function prefsJson() {
  return JSON.stringify({ hand: S.handNo, order: S.order, staged: S.staged });
}

function savePrefs() {
  const json = prefsJson();
  if (json === S.prefsSent || !S.code) return;
  S.prefsSent = json;
  const code = S.code;
  S.pendingPrefs++;
  api('POST', `/api/games/${code}/prefs`, { name: S.name, prefs: JSON.parse(json) })
    .then((saved) => {
      if (code === S.code && (!S.prefs || saved.at >= S.prefs.at)) S.prefs = saved;
    })
    .catch((e) => {
      S.prefsSent = '';
      if (code === S.code) setStatus(e.message);
    })
    .finally(() => {
      S.pendingPrefs--;
    });
}

// Takes the server's copy when it is newer than this device's, so a change made on another device shows here.
// A copy of ours still on its way is never overwritten. Returns true when it replaced this device's order or groups.
function adoptPrefs(pr) {
  if (!pr) {
    if (!S.prefs && (S.staged.length || S.order.length)) savePrefs(); // first save: keep what this device had
    return false;
  }
  if (S.drag || S.pendingPrefs || (S.prefs && pr.at <= S.prefs.at)) return false;
  S.prefs = pr;
  S.handNo = pr.hand;
  S.order = pr.order;
  S.staged = pr.staged;
  S.prefsSent = prefsJson();
  return true;
}

// Move id so it sits just before `before` (null means the end).
function reorder(id, before) {
  const ids = S.order.filter((x) => x !== id);
  ids.splice(before == null ? ids.length : ids.indexOf(before), 0, id);
  S.order = ids;
}

const handEl = (id) => [...$('hand').children].find((n) => n.dataset.id === String(id));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const meldKey = (m) => m.id ?? m.cards.map((c) => c.id).join();
const tapCard = (id) => {
  if (Date.now() - S.dragEndAt > 400) toggle(id);
};

function reorderDom() {
  const hand = $('hand');
  const byId = new Map([...hand.children].map((n) => [n.dataset.id, n]));
  for (const id of S.order) {
    const n = byId.get(String(id));
    if (n) hand.appendChild(n);
  }
}

function snapshotHand() {
  return new Map(
    [...$('hand').children].map((n) => {
      const r = n.getBoundingClientRect();
      return [n.dataset.id, { x: r.left, y: r.top }];
    }),
  );
}

const EASE = { duration: 220, easing: 'ease-out' };
// Skips elements whose card is about to land by flight (see planFlights); the flight is their entrance.
const pop = (n) => {
  const ids = [n, ...n.querySelectorAll('[data-id]')].map((x) => x.dataset?.id);
  if (ids.some((id) => flying.has(id))) return;
  n.animate([{ opacity: 0, scale: '0.92', translate: '0 10px' }, { opacity: 1, scale: '1', translate: '0 0' }], EASE);
};

// Cards that moved slide from their old spot; cards that are new pop in. Unchanged cards stay still.
function flipHand(before) {
  if (reduceMotion()) return;
  for (const n of $('hand').children) {
    if (n === S.drag?.el) continue;
    const prev = before.get(n.dataset.id);
    n.getAnimations().forEach((a) => a.cancel()); // measure the real slot, not a mid-slide position
    const r = n.getBoundingClientRect();
    if (!prev) pop(n);
    else if (prev.x !== r.left || prev.y !== r.top)
      n.animate([{ translate: `${prev.x - r.left}px ${prev.y - r.top}px` }, { translate: '0 0' }], EASE);
  }
}

// Pops only the children whose key was not painted last time.
function fadeNew(el, keys) {
  const prev = painted[el.id];
  painted[el.id] = new Set(keys);
  if (!prev || reduceMotion()) return;
  [...el.children].forEach((n, i) => {
    if (!prev.has(keys[i])) pop(n);
  });
}

// Client copy of the rules check (public/ cannot import src/).
// Client copy of validMeld in src/rules.js (the server's copy decides). Jokers fill gaps; rules.wrap lets runs wrap past the ace.
const isWild = (c) => c.joker !== undefined;
function validMeld(cards, rules = {}) {
  if (cards.length < 3 || cards.length > 13) return false;
  const nat = cards.filter((c) => !isWild(c));
  if (nat.every((c) => c.r === nat[0].r)) return true; // set
  if (!nat.every((c) => c.s === nat[0].s)) return false;
  if (new Set(nat.map((c) => c.r)).size !== nat.length) return false;
  const n = cards.length;
  const fits = (vals, lo, hi) => {
    for (let st = lo; st + n - 1 <= hi; st++) if (vals.every((v) => v >= st && v <= st + n - 1)) return true;
    return false;
  };
  if (fits(nat.map((c) => c.r), 1, 13)) return true;
  if (fits(nat.map((c) => (c.r === 1 ? 14 : c.r)), 2, 14)) return true;
  if (!rules.wrap) return false;
  for (let st = 0; st < 13; st++) if (nat.every((c) => (c.r - 1 - st + 13) % 13 < n)) return true;
  return false;
}
// Two identical cards: the only group the five pairs rule allows to be shorter than 3.
const identicalPair = (cards) => cards.length === 2 && cards[0].r === cards[1].r && cards[0].s === cards[1].s;

function cardEl(c, attrs = {}) {
  // A rule-B joker has no face: it is shown as JOKER. A rule-A joker keeps its own face and value, marked as a joker.
  const jokerB = c.joker === 'B';
  const pips = !jokerB && c.r >= 2 && c.r <= 10;
  const kind = pips ? (c.r === 10 ? 'pips ten' : 'pips') : c.r === 1 && !jokerB ? 'ace' : '';
  const cls = ['card', isRed(c) && !jokerB ? 'red' : 'black', c.joker === 'A' ? 'joker' : '', 'face', kind, attrs.class].filter(Boolean).join(' ');
  const label = jokerB ? 'Joker' : `${RANKS[c.r]} of ${SUIT_NAME[c.s]}${c.joker === 'A' ? ', joker' : ''}`;
  // The art (public/art, drawn by scripts/court-art.js) sits behind; rank and suit go in the top-left corner, and
  // again upside down in the bottom right of the number cards. The joker's art spells JOKER itself.
  const idx = (extra) => h('span', { class: `idx ${extra}` }, h('b', {}, RANKS[c.r]), h('i', {}, SUIT[c.s]));
  const src = `/art/${jokerB ? 'JK' : RANKS[c.r] + c.s}.svg`;
  const face = [h('img', { src, alt: '', draggable: 'false' }), !jokerB && idx(''), pips && idx('low')];
  return h(attrs.onclick ? 'button' : 'span', { 'aria-label': label, ...attrs, class: cls }, ...face);
}

// Runs read low to high on the table whatever order they were laid in (ace goes high only next to a king).
// The hand is never sorted.
function inRunOrder(cards) {
  if (cards.every((c) => c.r === cards[0].r)) return cards;
  const aceHigh = cards.some((c) => c.r === 13) && !cards.some((c) => c.r === 2);
  const at = (c) => (c.r === 1 && aceHigh ? 14 : c.r);
  return [...cards].sort((a, b) => at(a) - at(b));
}

function meldBox(cards, onclick) {
  cards = inRunOrder(cards);
  return h(onclick ? 'button' : 'div', { class: 'meld', onclick }, cards.map((c) => cardEl(c, { 'data-id': String(c.id) })));
}

// ---------- push alerts ----------

function b64ToBytes(s) {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

const alertsOn = () => localStorage.getItem('bukharo.alerts') === '1';

// This device's push endpoint. The server uses it to tell whether this device has the app open.
async function currentEndpoint() {
  try {
    const reg = await navigator.serviceWorker.ready;
    return (await reg.pushManager.getSubscription())?.endpoint ?? null;
  } catch {
    return null;
  }
}

// Going to the background tells the server this device is no longer open, so its pushes resume at once.
function leaveGame() {
  if (!S.code || !S.endpoint) return;
  fetch(`/api/games/${S.code}/away`, {
    method: 'POST',
    keepalive: true,
    headers: { 'Content-Type': 'application/json', 'x-password': encodeURIComponent(localStorage.getItem('bukharo.password') || '') },
    body: JSON.stringify({ name: S.name, endpoint: S.endpoint }),
  }).catch(() => {});
}

const gameUrl = (code) => `/api/games/${code}?name=${enc(S.name)}${S.endpoint ? `&endpoint=${enc(S.endpoint)}` : ''}`;

async function subscribeGames(codes) {
  if (!alertsOn() || !codes.length) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const json = sub.toJSON();
  for (const code of codes) {
    try {
      await api('POST', `/api/games/${code}/subscribe`, { name: S.name, subscription: json });
    } catch (e) {
      setStatus(e.message);
    }
  }
}

async function enableAlerts() {
  // Ask first: iPhone drops the tap's permission to prompt if we await anything before this.
  const permission = await Notification.requestPermission();
  renderNotify();
  if (permission !== 'granted') throw new Error('Notifications were not allowed');
  const reg = await navigator.serviceWorker.register('/sw.js');
  if (!(await reg.pushManager.getSubscription())) {
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(S.pushKey) });
  }
  localStorage.setItem('bukharo.alerts', '1');
  S.endpoint = await currentEndpoint();
  renderNotify();
  await subscribeGames(S.games);
  setStatus('Turn alerts are on');
}

// Asks on the page first: browsers (iPhone especially) only allow the real prompt after a tap.
function renderNotify() {
  const supported = S.pushKey && 'PushManager' in window && 'Notification' in window && (!isIos() || standalone());
  const on = supported && alertsOn() && Notification.permission === 'granted';
  // Asks only once there is a game to be notified about.
  $('notify').hidden = !supported || on || S.locked || !S.games.length || sessionStorage.getItem('bukharo.later') === '1';
  if ($('notify').hidden) return;
  const blocked = Notification.permission === 'denied';
  $('notify-text').textContent = blocked
    ? 'Notifications are blocked. Allow them for Bukharo in your phone or browser settings.'
    : "Turn on notifications so you know when it's your turn.";
  $('alerts').hidden = blocked;
}

// Shows on the home screen whether alerts are on for this device.
function renderNotifyStatus() {
  const supported = 'PushManager' in window && 'Notification' in window;
  let text;
  if (!S.pushKey || !supported) text = 'Notifications: not available on this device.';
  else if (isIos() && !standalone()) text = 'Notifications: add Bukharo to your Home Screen to turn them on.';
  else if (Notification.permission === 'denied') text = 'Notifications: blocked for Bukharo.';
  else if (alertsOn() && Notification.permission === 'granted') text = 'Notifications: on for this device.';
  else text = 'Notifications: off.';
  $('notify-status').textContent = text;
}

async function setupAlerts() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  currentEndpoint().then((e) => (S.endpoint = e));
  try {
    S.pushKey = (await api('GET', '/api/push/key')).key || null;
  } catch {
    S.pushKey = null;
  }
  renderNotify();
  if (S.pushKey) subscribeGames(S.games);
}

// ---------- invites and joining ----------

async function shareInvite(code) {
  const url = `${location.origin}/?join=${code}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Bukharo', text: 'Play Bukharo with me', url });
      setStatus(`Invite sent. Code ${code}`);
      return;
    } catch (e) {
      if (e.name === 'AbortError') return setStatus(`Code ${code}`);
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    setStatus(`Invite link copied. Code ${code}`);
  } catch {
    setStatus(`Code ${code}. Share this link: ${url}`);
  }
}

async function invite() {
  const name = readName('name');
  const rules = {
    jokerA: $('rule-jokerA').checked,
    jokerB: $('rule-jokerB').checked,
    wrap: $('rule-wrap').checked,
    fivePairs: $('rule-fivePairs').checked,
  };
  const token = crypto.randomUUID(); // the creator's seat token, kept on this device
  const { code } = await api('POST', '/api/games', { name, players: Number($('players').value), rules }, token);
  localStorage.setItem(`bukharo.seat.${code}`, token);
  await addGame(code);
  renderHome();
  await shareInvite(code);
}

async function joinByCode() {
  const raw = $('joincode').value.trim();
  const m = raw.match(/join=([a-z0-9]+)/i);
  const code = (m ? m[1] : raw).toLowerCase();
  if (!raw) throw new Error('Paste the invite link first, or start a game above');
  if (!/^[a-z0-9]{8}$/.test(code)) throw new Error('That does not look like a game code');
  const name = readName('name');
  await api('POST', `/api/games/${code}/join`, { name });
  await addGame(code);
  location.hash = `#/${code}`;
}

// Optional rules shown before someone joins (the info endpoint has no names or hands).
const RULE_LABELS = {
  jokerA: 'The 2 of spades and 7 of diamonds are wild cards',
  jokerB: 'Two unique jokers per deck are in play',
  wrap: 'Around the house: runs can wrap past the ace, like K-A-2',
  fivePairs: 'Five pairs: lay down five matching pairs to pick up the Bukharo',
};

async function loadJoinRules(code) {
  try {
    const info = await api('GET', `/api/games/${code}/info`);
    const on = Object.keys(RULE_LABELS).filter((k) => info.rules?.[k]);
    $('join-rules-list').replaceChildren(...(on.length ? on : ['none']).map((k) => {
      const li = document.createElement('li');
      li.textContent = on.length ? RULE_LABELS[k] : 'No optional rules: the standard game.';
      return li;
    }));
    $('join-rules').hidden = false;
  } catch {
    $('join-rules').hidden = true;
  }
}

async function acceptJoin() {
  const name = readName('join-name');
  const code = $('join-seatcode').value.trim(); // a seat code from the creator, for a seat on another device
  if (code) localStorage.setItem(`bukharo.seat.${S.joinCode}`, code);
  await api('POST', `/api/games/${S.joinCode}/join`, { name });
  await addGame(S.joinCode);
  history.replaceState(null, '', `/#/${S.joinCode}`);
  route();
}

// ---------- home ----------

function rowIsMyTurn(p) {
  const me = seatOf(p);
  return me >= 0 && Boolean(p.view) && p.view.phase !== 'handOver' && p.view.phase !== 'matchOver' && p.view.turn === me;
}

function gameRow({ code, p, err }) {
  let opp = '';
  let status = err || '';
  if (p) {
    const me = seatOf(p);
    if (me < 0) {
      status = 'Not in this game';
    } else {
      opp = p.players.filter((n, i) => n && i !== me).join(', ') || 'Nobody yet';
      const v = p.view;
      status = !v
        ? 'Invite pending'
        : v.phase === 'handOver'
          ? 'Hand over'
          : v.phase === 'matchOver'
            ? 'Match over'
            : v.turn === me
              ? 'Your turn'
              : `Waiting for ${p.players[v.turn] || 'the next player'}`;
    }
  }
  return h(
    'li',
    { class: 'game' },
    h(
      'button',
      { class: 'gbtn', onclick: () => (location.hash = `#/${code}`) },
      h('strong', {}, opp || code),
      h('span', { class: 'st' }, status),
      h('small', {}, `Game code ${code}`),
    ),
    h('button', { class: 'leave', title: 'Leave game', 'aria-label': 'Leave game', onclick: run(() => leaveFromHome(code, Boolean(p?.view))) }, 'x'),
  );
}

// Leaves a game from the home screen. The server frees the seat; a signed-in account also drops the game, and it stays dropped.
async function leaveFromHome(code, started) {
  const warn = started
    ? 'Are you sure you want to leave this game? Your cards go back into the deck and the others play on. You will need to be reinvited to rejoin.'
    : 'Are you sure you want to leave this game? You will need to be reinvited to rejoin it.';
  if (!confirm(warn)) return;
  // A row that says "Not a player" has no seat left to free: the server refuses, and the row should still clear.
  await api('POST', `/api/games/${code}/leave`, { name: S.name }).catch((e) => {
    if (!/Not a player|Game not found/.test(e.message)) throw e;
  });
  // If this fails, the account may list the game again at the next sign-in; the row is still cleared here.
  if (localStorage.getItem('bukharo.session')) await api('POST', '/api/me/games/remove', { code }).catch(() => {});
  S.games = S.games.filter((c) => c !== code);
  saveGames();
  S.homeJson = '';
  setStatus(`You left game ${code}`);
  renderHome();
}

// Badge: the number of games where it is this player's turn. Each game's last known state is kept.
const myTurnBy = new Map();
function setMyTurn(code, mine) {
  myTurnBy.set(code, mine);
  const n = [...myTurnBy.values()].filter(Boolean).length;
  if (!('setAppBadge' in navigator)) return;
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}

async function renderHome() {
  renderNotifyStatus();
  $('nogames').hidden = S.games.length > 0;
  if (!S.games.length) {
    S.homeJson = '';
    myTurnBy.clear();
    setMyTurn('', false); // clears the badge
    $('myturn').replaceChildren();
    $('theirturn').replaceChildren();
    $('h-myturn').hidden = true;
    $('h-theirturn').hidden = true;
    return;
  }
  const rows = await Promise.all(
    S.games.map(async (code) => {
      try {
        return { code, p: await api('GET', gameUrl(code)) };
      } catch (e) {
        return { code, err: e.message };
      }
    }),
  );
  myTurnBy.clear();
  for (const r of rows) setMyTurn(r.code, Boolean(r.p) && rowIsMyTurn(r.p));
  const json = JSON.stringify(rows);
  if (json === S.homeJson) return;
  S.homeJson = json;
  // Split by whose move it is: "My turn" is the games waiting on me, everything else is "Their turn".
  const mine = rows.filter((r) => r.p && rowIsMyTurn(r.p));
  const theirs = rows.filter((r) => !mine.includes(r));
  $('myturn').replaceChildren(...mine.map(gameRow));
  $('theirturn').replaceChildren(...theirs.map(gameRow));
  $('h-myturn').hidden = mine.length === 0;
  $('h-theirturn').hidden = theirs.length === 0;
}

// ---------- game table ----------

// Opening a game clears this app's notifications from the notification center.
async function clearNotifications() {
  try {
    const reg = await navigator.serviceWorker.ready;
    for (const n of await reg.getNotifications()) n.close();
  } catch {
    // no service worker here, nothing to clear
  }
}

function openGame(code) {
  cancelFlights();
  clearNotifications();
  S.code = code;
  S.payload = null;
  S.json = '';
  S.sel = new Set();
  S.seen = false;
  for (const k of Object.keys(painted)) delete painted[k];
  // Until the server's copy arrives, this device's last copy (older builds kept it here) is shown.
  S.staged = load(`bukharo.staged.${code}`, []);
  const legacy = load(`bukharo.order.${code}`, null);
  S.handNo = legacy?.hand ?? null;
  S.order = Array.isArray(legacy?.ids) ? legacy.ids : [];
  S.prefs = null;
  S.prefsSent = '';
  $('table').hidden = true;
  $('summary').hidden = true;
  $('g-wait').hidden = true;
  S.chat = [];
  S.chatJson = '';
  $('chat').hidden = true;
  refreshGame();
}

// Every payload change (my move or a poll) goes through here, so flights cover both sides.
function setPayload(p) {
  const prev = S.payload;
  cancelFlights();
  const plan = prev && S.seen && !S.drag && !document.hidden && !reduceMotion() ? planFlights(prev, p) : [];
  S.payload = p;
  S.json = JSON.stringify(p);
  for (const f of plan) if (f.key) flying.add(f.key);
  renderGame();
  runFlights(plan);
  flying.clear();
}

async function refreshGame() {
  const code = S.code;
  if (!code) return;
  try {
    const { chat, ...p } = await api('GET', gameUrl(code));
    if (code !== S.code) return;
    setMyTurn(code, rowIsMyTurn(p));
    setChat(chat);
    const adopted = adoptPrefs(p.prefs);
    if (adopted || JSON.stringify(p) !== S.json) setPayload(p);
  } catch (e) {
    if (code === S.code) setStatus(e.message);
  }
}

async function send(move) {
  const code = S.code;
  try {
    const p = await api('POST', `/api/games/${code}/move`, { name: S.name, move });
    if (code !== S.code) return;
    if (move.type === 'declare') S.staged = [];
    S.sel.clear();
    freshIds = new Set(); // the gold "drawn" ring lasts until your next action
    savePrefs();
    setStatus('');
    setPayload(p);
  } catch (e) {
    setStatus(e.message);
  }
}

function toggle(id) {
  if (S.sel.has(id)) S.sel.delete(id);
  else S.sel.add(id);
  renderGame();
}

function group() {
  const cards = S.payload.view.hand.filter((c) => S.sel.has(c.id));
  const rules = S.payload.view.rules ?? {};
  const pair = rules.fivePairs && identicalPair(cards);
  if (!pair && !validMeld(cards, rules)) return setStatus('Sets need one rank. Runs need consecutive ranks of one suit.');
  S.staged.push([...S.sel]);
  S.sel.clear();
  savePrefs();
  setStatus('');
  renderGame();
}

function ungroup(i) {
  S.staged.splice(i, 1);
  savePrefs();
  renderGame();
}

function declare() {
  const v = S.payload.view;
  const stagedIds = new Set(S.staged.flat());
  const left = v.hand.filter((c) => !stagedIds.has(c.id));
  if (left.length !== 1) return setStatus('Group all cards but one before declaring');
  if (v.declarer !== null) return send({ type: 'discard', card: left[0].id }); // going out after someone else declared
  const pairs = S.staged.filter((g) => g.length === 2).length;
  // Declaring cannot be undone, so one preview with one confirm, not a generic "Are you sure?".
  const preview = pairs
    ? 'Five pairs: discard your last card and take the Bukharo. Scores +100.'
    : `Declare: lay down ${S.staged.flat().length} cards, discard your last card, take the Bukharo. Scores +100.`;
  if (!confirm(`${preview}\n\nThis cannot be undone.`)) return;
  if (pairs) return send({ type: 'fivePairs', melds: S.staged, discard: left[0].id }); // five pairs picks up the Bukharo
  send({ type: 'declare', melds: S.staged, discard: left[0].id });
}

function addTo(meldId) {
  if (!S.sel.size) return setStatus('Select cards first, then tap a meld to add them');
  send({ type: 'add', meldId, cards: [...S.sel] });
}

// Pointer reorder: a press becomes a drag only after 8px; shorter presses are taps (click toggles).
function onHandDown(e) {
  const el = e.target.closest('.hand .card');
  if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const id = S.order.find((x) => String(x) === el.dataset.id);
  if (id !== undefined) S.press = { id, el, x: e.clientX, y: e.clientY, pid: e.pointerId };
}

function onDragMove(e) {
  const p = S.press;
  if (!p || e.pointerId !== p.pid) return;
  if (!S.drag) {
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) return;
    p.el = p.el.isConnected ? p.el : handEl(p.id);
    if (!p.el) return;
    S.drag = p;
    p.el.classList.add('dragging');
    try {
      p.el.setPointerCapture(p.pid);
    } catch {}
  }
  follow(p, e);
  markDrop(e);
  // Hit-test the cards' layout slots, not what is painted: cards still sliding would make the order flicker.
  const hand = $('hand');
  const box = hand.getBoundingClientRect();
  const x = e.clientX - box.left + hand.offsetLeft;
  const y = e.clientY - box.top + hand.offsetTop;
  const cards = [...hand.children];
  const under = cards.find(
    (n) => x >= n.offsetLeft && x < n.offsetLeft + n.offsetWidth && y >= n.offsetTop && y < n.offsetTop + n.offsetHeight,
  );
  let beforeId;
  if (under === p.el) return;
  if (under) {
    const target = S.order.find((id) => String(id) === under.dataset.id);
    if (target === undefined) return;
    const to = S.order.indexOf(target);
    beforeId = S.order.indexOf(p.id) < to ? (S.order[to + 1] ?? null) : target;
  } else {
    // Empty space after the last card means "move to the end".
    const last = cards.at(-1);
    if (last === p.el || x < last.offsetLeft + last.offsetWidth || y < last.offsetTop) return;
    if (y > last.offsetTop + last.offsetHeight) return;
    beforeId = null;
  }
  const before = snapshotHand();
  const { offsetLeft, offsetTop } = p.el;
  reorder(p.id, beforeId);
  reorderDom();
  // The dragged card's slot moved; shift the grab point with it so the card stays under the pointer.
  p.x += p.el.offsetLeft - offsetLeft;
  p.y += p.el.offsetTop - offsetTop;
  follow(p, e);
  flipHand(before);
}

// Drop a dragged hand card on the discard pile to discard it, or on one of your melds to add it to that meld.
function dropTarget(e) {
  const hit = document.elementFromPoint(e.clientX, e.clientY); // the dragged card has pointer-events: none
  const meld = hit?.closest('#my-melds .meld');
  if (meld) return { kind: 'meld', index: [...$('my-melds').children].indexOf(meld) };
  if (hit?.closest('.discard')) return { kind: 'discard' };
  return null;
}

// Discarding needs your draw first; melding is allowed before it.
function myTurnNow() {
  const v = S.payload?.view;
  return Boolean(v) && v.phase === 'play' && v.turn === seatOf(S.payload);
}

function canDropNow(kind) {
  return myTurnNow() && (kind === 'meld' || S.payload.view.drawn);
}

function markDrop(e) {
  const t = dropTarget(e);
  document.querySelector('.discard')?.classList.toggle('drop-hot', t?.kind === 'discard' && canDropNow('discard'));
  $('my-melds').classList.toggle('drop-hot', t?.kind === 'meld' && canDropNow('meld'));
}

function clearDrop() {
  document.querySelector('.discard')?.classList.remove('drop-hot');
  $('my-melds').classList.remove('drop-hot');
}

function dropMove(e, id) {
  const t = dropTarget(e);
  if (!t || !canDropNow(t.kind)) return null;
  if (t.kind === 'discard') return { type: 'discard', card: id };
  const meld = S.payload.view.melds[seatOf(S.payload)][t.index];
  return meld ? { type: 'add', meldId: meld.id, cards: [id] } : null;
}

function follow(p, e) {
  p.el.style.translate = `${e.clientX - p.x}px ${e.clientY - p.y}px`;
}

function finishDrag(el, keep) {
  clearDrop();
  el.classList.remove('dragging');
  el.style.translate = '';
  S.dragEndAt = Date.now();
  if (keep) savePrefs();
  if (S.payload) renderGame(); // also applies any poll that arrived mid-drag
}

function onDragEnd(e) {
  if (!S.press || e.pointerId !== S.press.pid) return;
  const drag = S.drag;
  S.press = null;
  S.drag = null;
  if (!drag) return;
  const move = dropMove(e, drag.id);
  finishDrag(drag.el, !move);
  if (move) send(move);
}

function onDragCancel(e) {
  if (!S.press || e.pointerId !== S.press.pid) return;
  const drag = S.drag;
  S.press = null;
  S.drag = null;
  if (drag) finishDrag(drag.el, false); // renderGame restores the saved order
}

// Alt+ArrowLeft/Right moves the focused card among the loose cards.
function onHandKey(e) {
  const el = e.target.closest('.hand .card');
  if (!el || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  e.preventDefault();
  const id = S.order.find((x) => String(x) === el.dataset.id);
  const staged = new Set(S.staged.flat());
  const loose = S.order.filter((x) => !staged.has(x));
  const i = loose.indexOf(id);
  const j = e.key === 'ArrowLeft' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= loose.length) return;
  reorder(id, e.key === 'ArrowLeft' ? loose[j] : (loose[j + 1] ?? null));
  savePrefs();
  S.focusId = el.dataset.id;
  renderGame();
}

function renderSummary(v, me, names, others) {
  const sum = v.summary;
  const shown = Boolean(sum) && v.phase !== 'play';
  const wasShown = !$('summary').hidden;
  $('summary').hidden = !shown;
  if (!shown) return;
  const w = sum.winner;
  const who = w === null ? 'Draw' : w === me ? 'You won' : `${names[w]} won`;
  const seats = [me, ...others];
  const tally = seats.map((s) => `${s === me ? 'you' : names[s]} ${v.handsWon[s]}`).join(', ');
  $('sum-title').textContent =
    v.phase === 'matchOver'
      ? `Match over: ${who} (hands: ${tally})`
      : `Hand ${v.handNo}: ${who}`;
  const rows = sum.lines[me].map((l, i) =>
    h('tr', {}, h('td', {}, l.label), seats.map((s) => h('td', {}, fmt(sum.lines[s][i].points)))),
  );
  $('sum-table').replaceChildren(
    h('tr', {}, h('th', {}), seats.map((s) => h('th', {}, s === me ? 'You' : names[s]))),
    ...rows,
    h('tr', { class: 'total' }, h('th', {}, 'Score'), seats.map((s) => h('th', {}, fmt(sum.scores[s])))),
  );
  // At the end of a match, the result table is replaced by every game of the match.
  const over = v.phase === 'matchOver';
  $('sum-table').hidden = over;
  $('match-games').hidden = !over;
  if (over) $('match-games').replaceChildren(h('h3', {}, 'Every hand of the match'), ...handTables(v, me, names, others));
  $('next').textContent = over ? 'New match' : 'Next hand';
  if (wasShown) return;
  // The table is taller than a phone, so bring the result (and its button) on screen.
  // Wait for a face-down finishing card to flip first, or the scroll would hide it.
  setTimeout(() => $('summary').scrollIntoView({ block: 'center' }), v.downCard != null ? FLIP_AFTER_MS + 700 : 0);
  if (!reduceMotion()) $('summary').animate([{ opacity: 0 }, { opacity: 1 }], EASE);
}

// One table per finished hand of the match (v.past), with each line and the score per player.
function handTables(v, me, names, others) {
  const seats = [me, ...others];
  return v.past.map((hand) =>
    h(
      'div',
      {},
      h('h3', {}, `Hand ${hand.handNo}`),
      h(
        'table',
        {},
        h('tr', {}, h('th', {}), seats.map((s) => h('th', {}, s === me ? 'You' : names[s]))),
        hand.lines[me].map((l, i) => h('tr', {}, h('td', {}, l.label), seats.map((s) => h('td', {}, fmt(hand.lines[s][i].points))))),
        h('tr', { class: 'total' }, h('th', {}, 'Score'), seats.map((s) => h('th', {}, fmt(hand.scores[s])))),
      ),
    ),
  );
}

// Opened by tapping the status line at the top of the table.
function renderBreakdown(v, me, names, others) {
  const hands = handTables(v, me, names, others);
  $('breakdown').replaceChildren(...(hands.length ? hands : [h('p', { class: 'muted' }, 'No hand has finished yet.')]));
}

// Creator only: a new seat code for a player, for their other device. Their old device loses the seat.
async function reseatPrompt() {
  const p = S.payload;
  const names = p.players.map((n, i) => (n && i !== 0 ? n : null)).filter(Boolean);
  const who = prompt(`Whose seat? Type one name: ${names.join(', ') || '(no other players yet)'}`);
  if (!who) return;
  const seat = p.players.findIndex((n) => n && n.toLowerCase() === who.trim().toLowerCase());
  if (seat < 1) return setStatus(`No player called ${who.trim()} here`);
  const r = await api('POST', `/api/games/${S.code}/reseat`, { name: S.name, seat });
  setStatus(`Seat code for ${r.name}: ${r.code}. Give it to them; it replaces their old device.`);
}

function renderGame() {
  if (S.drag) return; // mid-drag: the drop re-renders
  const p = S.payload;
  const me = seatOf(p);
  if (me < 0) return setStatus("You're not in this game");
  $('g-title').textContent = `Game ${S.code}`;
  const v = p.view;
  $('g-wait').hidden = Boolean(v);
  $('table').hidden = !v;
  $('chat-btn').hidden = !v; // chat lives on the table screen only
  if (!v) $('chat').hidden = true;
  renderBadge();
  $('reseat').hidden = me !== 0; // the creator (seat 0) can give a seat to another device
  if (!v) {
    const missing = p.players.filter((n) => !n).length;
    $('w-text').textContent = `Waiting for ${missing} more to join. Here: ${p.players.filter(Boolean).join(', ')}.`;
    $('w-code').textContent = S.code;
    return;
  }

  const first = !S.seen;
  S.seen = true;
  const names = p.players;
  // Opponents in the order they play after me.
  const others = names.slice(1).map((_, i) => (me + 1 + i) % names.length);
  const mine = v.hand;
  const handIds = new Set(mine.map((c) => c.id));
  // Staging only exists before a declaration; afterwards the cards must be selectable again.
  const opened = v.melds[me].length > 0; // until then, melds are staged and go down together
  S.staged = opened ? [] : S.staged.filter((g) => g.every((id) => handIds.has(id)));
  const stagedIds = new Set(S.staged.flat());
  // Mirrors isPureSequence in src/rules.js: a run, or three identical cards.
  const rules = v.rules ?? {};
  const pure = (g) => {
    const cs = g.map((id) => mine.find((c) => c.id === id));
    if (cs.length < 3) return false; // a pair from the five pairs rule is not a sequence
    if (cs.every((c) => !isWild(c) && c.r === cs[0].r && c.s === cs[0].s)) return true; // three identical cards
    if (cs.some((c) => c.joker === 'A')) return false; // rule-A jokers make a sequence impure
    const nat = cs.filter((c) => !isWild(c));
    return !(nat.length >= 2 && nat.every((c) => c.r === nat[0].r)) && validMeld(cs, rules);
  };
  const twoRuns = S.staged.filter(pure).length >= 2;
  const loose = orderHand(mine, v.handNo).filter((c) => !stagedIds.has(c.id));
  S.sel = new Set([...S.sel].filter((id) => loose.some((c) => c.id === id)));
  const selCards = loose.filter((c) => S.sel.has(c.id));
  const declared = v.declarer !== null;
  const playing = v.phase === 'play';
  const myTurn = playing && v.turn === me;
  const canAct = myTurn && v.drawn;
  const canDraw = myTurn && !v.drawn;

  const won = others.map((s) => `, ${names[s]} ${v.handsWon[s]}`).join('');
  const extra = v.extraLeft ? 'Bukharo not picked up' : 'Bukharo picked up';
  $('info').textContent = `Hand ${v.handNo} of 5 · ${extra} · Hands won: you ${v.handsWon[me]}${won}`;
  renderBreakdown(v, me, names, others);
  $('turn').textContent =
    v.phase === 'matchOver'
      ? 'Match over'
      : v.phase === 'handOver'
        ? 'Hand over'
        : !myTurn
          ? `Waiting for ${names[v.turn]}`
          : v.drawn
            ? v.canPass
            ? 'Your turn: lay down if you can, then end your turn'
            : opened
              ? 'Your turn: lay down if you can, then discard one'
              : declared
                ? 'Your turn: group your cards (two runs needed) and tap Lay down, or discard one'
                : 'Your turn: discard one, or group everything (two runs needed) and declare'
            : 'Your turn: draw or take the discard pile';

  $('opps').className = others.length > 1 ? 'many' : '';
  $('opps').replaceChildren(
    ...others.map((s) => {
      const n = v.counts[s];
      const backs = Math.min(n, 13); // the number is in the label; more backs would not fit
      const spread = others.length > 1 ? 4 : 7;
      return h(
        'div',
        { class: playing && v.turn === s ? 'opp active' : 'opp' },
        h('div', {}, `${names[s]}: ${n} ${n === 1 ? 'card' : 'cards'} in hand`),
        h(
          'div',
          { id: `opp-fan-${s}`, class: 'fan', 'aria-hidden': 'true' },
          Array.from({ length: backs }, (_, i) => h('span', { class: 'card back', style: `--a:${(i - (backs - 1) / 2) * spread}deg` })),
        ),
        h('div', { id: `opp-melds-${s}`, class: 'melds' }, v.melds[s].map((m) => meldBox(m.cards))),
      );
    }),
  );
  for (const s of others) fadeNew($(`opp-melds-${s}`), v.melds[s].length ? v.melds[s].map(meldKey) : ['none']);

  $('draw').disabled = !(canDraw && v.stockCount > 0);
  renderDraw(v.stockCount);
  $('take').disabled = !(canDraw && v.discard.length > 0);
  $('take').textContent = `Take pile (${v.discard.length})`;
  const dz = $('discard-cards');
  // While the hand is on, the server turns the card up; once it is over, we do after a moment.
  const key = (id) => `${S.code}:${v.handNo}:${id}`;
  const downId = v.downCard != null && !turnedUp.has(key(v.downCard)) ? v.downCard : null;
  dz.replaceChildren(
    ...v.discard.map((c) => {
      const attrs = { 'data-id': String(c.id), style: `--tilt:${tilt(c.id)}deg` };
      return c.id === downId
        ? h('span', { ...attrs, class: 'card back', role: 'img', 'aria-label': 'Face-down card' })
        : cardEl(c, attrs);
    }),
  );
  fadeNew(dz, v.discard.map((c) => c.id));
  const flip = v.discard.find((c) => key(c.id) === shownDown && c.id !== downId);
  if (flip && !reduceMotion())
    at('discard-cards', flip.id).animate([{ transform: 'rotateY(90deg)' }, { transform: 'rotateY(0deg)' }], { duration: 400, easing: 'ease-out' });
  const wasDown = shownDown;
  shownDown = downId === null ? null : key(downId);
  if (!playing && shownDown && shownDown !== wasDown) {
    const k = shownDown;
    setTimeout(() => {
      turnedUp.add(k);
      if (S.payload) renderGame();
    }, FLIP_AFTER_MS);
  }
  dz.scrollLeft = dz.scrollWidth;

  const own = v.melds[me];
  $('my-melds').replaceChildren(
    ...(own.length ? own.map((m) => meldBox(m.cards, () => addTo(m.id))) : [h('span', { class: 'muted' }, 'None yet')]),
  );
  fadeNew($('my-melds'), own.length ? own.map(meldKey) : ['none']);
  $('staged').replaceChildren(
    ...(S.staged.length
      ? S.staged.map((g, i) => meldBox(g.map((id) => mine.find((c) => c.id === id)), () => ungroup(i)))
      : [h('span', { class: 'muted' }, 'None')]),
  );
  fadeNew($('staged'), S.staged.length ? S.staged.map((g) => g.join()) : ['none']);
  const handBefore = snapshotHand();
  // Cards drawn during this hand (a new hand deals everything, so it resets) are ringed until they are played.
  const sameHand = !first && shownHand === v.handNo;
  if (!sameHand) freshIds = new Set();
  for (const c of loose) if (sameHand && !handBefore.has(String(c.id))) freshIds.add(c.id);
  freshIds = new Set([...freshIds].filter((id) => loose.some((c) => c.id === id)));
  $('hand').replaceChildren(
    ...loose.map((c) => {
      const on = S.sel.has(c.id);
      return cardEl(c, {
        class: [on ? 'sel' : '', freshIds.has(c.id) ? 'fresh' : ''].filter(Boolean).join(' '),
        'aria-pressed': String(on),
        'data-id': String(c.id),
        onclick: () => tapCard(c.id),
      });
    }),
  );
  if (!first) flipHand(handBefore);
  shownHand = v.handNo;
  if (S.focusId !== null) {
    handEl(S.focusId)?.focus();
    S.focusId = null;
  }

  const pairSel = rules.fivePairs && identicalPair(selCards);
  $('group').disabled = !(playing && !opened && (pairSel || (selCards.length >= 3 && validMeld(selCards, rules))));
  // After someone else declared, your melded cards plus the last card go out: Declare sends that last card.
  const pairsStaged = S.staged.filter((g) => g.length === 2).length;
  $('declare').disabled = !(canAct && loose.length === 1 && (declared ? opened : twoRuns || pairsStaged === 5));
  $('meld').disabled = !(myTurn && declared && (opened ? S.sel.size > 0 : twoRuns));
  // Before a declaration, your last card is the declaration itself, so Discard is off; after one, the last card goes out as Finish.
  $('discard').disabled = !(canAct && S.sel.size === 1 && (loose.length > 1 || (declared && opened)));
  $('pass').hidden = !(playing && v.canPass);
  $('group').hidden = $('declare').hidden = !$('pass').hidden; // unusable then, and five buttons do not fit a phone
  // Five pairs is a second route through Declare, so it gets its own label and line.
  $('declare').textContent = pairsStaged === 5 && !declared ? 'Five pairs' : 'Declare';
  // One line: why the buttons are off, or the next step.
  const pairsReady = pairsStaged === 5 && !declared && !$('declare').disabled;
  $('hint').textContent = !playing
    ? ''
    : !myTurn
      ? 'Wait for your turn'
      : !canAct
        ? 'Draw or take the pile first'
        : !$('group').disabled || !$('discard').disabled || !$('meld').disabled
          ? ''
          : pairsReady
            ? 'Five pairs: discard one card to take the Bukharo'
            : !$('declare').disabled
              ? 'Tap Declare to lay down and take the Bukharo'
              : loose.length === 1 && !declared
                ? 'Declaring needs two runs first'
                : S.sel.size === 0
                  ? 'Select cards to group, or one to discard'
                  : selCards.length === 2
                    ? 'Pick a third card to group, or deselect one to discard'
                    : 'Those cards do not form a set or run';
  renderSummary(v, me, names, others);
  fanfare(v, names, me);
}

// ---------- fanfare ----------
// Once per declaration and per finish on this device, so it also plays if you open the game later.
function fanfare(v, names, me) {
  const finished = v.phase !== 'play' && v.downCard != null;
  const who = finished ? v.turn : v.phase === 'play' ? v.declarer : null;
  if (who === null || document.hidden) return;
  const event = `${v.handNo}:${finished ? 'finish' : 'declare'}`;
  if (localStorage.getItem(`bukharo.cheered.${S.code}`) === event) return;
  localStorage.setItem(`bukharo.cheered.${S.code}`, event);

  const text = `${who === me ? 'You' : names[who]} ${finished ? 'finished' : 'declared'}!`;
  const box = h('div', { class: 'cheer', role: 'status' }, h('strong', {}, text));
  document.body.append(box);
  setTimeout(() => box.remove(), 2400);
  if (reduceMotion()) return;
  box.firstChild.animate(
    [{ scale: '0.3', opacity: 0 }, { scale: '1.12', opacity: 1, offset: 0.2 }, { scale: '1', opacity: 1, offset: 0.3 }, { scale: '1', opacity: 1, offset: 0.85 }, { scale: '1', opacity: 0 }],
    { duration: 2400, easing: 'ease-out' },
  );
  for (let i = 0; i < 48; i++) {
    const suit = 'SHDC'[i % 4];
    const bit = h('i', { class: suit === 'H' || suit === 'D' ? 'red' : '', 'aria-hidden': 'true' }, SUIT[suit]);
    bit.style.left = `${Math.random() * 100}%`;
    box.append(bit);
    bit.animate(
      [{ translate: '0 -10vh', rotate: '0deg' }, { translate: `${Math.random() * 80 - 40}px 110vh`, rotate: `${Math.random() * 720 - 360}deg` }],
      { duration: 1300 + Math.random() * 900, delay: Math.random() * 500, fill: 'both', easing: 'ease-in' },
    );
  }
}

// ---------- card flights ----------
// A flight is a temporary clone that travels from a source rect to a destination card. The real destination is
// hidden until its clone lands; endFlight restores it however the flight ends (landing, cancel, or a screen change).
const FLY_MS = 420;
const SHADOW = ['drop-shadow(0 2px 2px rgba(0,0,0,.35))', 'drop-shadow(0 22px 14px rgba(0,0,0,.4))'];
const live = new Set(); // flights in the air: { el, anim, dst }
const flying = new Set(); // card ids whose destination must not pop in while their flight runs

const cardSize = () => (matchMedia('(min-width: 768px)').matches ? { width: 64, height: 92 } : { width: 46, height: 66 });
const at = (box, id) => $(box).querySelector(`[data-id="${id}"]`);
const areaRect = (id) => {
  const r = $(id).getBoundingClientRect();
  const s = cardSize();
  return { left: r.left + (r.width - s.width) / 2, top: r.top + (r.height - s.height) / 2, width: s.width, height: s.height };
};
const rectIn = (boxes, id) => {
  for (const box of boxes) {
    const el = at(box, id);
    if (el) return el.getBoundingClientRect();
  }
  return null;
};
const tilt = (id) => ([...String(id)].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 11) - 5; // deterministic, -5..5 degrees

// Draw pile: a stack of card backs whose thickness follows the cards left.
function renderDraw(n) {
  const b = $('draw');
  if (b.dataset.n === String(n)) return;
  b.dataset.n = String(n);
  b.classList.toggle('empty', n === 0);
  const layers = Math.min(12, Math.ceil(n / 4));
  b.replaceChildren(
    h('span', { class: 'stack', 'aria-hidden': 'true' }, ...Array.from({ length: layers }, (_, i) => h('span', { class: 'card back layer', style: `transform: translateZ(${i * 1.2}px)` }))),
    h('span', { class: 'cnt' }, `Draw (${n} left)`),
  );
}

// Diffs the last payload against the new one. Source rects are read now, before the re-render; destinations are
// resolved after it. Only the diff matters, so my moves and the opponent's polled moves use the same code.
function planFlights(a, b) {
  const me = seatOf(b);
  const av = a.view;
  const v = b.view;
  if (me < 0 || !av || !v) return [];
  const same = av.handNo === v.handNo;
  const plan = [];
  const others = v.counts.map((_, s) => s).filter((s) => s !== me);
  // Whoever had the turn last time; a poll can miss turns, then the flight just starts from that player.
  const actor = av.turn !== me ? av.turn : others[0];
  const fan = (s) => `opp-fan-${s}`;
  const add = (c, from, fromFace, toFace, to, hide = true) => {
    if (from?.width) plan.push({ key: c ? String(c.id) : null, c, from, fromFace, toFace, to, hide });
  };
  const before = new Set(av.hand.map((c) => c.id));
  const now = new Set(v.hand.map((c) => c.id));
  const pile = new Set(av.discard.map((c) => c.id));
  const gained = same ? v.hand.filter((c) => !before.has(c.id)) : v.hand;
  const seen = new Set(av.melds.flat().flatMap((m) => m.cards.map((c) => c.id)));

  // My discard, or the opponent's discard, became the new top of the pile.
  const top = v.discard.at(-1);
  if (same && top && v.discard.length > av.discard.length) {
    const src = rectIn(['hand'], top.id);
    add(top, src ?? areaRect(fan(actor)), Boolean(src), top.id !== v.downCard, () => at('discard-cards', top.id));
  }
  // New or extended melds: from my hand or staged groups, or from the opponent's fan.
  for (const c of v.melds[me].flatMap((m) => m.cards)) {
    if (!seen.has(c.id)) add(c, rectIn(['hand', 'staged', 'discard-cards'], c.id), true, true, () => at('my-melds', c.id));
  }
  for (const s of others) {
    for (const c of v.melds[s].flatMap((m) => m.cards)) {
      if (seen.has(c.id)) continue;
      const src = rectIn(['discard-cards'], c.id);
      add(c, src ?? areaRect(fan(s)), Boolean(src), true, () => at(`opp-melds-${s}`, c.id));
    }
  }
  // My draw (stock) or take pile (discard), including the 13 extra cards after a declaration and a new deal.
  for (const c of gained) {
    const fromPile = pile.has(c.id);
    const src = fromPile ? (rectIn(['discard-cards'], c.id) ?? areaRect('discard-cards')) : areaRect('draw');
    add(c, src, fromPile, true, () => at('hand', c.id));
  }
  // The opponent took the pile: those cards fly to their fan, face up then face down.
  if (same) {
    for (const c of av.discard) {
      if (!now.has(c.id) && !v.discard.some((x) => x.id === c.id)) add(c, rectIn(['discard-cards'], c.id), true, false, () => $(fan(actor)), false);
    }
  }
  // The opponent drew from the stock: whatever the stock lost beyond my own draws (a new deal gives them all theirs).
  const drawnMine = gained.filter((c) => !pile.has(c.id)).length;
  const oppDraws = same
    ? Array(Math.max(0, av.stockCount - v.stockCount - drawnMine)).fill(actor)
    : others.flatMap((s) => Array(v.counts[s]).fill(s));
  for (const s of oppDraws) add(null, areaRect('draw'), false, false, () => $(fan(s)), false);
  return plan;
}

// Starts the clones. Stagger is capped so the last flight lands within about 1.2s.
function runFlights(plan) {
  const step = Math.min(70, 750 / Math.max(1, plan.length - 1));
  plan.forEach((f, i) => {
    const dst = f.to();
    const to = dst?.getBoundingClientRect();
    if (!to?.width) return;
    if (f.hide) dst.style.visibility = 'hidden';
    const front = f.c ? cardEl(f.c) : h('span', { class: 'card back' });
    const el = h('div', { class: 'fly', 'aria-hidden': 'true' }, h('div', { class: 'fly-in' }, front, h('span', { class: 'card back' })));
    el.style.width = `${f.from.width}px`;
    el.style.height = `${f.from.height}px`;
    document.body.append(el);
    const sc = to.width / f.from.width;
    const mid = { x: (f.from.left + to.left) / 2, y: (f.from.top + to.top) / 2 - 26, s: (1 + sc) / 2 }; // the lift
    const delay = i * step;
    const anim = el.animate(
      [
        { transform: `translate(${f.from.left}px, ${f.from.top}px) scale(1)`, filter: SHADOW[0] },
        { transform: `translate(${mid.x}px, ${mid.y}px) scale(${mid.s})`, filter: SHADOW[1], offset: 0.5 },
        { transform: `translate(${to.left}px, ${to.top}px) scale(${sc})`, filter: SHADOW[0] },
      ],
      { duration: FLY_MS, delay, easing: 'ease-in-out', fill: 'backwards' },
    );
    // Face-down to face-up (or back) turns the clone over; card backs are pure CSS.
    el.firstChild.animate(
      [{ transform: `rotateY(${f.fromFace ? 0 : 180}deg)` }, { transform: `rotateY(${f.toFace ? 0 : 180}deg)` }],
      { duration: FLY_MS, delay, easing: 'ease-in-out', fill: 'backwards' },
    );
    const rec = { el, anim, dst: f.hide ? dst : null };
    live.add(rec);
    anim.onfinish = () => endFlight(rec);
  });
}

function endFlight(rec) {
  if (!live.delete(rec)) return;
  rec.el.remove();
  if (rec.dst?.isConnected) rec.dst.style.visibility = '';
}

function cancelFlights() {
  for (const rec of [...live]) {
    rec.anim.cancel();
    endFlight(rec);
  }
}

// ---------- table chat ----------

// Unread = messages from others after the last one this player opened the chat on.
const chatReadKey = () => `bukharo.chatRead.${S.code}`;
const chatRead = () => Number(localStorage.getItem(chatReadKey()) ?? 0);

function setChat(list) {
  const json = JSON.stringify(list);
  if (json === S.chatJson) return;
  S.chat = list;
  S.chatJson = json;
  renderChat();
}

function renderChat() {
  if (!$('chat').hidden) localStorage.setItem(chatReadKey(), String(S.chat.at(-1)?.id ?? 0));
  const log = $('chat-log');
  log.replaceChildren(
    ...S.chat.map((m) => {
      const li = document.createElement('li');
      const who = document.createElement('b');
      who.textContent = m.name;
      li.append(who, `: ${m.text}`);
      return li;
    }),
  );
  log.scrollTop = log.scrollHeight;
  renderBadge();
}

// The bubble counts unread messages even when the table was painted before the chat arrived.
function renderBadge() {
  const me = seatOf(S.payload);
  const unread = S.chat.filter((m) => m.id > chatRead() && m.seat !== me).length;
  const open = !$('chat').hidden;
  $('chat-badge').hidden = open || unread === 0;
  $('chat-badge').textContent = unread;
  $('game-top').classList.toggle('pinned', !$('chat-badge').hidden); // keep the bubble in view while scrolling
}

function toggleChat() {
  $('chat').hidden = !$('chat').hidden;
  renderChat();
  if (!$('chat').hidden) $('chat-text').focus();
}

async function sendChat(e) {
  e.preventDefault();
  const input = $('chat-text');
  const text = input.value.trim();
  if (!text) return;
  const code = S.code;
  try {
    await api('POST', `/api/games/${code}/chat`, { name: S.name, text });
    if (code !== S.code) return;
    input.value = '';
    await refreshGame();
  } catch (err) {
    setStatus(err.message);
  }
}

// ---------- routing and polling ----------

function route() {
  cancelFlights();
  const joinCode = new URLSearchParams(location.search).get('join');
  const code = location.hash.startsWith('#/') ? location.hash.slice(2) : '';
  if (joinCode) {
    S.code = null;
    S.joinCode = joinCode.toLowerCase();
    $('join-code').textContent = S.joinCode;
    $('join-name').value = S.name;
    loadJoinRules(S.joinCode);
    return show('join');
  }
  if (code === 'account') {
    S.code = null;
    show('me');
    return renderMe().catch((e) => setStatus(e.message));
  }
  if (code) {
    if (code !== S.code) openGame(code);
    return show('game');
  }
  S.code = null;
  show('home');
  renderHome();
}

async function tick() {
  if (document.hidden || S.locked) return;
  if (S.code) await refreshGame();
  else if (!$('home').hidden) await renderHome();
}

function init() {
  $('name').value = S.name;
  // Typed names save as you type; the home list picks them up on its next refresh (tick). readName still validates on the actions.
  const saveTypedName = (e) => {
    const n = e.target.value.trim();
    S.name = n;
    localStorage.setItem('bukharo.name', n);
    $(e.target.id === 'name' ? 'join-name' : 'name').value = e.target.value;
  };
  $('name').addEventListener('input', saveTypedName);
  $('join-name').addEventListener('input', saveTypedName);
  // When signed in, a name typed on the home screen is saved to the account, so other browsers get it too.
  $('name').addEventListener('change', (e) => {
    const n = e.target.value.trim();
    if (n && localStorage.getItem('bukharo.session')) api('POST', '/api/me/name', { name: n }).catch((err) => setStatus(err.message));
  });
  $('invite').onclick = run(invite);
  $('joinbtn').onclick = run(joinByCode);
  $('accept').onclick = run(acceptJoin);
  $('alerts').onclick = run(enableAlerts);
  $('later').onclick = () => {
    sessionStorage.setItem('bukharo.later', '1');
    renderNotify();
  };
  $('gate').onsubmit = unlock;
  $('acct-open').onclick = () => (location.hash = '#/account');
  $('me-back').onclick = () => (location.hash = '#/');
  $('me-signout').onclick = run(async () => {
    await signOut();
    location.hash = '#/';
  });
  $('clear-cache').onclick = run(clearCache);
  $('passkey-in').onclick = () => passkeyButton().catch(quietError);
  syncAccount();
  $('install').open = isIos();
  $('start-game').open = S.games.length === 0; // a first-time visitor starts here; returning players see their games first
  $('w-share').onclick = run(() => shareInvite(S.code));
  $('reseat').onclick = run(() => reseatPrompt());
  $('back').onclick = () => (location.hash = '#/');
  $('info').onclick = () => {
    $('breakdown').hidden = !$('breakdown').hidden;
    $('info').setAttribute('aria-expanded', String(!$('breakdown').hidden));
  };
  $('draw').onclick = () => send({ type: 'draw' });
  $('take').onclick = () => send({ type: 'takePile' });
  $('group').onclick = group;
  $('declare').onclick = declare;
  $('meld').onclick = () =>
    send(S.payload.view.melds[seatOf(S.payload)].length ? { type: 'layDown', cards: [...S.sel] } : { type: 'layDown', melds: S.staged });
  $('discard').onclick = () => send({ type: 'discard', card: [...S.sel][0] });
  $('pass').onclick = () => send({ type: 'pass' });
  $('chat-btn').onclick = toggleChat;
  $('chat-form').onsubmit = sendChat;
  $('next').onclick = () => send({ type: 'next' });
  localStorage.removeItem('bukharo.sort'); // old auto-sort setting, no longer used
  const hand = $('hand');
  hand.addEventListener('pointerdown', onHandDown);
  hand.addEventListener('keydown', onHandKey);
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragCancel);

  window.addEventListener('hashchange', route);
  window.addEventListener('pagehide', cancelFlights);
  document.addEventListener('visibilitychange', () => document.hidden && cancelFlights());
  document.addEventListener('visibilitychange', () => document.hidden && leaveGame());
  window.addEventListener('pagehide', leaveGame);
  window.addEventListener('focus', tick);
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, POLL_MS);

  setupAlerts();
  route();
  tick();
}

init();

// Google sign-in: the button is drawn by script so it can match the card's width.
// The script loads here, after onGoogleCredential exists. Client ID must match wrangler.toml's GOOGLE_CLIENT_ID.
const GOOGLE_CLIENT_ID = '402933189559-37kqb8iobejln9tsfnpehn7k59ot5dps.apps.googleusercontent.com';
function drawGoogleButton() {
  const box = $('g-signin');
  if (!box || !window.google?.accounts?.id) return;
  const width = Math.min(400, Math.max(200, Math.round(box.getBoundingClientRect().width)));
  box.replaceChildren();
  google.accounts.id.renderButton(box, { type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width });
}
{
  const gsi = document.createElement('script');
  gsi.src = 'https://accounts.google.com/gsi/client';
  gsi.async = true;
  gsi.onerror = () => ($('g-off').hidden = false);
  setTimeout(() => {
    if (!$('g-signin').hasChildNodes()) $('g-off').hidden = false;
  }, 8000);
  gsi.onload = () => {
    google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: window.onGoogleCredential, auto_select: false });
    drawGoogleButton();
    let t;
    window.addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(drawGoogleButton, 200);
    });
  };
  document.head.append(gsi);
}
