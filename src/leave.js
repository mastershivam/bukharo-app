// Pure helpers for leaving a game. The Game and Index objects call these and store the results.

// Clears a player's seat name and push subscription. The match itself is changed by rules.js leaveSeat.
export function freeSeat(game, seat) {
  game.names[seat] = null;
  game.subs[seat] = null;
  if (game.prefs) game.prefs[seat] = null; // the next player in this seat starts with no saved order
}

// An account's game codes (newest first) and its left-game codes (tombstones).
// A code the account left is not added back by a sign-in sync. Only a join by invite (joined: true) clears it.
export function mergeAccountGames(list, left, codes, joined) {
  const blocked = new Set(left);
  const kept = joined ? codes : codes.filter((c) => !blocked.has(c));
  const nextLeft = joined ? left.filter((c) => !codes.includes(c)) : left;
  return { list: [...new Set([...kept, ...list])].slice(0, 200), left: nextLeft };
}

export function leaveAccountGame(list, left, code) {
  return { list: list.filter((c) => c !== code), left: [...new Set([code, ...left])].slice(0, 200) };
}
