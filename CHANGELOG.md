# Changelog

Add a line under "Not deployed yet" with every change. After a deploy, move those lines under that day's date.

## Not deployed yet

- Seats are tied to a device secret. Each device gets a random token per game (sent as the `x-seat` header); the server stores only its hash. Typing a player's name no longer takes their seat. Games made before this have no tokens yet: the first device to present a token for a seat claims it. The game creator can give a player a seat code for another device (Seat code button on the table screen, and a seat code field on the join screen). A signed-in player's seat belongs to their account: on any device where they are signed in, the seat is theirs with no code (the account is bound to the seat the first time their own device makes a call with its token while signed in). Dashboard counts "Seat codes given". Account stats (`/api/me/stats`) now count only games whose seat token is on this device (sent as `x-seat-map`), so stats from games played on other devices without their token are not counted.

- Join screen shows the game's optional rules before you accept (`GET /api/games/<code>/info`, public: rules and seat counts, no names or hands). The dashboard counts them as "Join screens showing rules", and the tile opens its daily table.
- Dependency audit: `npm audit` reported 3 high-severity warnings (the `ws` WebSocket package, pulled in by `miniflare` and `wrangler`, which run only on a developer's machine for `npm run dev`, not in the deployed Worker). Fixed by upgrading `wrangler` to 4.177.0 and pinning `ws` to 8.23.4 with an npm `overrides` entry. `npm audit` reports 0 vulnerabilities and all tests pass. No `--force` used.

## Deployed 2027-01-02

- Dashboard charts: clicking a bar opens the records behind it (games started or moves that day, or the games in that status).
- Dashboard: every KPI tile is clickable and opens a detail view like the existing ones. Leaves and chat messages list each event (game, time, player; chat shows the message). Optional-rule tiles list the games that chose the rule. Daily-count tiles show a per-day table; the server's `/api/dashboard` now returns `daily` alongside `events`.
- Hand order and staged groups sync across a player's devices: they are saved on the server per seat (only that player sees them) and show on other devices within about 4 seconds. The dashboard counts their saves as "Hand order saves".
- Logging and dashboard: the create entry records the optional rules chosen; leaves and chat messages are counted per game and in the dashboard totals; the dashboard shows tiles for optional rules, leaves and chat, and for daily counts of Google and passkey sign-ins, failed sign-ins, passkeys created, sign-outs, account name and game-list changes and browser errors. Counts start from this deploy. Chat counts cover messages still in the log (30 days). Games created before this deploy have no rules recorded. Privacy policy updated.
- Dashboard (`/dashboard.html`) has the game's dark felt theme by default, with no toggle.
- Dashboard charts: games started per day and moves per day for the last 14 days, and games by status. Inline SVG from the data already loaded, readable on a phone.
- Home Screen install help has Android (Chrome) steps next to the iPhone ones; the Privacy and Terms links sit in a footer on the home screen; the manifest lists the 192 px icon.
- Number cards (2 to 10) have classic printed pip layouts on an off-white face, with the rank and suit in two corners. Pips on the 8, 9 and 10 no longer crowd each other or the corner "10".
- Card art: each ace has an engraved ornamental suit with corner scrollwork; jacks, queens, kings and the rule-B joker have original illustrated artwork (SVG files in `public/art/`, no third-party characters) with the rank and suit in the top-left corner; the joker is a jester marked JOKER. The rule-A jokers (2 of spades, 7 of diamonds) are unchanged.
- Live-site review fixes: secondary text and the unread badge are darker for contrast (hint text about 5.6:1, badge about 6.6:1); the draw stack dims when it is not your turn; the drop target and joker edge use the one gold, and the fresh-card ring is white so gold marks only selection, the active player, the turn and primary buttons. The home screen already opens Start a game for a first-time visitor, so no change there.
- Design review: the table's refusal messages sit above the action buttons, a hint line says why Group, Declare, Lay down or Discard is off, five pairs has its own Declare label, Declare asks one confirm with a preview, staged groups sit above the hand, the fresh-card ring clears on your next action, the set/run error names the rule, and the stylesheet takes the elevated surfaces (one panel colour, hairlines, tabular figures, drawn accordion chevrons, focus rings, reduced-motion) while keeping the home header, leave button, account page and Google button.
- A name typed on the home screen while signed in is saved to the account (`POST /api/me/name`), and a device with no name takes the account's saved name on sign-in. Typed names save as you type.
- The "Your account" button moved to the top right of the home screen, next to the title, when signed in.
- Seat name: one name for all games. Sign-in sends a name already typed on the device to the account, so the account's name is the one that matches seats.
- Sign-in review: one passkey button, "Sign in or create a passkey" (tries sign-in first; creates only when none is found, which needs the typed name); a cancelled passkey prompt shows "Cancelled"; "Google sign-in unavailable right now." appears if Google's script fails or does not draw within 8 seconds; the account page asks for a name when none is typed and says "Your games stay on this device." under Sign out; a "Not signed in" sync clears the account name as well as the session.
- Leave button on a game row clears the row even when the server says the player has no seat there ("Not a player") or the game is gone, so leftover rows can be removed.
- Streamlined home screen for new and returning players: the "My turn" and "Waiting on others" lists come first, then "Start a game" (open by itself when you have no games), "Join a game", "How to play", and the optional sign-in panel last. The turn-alerts card now appears only once you have a game.
- Account page (`#/account`, opened from "Your account" on the home screen when signed in): games played and won, average points per hand, hands played, and the five opponents you play with most, from the game logs (`/api/me/stats`, `src/stats.js`). Sign out moved here from the home screen, and "Clear cache" signs out, forgets the name and the device's game list (app password kept), clears the browser's cache storage and reloads; device-only games may be lost. Privacy policy updated to mention the stats.
- Leave a game from the home screen: each game row has a small "x" button (Leave game), and a confirm warns that you will need to be reinvited to rejoin. Before the match starts the seat is freed, so a new invite can fill it. A signed-in account drops the game, and a sign-in on another device does not bring it back; a new invite clears that. Leaving mid-match: the leaver's cards go back into the deck and the others play on; a new joiner sits out until the next hand.
- "Start a game" and "Join a game" are accordions on the home screen, closed by default.
- Google button: `#g-signin` has `color-scheme: light`, which removes the white square behind the Google iframe on the dark page (checked on the live page).
- UX review fixes: the optional-rule checkboxes are normal-size boxes with their text on the same row; "Start a game" stacks (players, rules, full-width Invite); the Google sign-in script loads after its callback exists (fixes "callback is not a function"), and its button is drawn by script at the card's width, in a pill shape, with reserved height so it no longer sits on top of the text; the turn alerts and sign-in cards moved below the game lists; "Their turn" is "Waiting on others", each row says "Waiting for <name>" and the code is labelled "Game code".
- The rule against throwing back a card you just picked up from a one-card pile is removed. Putting it straight back is a free pass.
- "Meld" is now "Lay down" (button, "On the table" area, how-to-play). The server still accepts the old `meld` move for devices on an older copy of the app.
- Optional rules, chosen when a game is invited (all off by default): jokers (the 2 of spades and 7 of diamonds are wild), two jokers per deck, around the house (runs may wrap past the ace, up to 13 cards), and five pairs (lay down five identical pairs to pick up the Bukharo, +100, no two-run rule).
- Jokers show a joker mark on their card face.
- Table chat messages are deleted 30 days after they are sent, including their copies in the game log. A daily alarm does the deletion. Other log entries are kept.
- Optional sign-in: Google (Google's button, ID token checked on the server) and passkeys. A signed-in player's games show on any browser where they sign in. Sign-in is not required; names still claim seats as before. A two-jokers-per-deck joker shows as JOKER and counts 10 points.
- Dashboard charts: each bar shows its value above it, and clicking a chart enlarges it in the detail panel.
- Cards drawn this hand are ringed in gold until they are played or a new hand is dealt (client only).
- Account page: the sync note says games sync to every device when signed in, and that they stay on this device when signed out.
- Sign-in sends this browser's game codes to the account first, so games made before signing in reach it. Creating or joining a game shows an error if saving it to the account fails.
- Privacy and terms: contact email, date and GDPR rights added; the terms are governed by the law of England and Wales.
- Privacy, terms and dashboard pages link the app icon like the home page.
- Optional rule labels reworded in plain English (labels only; the rules are unchanged).
- Privacy policy: the daily counters have no end date and are not tied to a person.
- README: data architecture section (storage, retention, logging, how the dashboard is built, who can see what), with a Mermaid diagram.

## Deployed 2026-12-28

- The home screen has a collapsed "How to play" accordion above "Start a game", with the game rules as the code enforces them.
- A game created before the dashboard index existed can be added to the dashboard with `POST /api/games/<code>/index` (shared password needed). Its state is not changed.
- When a match is over, its end screen lists every hand of the match with each line and the score per player, instead of only the last hand.
- Tapping the status line at the top of the table (Hand N of 5, Hands won) opens the breakdown of every finished hand in the match: each line and the score per player.
- While a chat message is unread, the table screen's header (with the flashing Chat bubble) stays pinned to the top when you scroll.
- Opening a game clears all of the app's notifications from the notification center.

## Deployed 2026-12-26

- The Home Screen app icon shows a badge with the number of games waiting on you. Turn pushes carry an encrypted `{"turn":true}`, so the badge also appears when the app is closed (it shows 1 until the app next looks at the games). Devices subscribed before this change get the badge after the app next loads.
- Pushes are skipped only for the device that is subscribed and has polled the game in the last 6 seconds, or has gone to the background. Other open copies of the app under the same name no longer stop the push. Each skipped push is logged as a `skip` entry.
- Table chat: players can message each other on the table screen (up to 200 characters, newest 50 kept, every message in the log). A Chat button shows a flashing unread bubble. No push for chat.
- Table chat: a player who opens a game with chat already waiting sees the unread bubble. Before, the first view counted old chat as read.
- Home screen is split into "Start a game" (name, players, Invite; no code needed) and "Join a game" (paste the invite link). Tapping Join with an empty field now says what to do instead of "That does not look like a game code".

## Deployed 2026-12-24

- Three identical cards (same rank and suit) count as one of the two pure sequences needed for a first meld.
- README.md describes the system architecture, code architecture and game rules. Keep it current with every change.
- The shared password is changed as a Worker secret (`APP_PASSWORD`), with no code change. See the README.
- My games is split into "My turn" (games waiting on you) and "Their turn" (everything else, including finished hands, finished matches and invites).
- Every dashboard tile and figure opens the detail behind it: the games, hands, moves, rejected moves, pushes and waits behind each number.
- The home screen says whether notifications are on, off, blocked or not available on this device.
- No push is sent to a player who has the app open (polled or moved within the last 10 seconds). Presence is only tracked from the game screen.
- A dashboard at `/dashboard.html` shows totals and a table of every game, with a per-game view of players, hands and scores. It reads `/api/dashboard`, which needs `APP_PASSWORD` to be set.
- New games are added to an index so the dashboard can list them. Games created before this deploy are not listed.
- Every game keeps a log of its moves, rejected moves, joins, subscriptions and push results. Players read it at `/api/games/<code>/log`.
- Per-game metrics (moves, waits, hands, scores, push results) at `/api/games/<code>/metrics`, for players only.
- If you take a one-card discard pile, you can't throw that same card back on that turn.
- The game line shows whether the Bukharo (the additional 13 cards) has been picked up.
- You can meld before drawing or taking the pile, once someone has declared.
- 5 and 6 player games, using four decks.
- Three identical cards (same rank and suit) count as a pure sequence for the two-run rule.
- After picking up the extra 13, you can end your turn without discarding.
- A player's first melds need at least two runs.
- The declaring or finishing card shows face down, then flips.
- A banner and falling suits when someone declares or finishes.
- Drag a card from your hand onto the discard pile to discard it, or onto one of your melds to add it.
- You can't discard your last card before declaring. Declare instead.
- After someone has declared and you have melded, Declare with your last card to go out.

## Live (deployed before the changelog started, 2026-12-23 to 2026-12-24)

- Two-player Bukharo over 5 hands: invite link, join with code, turn alerts, Home Screen install.
- Drag to reorder your hand (never auto-sorted), card animations, 3D table.
- Password lock (on while `APP_PASSWORD` is set) and iPhone install steps.
- The page scrolls to the scores when a hand ends; table runs read in order; staged groups sit below your hand.
- 3 and 4 player games.
- Each deal turns one card face up.
