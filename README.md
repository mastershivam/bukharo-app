# Bukharo

Bukharo is a card game for 2 to 6 players, played in the browser. Each player can join from their phone's Home Screen. Games are shared by invite link or a code, and players get a push notification when it is their turn.

This README covers three things: how the system fits together, how the code is organised, and the game rules as the code enforces them. Keep it up to date: any change to the architecture, the code layout or the rules must be reflected here in the same change.

---

## 1. System architecture

```mermaid
flowchart LR
  subgraph Client["Browser / Home Screen app"]
    UI["index.html + app.js<br/>polls every 4 s<br/>passkey buttons, x-session header"]
    SW["sw.js<br/>push and Home Screen badge"]
    DASH["dashboard.html"]
  end
  subgraph CF["Cloudflare"]
    W["Worker (src/server.js)<br/>checks APP_PASSWORD if set<br/>/api/games, /api/auth, /api/me, /api/dashboard, /api/push/key"]
    G[("Durable Object Game, one per code<br/>state, names, push subs, rules, chat, log, logSeq<br/>runs rules.js, sends Web Push")]
    I[("Durable Object Index, one total<br/>code list, sessions 30 days, account games,<br/>passkeys, passkey challenges 5 min")]
  end
  GOOG["Google<br/>ID token, certs checked in the Worker"]
  PUSH["Push services: Apple, Google, Mozilla, Windows<br/>web push, no game data"]
  UI -- "HTTPS /api/*" --> W
  DASH -- "HTTPS /api/dashboard" --> W
  UI -- "Google button (GIS)" --> GOOG
  GOOG -- "ID token" --> W
  W --> G
  W --> I
  G -- "turn push" --> PUSH
  PUSH --> SW
```

**Components**

- **Worker (`src/server.js`).** The only entry point. Static files come from `public/` through the `[assets]` binding in `wrangler.toml`. Requests under `/api/` are handled in code. When `APP_PASSWORD` is set, every `/api/` request must send it in the `x-password` header; the check uses a constant-time compare.
- **Game Durable Object (`Game` class).** One object per game code (`idFromName(code)`). It is the single writer for its game: it loads the state, applies one move through `rules.js`, saves the new state and a log entry in one write, and sends push notifications. All game state lives in its storage.
- **Index Durable Object (`Index` class).** A single object named `all`. Each new game adds a `code:<code>` key so the dashboard can list games. Games created before the index existed are not listed. It also holds the sign-in data: `sess:<token>` (a signed-in session, kept 30 days), `acct:<account>` (the game codes an account plays, newest first, up to 200), `left:<account>` (game codes the account left; a sign-in sync does not add these back, and a join by invite clears them), `pk:<credential id>` (a passkey's public key and owner) and `chal:<challenge>` (a passkey challenge, valid 5 minutes and used once). `name:<account>` (the name saved on the account with `POST /api/me/name`; a signed-in device with no name takes it on sync, and `/api/me` returns it).
- **Sign-in (optional).** Two ways in, both optional. **Google:** the client gets a Google ID token from Google's button, and the Worker checks its signature against Google's published keys, its issuer, its audience (`GOOGLE_CLIENT_ID`) and its expiry. **Passkeys:** WebAuthn with ES256 keys, discoverable credentials and no attestation check. Either way the Worker returns a random session token, which the app keeps in `localStorage` and sends as `x-session`. A signed-in player's games show on any browser they sign in on. On sign-in the app first sends this browser's game codes to `/api/me/games` (so games made before signing in are linked to the account), then pulls the account's codes from `/api/me`. Sign-ins, sign-outs, passkeys created, account name and game-list changes, failed sign-ins and browser error reports are counted per day in the Index object under `c:<day>:<event>`, with no names or IDs. Each new game (create, join by link or join by code) is recorded with `/api/me/games` as it is made; if that save fails the app shows a message saying the game is on this device only. Without sign-in, games are known only in the browser that made them. The passkey button is one control, "Sign in or create a passkey" (`passkeyButton` in `public/app.js`): it tries sign-in first and creates a passkey only when none is found here, which needs the typed home-screen name. A cancelled prompt shows "Cancelled". If Google's script does not load within 8 seconds, or fails, the panel shows "Google sign-in unavailable right now." The name is used as the account's display name and for the stats page.
- **Account page (`#/account`, `renderMe` and `clearCache` in `public/app.js`; `#me` in `public/index.html`).** Opened from the home screen's "Your account" button when signed in. It shows the account's games played (finished matches), games won, average points per hand, hands played, and the five opponents it plays with most, read from the game logs through `/api/me/stats` (see `src/stats.js`). It also has Sign out (which moved here from the home screen; the line under it says your games stay on this device) and Clear cache: this signs out, deletes every `bukharo.*` key in `localStorage` except `bukharo.password` (name, session, games list, alerts flag and per-game saved state), deletes the browser's cache storage, asks the service worker to update, clears session storage and reloads. If no name is typed on the home screen, the page says so instead of showing empty stats. Games on the account come back on sign-in; device-only games are lost unless their invite links are kept. The push subscription is not removed by this.
- **Home screen (`public/index.html`).** The header row has the title on the left and, when signed in, the "Your account" button on the right (`#acct-open`, shown by `renderAccount` in `public/app.js`). In order: the name field, then "My turn" and "Waiting on others" lists (each row says whose turn it is; each row has a small "x" button in its top-right corner, inside the card (labelled "Leave game" for screen readers; it also clears a row that says "Not in this game"), which asks "Are you sure..." and warns that a reinvite is needed to rejoin; `leaveFromHome` in `public/app.js`), or "No games yet. Start one below." when there are none. Returning players see their games first. Then the turn-alerts card, which appears only once the player has a game (and "Not now" hides it for the session). Then "Start a game" (number of players, the optional rules, and a full-width Invite that shares the invite link; no code is needed to start) and "Join a game" (paste the invite link, then Join), each a collapsed accordion (`<details>`). "Start a game" opens by itself when the player has no games (set once at start-up in `init`). Then a collapsed "How to play" accordion (`<details>`, static text summarising section 3 of this file; no script), then the sign-in panel (Google button and passkey buttons; once signed in, a "Your account" button opens the account page). The sign-in panel is optional. The last thing on the home page is a footer with Privacy and Terms links (`#site-footer`, `.home-footer`, after the install accordion; shown on the home screen only, also when signed in; `show` in `public/app.js` sets its `hidden`). The "Add Bukharo to your Home Screen" accordion (`#install`, also on the join page) has two short lists: iPhone (Safari: Share, then Add to Home Screen, with Open as Web App on, then Add) and Android (Chrome: the ⋮ menu, then Install app, or Add to Home screen on older builds). `app.js` opens it by itself on iPhone only. Joining through a shared link opens the join page, where the player enters a name and taps Accept.
- **Google sign-in loading.** `public/app.js` loads Google's script (`accounts.google.com/gsi/client`) itself, at the end of the file, after `window.onGoogleCredential` is defined. On load it calls `google.accounts.id.initialize` with the client ID and the callback, then draws the button into `#g-signin` with `renderButton`, at the card's width (200 to 400 px, redrawn on resize). The container uses `color-scheme: light`, so the Google iframe has no opaque white square behind it on the dark page. The script tag is no longer in the HTML.
- **Home Screen badge.** The app sets the app icon badge (Badging API, iOS 16.4 and later, installed app only) to the number of games waiting on this player. It is set whenever the home list or a game is polled. The service worker sets it to 1 on a turn push, and the next poll corrects it. Subscriptions made before this change have no keys, so their turn pushes do not set the badge until the app re-subscribes on its next load.
- **Client (`public/`).** Plain JavaScript with no build step. It stores the player's name, games, alert setting and each game's chat read position in `localStorage`. Each seat's card order and staged groups are kept on the server (see below), and the device keeps a copy only until the server's copy arrives, and renders the table from the server's view of the game. It polls the game every 4 seconds while the page is visible. Server text is only set with `textContent`. Every card face is a static SVG, original artwork: 53 files in `public/art/` (one per rank and suit, plus `JK.svg`), generated by `node scripts/court-art.js` (the aces are drawn by `scripts/ace-art.js`) and styled by `.card.face` in `public/style.css`. Rank and suit sit in a serif in the top-left corner. Each J, Q and K figure stands in front of a large pale suit shape, in red or black to match the suit. Each ace is a white card with corner scrollwork around a large suit filled with engraved ornament (pinstripes, scrolls and leaves), in black or red. The joker is a jester in the same style as the court figures, with JOKER spelled down the side (`JK.svg`). The 2 to 10 use the classic printed pip layouts on an off-white face, with a small rank and suit in the top-left and, upside down, the bottom-right corner. A card marked as a joker (the rule-A 2 of spades and 7 of diamonds) gets a gold edge.
- **Table chat deletion.** Chat messages are deleted 30 days after they are sent. A daily alarm in the Game object (`alarm()`) removes them from the chat list and from the log, so the copies in the log go too. Other log entries are kept. The chat list also keeps only the newest 50 messages.
- **Table chat.** On the table screen only, a Chat button opens a message list and a text box. Messages are up to 200 characters. A red bubble with the unread count flashes on the Chat button when another player has written since the chat was last opened. While the bubble shows, the table header (`#game-top`, class `pinned`) sticks to the top of the screen so it stays visible when scrolling. Chat never sends a push notification. The newest 50 messages come back with each poll; every message is also written to the game log.
- **Service worker (`public/sw.js`).** Shows a generic "Your game has an update" notification for each push. Tapping the notification focuses or opens the app. Opening a game (`openGame` in `public/app.js`) closes all of the app's notifications in the notification center. A push that means it is now this player's turn carries only `{"turn":true}`, encrypted for the device (RFC 8291, `src/push.js`), and the service worker then sets the Home Screen badge to 1. No game data leaves the server through push.
- **Push.** Web Push with VAPID keys, stored as Worker secrets. A push is skipped when the subscribed device has polled the game in the last 6 seconds, because the open app shows the change itself. The app tells the server as soon as it goes to the background, so its device stops counting as open at once. Each skip is logged as a `skip` entry with reason `open`. Presence is kept per push endpoint in memory, so another device under the same name does not suppress the push. Only push services on a fixed host list are accepted as subscription endpoints.
- **Dashboard (`public/dashboard.html`).** Reads `/api/dashboard`, which needs `APP_PASSWORD` to be set. Every KPI tile is clickable and opens a detail view in the same panel: game-based tiles list the games, hands, moves, rejects, pushes, leaves or chat messages behind the number; optional-rule tiles list the games that chose the rule; daily-count tiles (sign-ins, passkeys, sign-outs, account changes, browser errors, hand order saves) show a per-day table, newest first. It shows totals, three charts (games started and moves per day for the last 14 days, and games by status), and a table of every indexed game, with a per-game view. The charts are inline SVG drawn from the data already loaded, with no library. Clicking a bar opens the records behind it (the games started or moves on that day, or the games in that status). It uses the game's dark felt palette (CSS variables in the page's `<style>`, no toggle).

**Request flow for a move**

1. The client sends `POST /api/games/<code>/move` with its name and the move.
2. The Worker checks the password (if set), checks the code format, and forwards the request to that game's Durable Object.
3. The Game object looks up the seat for the name, then calls `applyMove(state, seat, move)`.
4. If the move is refused, a `ok: false` entry is logged and the client gets a 400 with the reason. If it is accepted, the new state and an `ok: true` entry are saved in one write.
5. Other players are pushed if the hand or phase changed. Only the next player is pushed if just the turn changed.
6. The response is the view for the caller's seat (`viewFor`), which never includes other players' hands, the stock or the extra pile.

**Storage keys in each game object**

| Key | Contents |
| --- | --- |
| `game` | `{ code, names, state, subs, rules }`. `rules` holds the optional rules chosen at creation (all off by default). `names` has one entry per seat (null if not yet joined). `subs` holds each seat's push endpoint and, when the browser gave them, its `p256dh` and `auth` keys (for encrypted turn pushes). |
| `chat` | The newest 50 table chat messages: `{ id, seat, name, text, at }`. `id` is the log sequence number of the message. |
| `logSeq` | Counter for log entries. |
| `log:00000001`, ... | Log entries (create with the chosen `rules`, join, leave, subscribe, every move, rejected move, push result, skipped push, chat). Read through `/log` and `/metrics`. Chat entries have type `chat` and the text, and are not counted as moves. Skipped pushes have type `skip` and reason `open`. |

### Data architecture

Everything the server keeps lives in Cloudflare Durable Object storage, except what the browser keeps on the device. Nothing is sent to a third-party store. The dashboard computes its numbers on each request and stores none of them.

```mermaid
flowchart LR
  subgraph Browser[Browser, on the player's device]
    LS[localStorage and sessionStorage<br/>password, session token, game list, name, alert and chat-read marks]
  end
  subgraph Worker[Worker: src/server.js]
    API[/api/ routes/]
  end
  subgraph GameDO[Game Durable Object, one per code]
    GS[game state, names, rules, push subscriptions, hand order per seat]
    CH[chat list, newest 50]
    LOG[log entries log:seq]
    SEEN[open-app marks, in memory only]
  end
  subgraph IndexDO[Index Durable Object, one named all]
    IDX[code index, sessions, accounts, passkeys, challenges]
    CNT[daily counters c:day:event]
  end
  PUSH[Push services<br/>Apple, Google, Mozilla, Microsoft]
  DASH[dashboard.html]

  API --> GameDO
  API --> IndexDO
  GameDO -- turn alerts --> PUSH
  DASH -- GET /api/dashboard + x-password --> API
  API -- every game's log via /stats --> GameDO
  API -- counts via /counts --> IndexDO
  Browser -- move, chat, sign-in calls --> API
```

**What is kept, and for how long**

| Data | Where | Kept for |
|---|---|---|
| Game state, names, rules, hand order per seat | Game DO `game`, `prefs` | Until the game is deleted by hand |
| Push subscription per seat (endpoint and keys) | Game DO `game.subs` | Until the push service reports it gone (404 or 410); the next subscribe replaces it |
| Table chat | Game DO `chat` | The newest 50 messages, and each message for 30 days (a daily sweep deletes it from the list and the log) |
| Game log (moves, rejected moves, joins, leaves, chat, subscribe, push results, create with rules) | Game DO `log:<seq>` | Until deleted by hand; chat entries are swept after 30 days |
| Game code index | Index DO `code:<code>` | Until deleted by hand |
| Sign-in session (token, account, name) | Index DO `sess:<token>` | 30 days; expired sessions are refused, not deleted |
| Account game list, left games, saved name | Index DO `acct:`, `left:`, `name:` | Until changed or deleted by hand |
| Passkey public key and owner | Index DO `pk:<id>` | Until deleted by hand |
| Passkey challenge | Index DO `chal:<challenge>` | Deleted when used; an unused one is refused after 5 minutes but not removed |
| Daily counters (sign-ins, sign-outs, account changes, browser errors, hand order saves) | Index DO `c:<day>:<event>` | Not deleted |
| Open-app marks (which device is in the app) | Game DO memory | Until the Game object restarts |
| Shared app password, sign-in token, game list, name, alert and chat-read marks | Browser `localStorage`; `bukharo.later` in `sessionStorage` | Until the player clears them ("Clear cache" removes the token, name and game list, keeps the password) |

**What is logged and counted**

- Each game's log gets one entry per accepted action (`ok: true`) and per refused one (`ok: false`, with the error). Entry types: `create` (with the optional rules), `join`, `leave`, the turn actions (`draw`, `takePile`, `layDown`, `meld`, `add`, `discard`, `declare`, `fivePairs`, `pass`, `next`), `chat`, `subscribe`, `push`. Each entry carries its time, seat, name, hand number and the phase after the action; hand ends also carry the scores and winner.
- Daily counters (`count` op) are bumped by the Worker: `signin-google`, `signin-passkey`, `signin-failed`, `passkey-created`, `signout`, `name-saved`, `account-games-added`, `account-game-removed`, `browser-error` (from `/api/client-error`) `hand-prefs-saved`, `rules-viewed` (a join screen fetched the optional rules) and `seat-reshared` (the creator gave a seat code).

**How it reaches the dashboard**

1. The dashboard sends `GET /api/dashboard` with the password in `x-password`. Without `APP_PASSWORD` set on the server, it is refused.
2. The Worker lists every code in the Index DO and asks each Game DO for its metrics (`/stats`). Each Game DO runs `summarize()` on its own log (`src/log.js`).
3. The Worker asks the Index DO for the counters (`/counts`), which returns totals and per-day counts.
4. `overview()` adds the per-game metrics into the totals. The response holds the totals, every game's metrics, the counter totals and the per-day counts. The page draws every tile, chart and table from that response and nothing else.

**Who can see it**

- **A player:** the state of the games they are in, including the other players' names, scores and table chat. Each seat sees only its own hand order (`prefs`).
- **A signed-in player:** their account's games, name and stats (`/api/me`, with their session token). Their stats come from the game logs and are not stored separately.
- **Anyone with `APP_PASSWORD`:** the dashboard, which shows every game's log, names, moves, rejected moves, push results and all counters. There are no per-user roles.
- **Outside services:** Cloudflare hosts the site and storage, Google checks sign-in, and the push services carry turn alerts.

**Gaps to know about**

- The daily counters are never deleted, and `privacy.html` does not mention them. Add a line there, or add an expiry, before the next privacy review.
- Chat entries in the log are swept after 30 days, so the dashboard's chat count and chat list cover only 30 days.

## 2. Code architecture

```
bukharo/
├── src/
│   ├── rules.js     Game rules. Pure functions, no I/O, never mutates its input.
│   ├── webauthn.js  Pure helpers for passkeys: base64url, a minimal CBOR reader, DER to raw ECDSA signatures.
│   ├── log.js       Pure helpers: per-game metrics and dashboard totals from the log (leaves, chat, optional rules).
│   ├── presence.js  Pure helpers: whether a push endpoint has polled recently (open-app check).
│   ├── chat.js      Pure helpers for table chat: 1 to 200 characters, keeps the newest 50.
│   ├── leave.js     Pure helpers for leaving: free a seat before the match starts; account tombstones for left games.
│   ├── stats.js     Pure helpers for the account page: one game's numbers for a seat, and totals across games.
│   ├── push.js      Pure helper: encrypts the turn payload for a push subscription (RFC 8291).
│   └── server.js    Worker routing, the Game and Index Durable Objects, push sending.
├── public/
│   ├── index.html   Single page: home, join, game, password gate, install help.
│   ├── app.js       Client: API calls, rendering, drag and drop, animations, polling.
│   ├── style.css    Styles, including the 3D table.
│   ├── dashboard.html  Password-protected metrics page (dark felt theme, matches the game).
│   ├── sw.js        Service worker: push and notification click.
│   ├── manifest.webmanifest, icon.png, icon-192.png  Home Screen install (192 and 512 px icons; Chrome's install criteria want 192). Every page (index, privacy, terms, dashboard) links this same icon.
├── test/
│   ├── rules.test.js  Rule tests (node:test).
│   ├── log.test.js    Metrics tests.
│   ├── presence.test.js  Open-app presence tests.
│   ├── chat.test.js   Chat validation and history limit tests.
│   ├── push.test.js   Push encryption round trip, checked against an independent decryption.
│   ├── leave.test.js  Leaving: seat freed before the match, account tombstones.
│   ├── stats.test.js  Account page numbers per seat and across games.
│   ├── modifiers.test.js  Optional rules: jokers, around the house, five pairs.
│   ├── art.test.js    Every card and the joker has its artwork file.
│   └── webauthn.test.js  CBOR, DER signatures, and a simulated passkey sign-in checked end to end.
├── scripts/
│   ├── vapid.js       Prints a new VAPID key pair to stdout. Writes nothing to disk.
│   └── setup-push.js  Stores VAPID keys and VAPID_SUBJECT as Worker secrets. Running it again breaks existing alerts.
├── wrangler.toml    Worker name, entry point, assets, Durable Object bindings and migrations (v1 Game, v2 Index).
├── package.json     `npm test` runs node --test. `npm run dev` and `npm run deploy` run wrangler.
└── CHANGELOG.md     One line per change; moved under the deploy date when deployed.
```

**Modules**

- `src/rules.js` exports `newMatch`, `applyMove`, `viewFor`, `validMeld`, `normRules`, `leaveSeat` and `joinSeat`. The Game object and the tests call these. The client has its own copy of `validMeld` for showing whether a selection is legal; the server copy is the one that counts.
- `src/log.js` exports `logKey`, `summarize` and `overview`. It only reads state and log entries.
- `src/presence.js` exports `ACTIVE_MS` (6 seconds), `markSeen`, `markAway` and `isOpen`. Presence is keyed by push endpoint, so it is per device.
- `src/chat.js` exports `cleanChat`, `appendChat`, `CHAT_MAX_CHARS` (200) and `CHAT_KEEP` (50).
- `src/stats.js` exports `gameStats` (for one seat in one game: finished matches, matches won, hands and points, opponents' names; reads the log and the seat names only) and `accountStats` (adds games up; average points per hand; the five most frequent opponents, counted in games).
- `src/leave.js` exports `freeSeat` (clears a player's name and push subscription before the match starts; refuses once `state` exists), `mergeAccountGames` (merges codes into an account, skipping left ones unless the join is by invite) and `leaveAccountGame`.
- `src/push.js` exports `encryptPayload` and `unb64`. `pushTo` uses them only for turn pushes.
- `src/webauthn.js` exports `b64url`, `unb64`, `cbor` and `derToRaw`. Used by passkey sign-in only.
- `src/server.js` holds the `Game` and `Index` classes and the default `fetch` handler. Operations on a game are: `create`, `join`, `get`, `move`, `subscribe`, `log`, `metrics`, `accountStats` (the account page; one seat's numbers, reached through `/api/me/stats`), and `stats` (dashboard only, reached through the Worker after the password check).

**Public API (all under `/api`)**

| Method and path | Purpose |
| --- | --- |
| `POST /api/auth/google` | Sign in with a Google ID token: `{ credential }`. Returns `{ token, name }`. |
| `POST /api/auth/passkey/register-options` | Start a passkey: returns `{ challenge, rpId, userId }`. Body `{}`. |
| `POST /api/auth/passkey/register` | Finish a passkey: `{ name, challenge, userId, response }`. Returns `{ token, name }`. |
| `POST /api/auth/passkey/login-options` | Start a passkey sign-in: returns `{ challenge, rpId }`. Body `{}`. |
| `POST /api/auth/passkey/login` | Finish a passkey sign-in: `{ id, challenge, response }`. Returns `{ token, name }`. |
| `POST /api/auth/logout` | End the session named in `x-session`. |
| `POST /api/client-error` | Counts one browser error (`browser-error`). Needs the shared password if set. Returns `{ ok: true }`. |
| `GET /api/me` | Needs `x-session`. Returns `{ name, games }`, the account's game codes. |
| `GET /api/me/stats?name=` | Needs `x-session`. Also sends `x-seat-map` (this device's seat tokens, `{ code: token }`); a game without its token here adds nothing. The account's figures, read for the seat named `name` (the device's name; the session name if omitted) in each of its games: `{ name, games, stats: { games, wins, hands, avgPoints, opponents: [{ name, together }] } }`. A game is a finished match of five hands; `avgPoints` is per hand, `null` when there are none. Games where that name has no seat add nothing. |
| `POST /api/me/games` | Needs `x-session`. Adds game codes to the account: `{ codes }` (an array of up to 200 eight-character codes). |
| `POST /api/games` | Create a game. Body: `{ name, players, rules }`, players 2 to 6. `rules` is optional: `{ jokerA, jokerB, wrap, fivePairs }`, all off by default. Returns `{ code }`. |
| `GET /api/games/<code>?name=&endpoint=` | Current view for that player, plus `chat` (the newest 50 messages). `endpoint` is the device's push endpoint, optional; if sent, it records that the device has the app open. |
| `GET /api/games/<code>/info` | Public, before joining: `{ rules, players, open, started }`. No names or hands. The join screen shows the optional rules from it. |
| `POST /api/games/<code>/join` | Join with `{ name }` and the device's seat token (header `x-seat`). A new seat stores the token's hash. Rejoining with the same name needs the same token, or the signed-in account that holds the seat (`sub`, taken from the session by the Worker, never from the client), otherwise 403. The last join starts the match. |
| `POST /api/games/<code>/reseat` | Creator only (seat 0, with its token): `{ name, seat }` makes a new seat code for that player. Returns `{ seat, name, code }`. The player enters the code on their other device as the seat code; the old device loses the seat. |
| `POST /api/games/<code>/leave` | Leave with `{ name }`, at any time. Frees the seat (`freeSeat` in `src/leave.js`). Mid-match the leaver's cards go back into the stock and the others play on (`leaveSeat` in `src/rules.js`). |
| `POST /api/me/games/remove` | Needs `x-session`. Removes a game from the account and marks it left: `{ code }`. |
| `POST /api/games/<code>/move` | Make a move: `{ name, move }`. |
| `POST /api/games/<code>/subscribe` | Store a push subscription: `{ name, subscription }`. |
| `POST /api/games/<code>/away` | Clears the open mark for a device when the app goes to the background: `{ name, endpoint }`. Players only. |
| `POST /api/games/<code>/chat` | Post a table chat message: `{ name, text }`, 1 to 200 characters after trimming. Players only. |
| `GET /api/games/<code>/log?name=` | Game log. Players only. |
| `GET /api/games/<code>/metrics?name=` | Per-game metrics. Players only. |
| `POST /api/games/<code>/index` | Adds a game created before the index existed to the dashboard. Its state is not changed. Needs the shared password. Returns 404 if the game does not exist. |
| `GET /api/push/key` | The VAPID public key, or null when push is not configured. |
| `GET /api/dashboard` | Totals and every indexed game. Needs `APP_PASSWORD` to be set. |

Limits: names are 1 to 20 characters after trimming, and names are matched case-insensitively. Codes are 8 characters of lowercase letters and digits. A game's seats are fixed when it is created.

**Secrets and configuration**

- `GOOGLE_CLIENT_ID`: set in `wrangler.toml` under `[vars]`. It is the public OAuth client ID, not a secret, and it must match `GOOGLE_CLIENT_ID` in `public/app.js`. Google's console must allow the origin `https://bukharo.shiv03.workers.dev`.
- `APP_PASSWORD`: shared password for everything under `/api`, and required for the dashboard.
  To change it, run `npx wrangler secret put APP_PASSWORD` and enter the new value when asked. The value is stored only as a Worker secret, never in the repo. The new value applies from the next request, and everyone must use it in the password field.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_JWK`, `VAPID_SUBJECT`: turn alerts. Without them, pushes are skipped and the app still works.

**Tests and deploy**

- `npm test` runs `test/rules.test.js` (rules, dealing, scoring, illegal moves, 3 to 6 players), `test/log.test.js`, `test/chat.test.js`, `test/presence.test.js`, `test/push.test.js`, `test/leave.test.js`, `test/stats.test.js`, `test/webauthn.test.js`, `test/modifiers.test.js` (optional rules: jokers, around the house, five pairs), and `test/art.test.js` (every card and the joker has its artwork file).
- Deploys are automatic: Cloudflare Builds, connected to this GitHub repo in the Cloudflare dashboard (not configured in the repo), deploys each push to `main`. To deploy by hand, run `npx wrangler deploy`. Local development uses `npx wrangler dev`.

## 3. Game rules

These are the rules as `src/rules.js` enforces them. Where a rule is only enforced by the client, that is noted.

### Setup

- **Players:** 2 to 6, each playing for themselves.
- **Decks:** 2 players use 2 decks (104 cards); 3 or 4 players use 3 decks (156); 5 or 6 players use 4 decks (208). Every card has a unique id.
- **Deal:** each player gets 13 cards. A further 13 cards form the **extra pile** (the "Bukharo"), face down. The rest is the **stock**. One card from the stock is turned face up to start the **discard pile**.
- **Starter:** the first hand's starter is random. The starter rotates one seat each hand. Turns go round in seat order.
- **Match:** 5 hands. Each hand is dealt fresh.

### Turn

On your turn, in order:

1. **Draw** one card from the stock, **or take the whole discard pile**. You can't do both.
2. Optionally **lay down** (put down runs or sets), **add** cards to your own groups on the table, or **declare** (below).
3. **Discard** one card to end the turn.

Before you draw, you may only lay down, and only after someone has declared. Laying down and adding are only allowed on your own turn.

**Taking a one-card pile:** you may put that same card straight back. That is a free pass: the turn simply passes on.

**Keep one card:** on a turn before anyone has declared, you can't discard your last card; you must declare instead. Laying down and adding must leave at least one card in hand.

### Groups

A group is at least 3 and at most 13 cards. Under the five pairs rule a pair of two identical cards is also allowed (see Optional rules).

- **Set:** cards of the same rank. Suits may repeat.
- **Run:** consecutive ranks of one suit. The ace works low (A-2-3) or high (Q-K-A), but not both ends at once (K-A-2 is not a run), unless the around the house rule is on.
- **Jokers** (optional rules below) are wild: a joker fills any suit and rank it needs to complete a set or run.

### First lay down

A player's first cards on the table must include **at least two pure sequences**. This applies to the first lay down, and to declaring. A pure sequence is a run with no rule-A joker, or **three identical cards** (same rank and same suit, from different decks). Sets do not count otherwise. A run with a rule-B joker is still pure. A player who uses the five pairs rule does not need two runs.

### Declaring (going down)

Declaring is the first time a hand opens up. On your turn, after you have drawn or taken the pile:

- You lay down every card in hand except one, as valid groups (with the two-run rule), and discard the last card.
- You score **+100** straight away.
- Before it goes through, the app shows one confirm that previews the lay down, the discard and the +100 (client only; the rules are unchanged).
- You pick up the extra pile as your new hand (13 cards), and your turn continues. You must lay down from those cards and then end the turn, either by discarding or by **passing**. Passing is allowed only in that declaring turn, because the declaring discard already ended the lay-down.
- **Only one declaration per hand.** After it, every player may lay down and add on their own turns, before or after drawing. The five pairs rule counts as this declaration.

### Finishing

- A player who empties their hand by discarding its last card **finishes**, and scores **+100**. This applies to the declarer (who must lay down all 13 extra cards first) and to any other player after a declaration.
- Finishing ends the hand straight away.
- You can't discard your last card before someone has declared; declare instead.

### Ending a hand

A hand ends in one of two ways:

- **Someone finishes** (above).
- **The stock runs out:** when a turn ends with the stock empty, the hand ends with no finish bonus.

### Scoring a hand

Each player's score for the hand is the sum of these lines:

| Line | Points |
| --- | --- |
| Cards on the table | Value of every card in your groups. Ace, J, Q, K count 10; 2 to 10 count their number. A rule-A joker counts its own face value. A rule-B joker counts 10. |
| Cards in hand | Minus the value of every card left in your hand. |
| Lay down bonus | Each group of 13 cards adds 200 (not 300 on top of its card values). Each group of 7 to 12 cards adds 100. |
| Finishing | +100 for declaring and +100 for finishing, when they apply. |

The player with the highest score wins the hand and gets one hand won. **If two or more players share the top score, nobody wins the hand.**

### Optional rules

Chosen when a game is invited, all off by default. Each can be turned on alone or with the others. The server applies them (`normRules` in `src/rules.js`).

- **Jokers (`jokerA`):** the 2 of spades and 7 of diamonds in every deck are wild. Each keeps its own face and value, shown with a joker mark. A run that contains one is impure, so it does not count toward the two runs.
- **Two unique jokers per deck (`jokerB`):** two extra JOKER cards per deck, wild, counted as 10 points. A run with one is still pure. The deck grows, so the stock is larger.
- **Around the house (`wrap`):** a run may wrap past the ace, for example K-A-2 or Q-K-A-2-3. A run holds at most 13 cards (a whole suit). A wrapped run is pure.
- **Five pairs (`fivePairs`):** on your turn, after you draw, lay down five pairs of identical cards (same rank and suit), with any other valid groups. Discard one card and pick up the Bukharo as your 13-card hand, then lay down from it as after a declaration. It scores +100. It is the hand's declaration (only one per hand), it needs no two runs, and it does not end the hand. Later identical cards can be added to one of these pairs; no other identical pairs can be laid down.

### Match

- The match is 5 hands. Its winner is the player with the most hands won. A tie for the most hands won means nobody wins the match.
- When a hand ends, both players see the scores and the table summary. Any player can then start the next hand (`next`). After the fifth hand, `next` starts a new match with a new random starter. Each finished hand's lines and scores are kept for the match (`past` in the game state, sent to both players). Tapping the status line at the top of the table ("Hand N of 5 · … · Hands won") shows them hand by hand. When the match is over, the end screen lists every hand of the match in place of the last hand's table.

### Leaving a game

- A player can leave a game from the home screen, after an "Are you sure" confirm that warns they will need a new invite to rejoin.
- Before the match starts, leaving frees the seat. A new invite can then fill it with a new name. The same holds mid-match, with the rules above.
- Mid-match, the leaver's cards go back into the stock, the others play on, and turns skip the empty seat. A new player who joins mid-match sits out until the next hand. If only one player is left, the match ends and that player wins it.
- A signed-in player's leave is kept on the account: a sign-in sync from another device does not add the game back. A new invite clears that.

### What each player sees

- You see your own hand, the discard pile, all groups on the table, the number of cards each player holds, the stock count, and whether the extra pile is still there.
- You don't see other players' hands, the stock or the extra pile.
- Each player's own card order is set by drag and drop, and staged groups are made with Group. Both are saved on the server per seat (`POST /api/games/:code/prefs`, stored as `game.prefs[seat]`, `src/prefs.js`), so they follow the player to other devices. Only that seat's own payload carries them, never an opponent's. The client polls and takes a newer copy from the server. Hands are never sorted automatically.
- Cards you draw during a hand get a white ring (`.card.fresh` in `public/style.css`, set by `renderGame` in `public/app.js`) so you can spot them. The ring stays until your next action (a draw, a discard, a lay down, and so on) or a new hand is dealt; a new deal clears it. It is client only and changes no rules.
- Declaring and finishing cards are shown face down (`downCard`) until the turn or the hand moves on.

### Refused moves

Any rule above that is broken is refused with a message, and the refusal is logged. The state does not change. On the table, the message shows in the line just above the action buttons (`#action-msg`), not at the bottom of the page. Under it, a hint (`#hint`, set by `renderGame`) says why Group, Declare, Lay down or Discard is off, or what the next step is. Five pairs has its own button label ("Five pairs") and hint line.

## Keeping this file current

- Any change to a rule in `src/rules.js` changes section 3. Any new file, module, endpoint, storage key or secret changes section 1 or 2.
- Add a line to `CHANGELOG.md` under "Not deployed yet" for every change, as the changelog asks.
