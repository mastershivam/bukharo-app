// Pure helpers for the account page. A player's numbers come from the game log, one game at a time,
// then are added up across the account's games.

const HAND_END = new Set(['handOver', 'matchOver']);

// One game, seen from one seat. entries: the game log, oldest first. names: the seats' names now.
export function gameStats(entries, names, seat) {
  let matches = 0;
  let wins = 0;
  let hands = 0;
  let points = 0;
  for (const e of entries) {
    if (e.ok !== true || !HAND_END.has(e.phaseAfter)) continue;
    const mine = typeof e.scores?.[seat] === 'number' ? e.scores[seat] : null;
    if (mine !== null) {
      hands++;
      points += mine;
    }
    if (e.phaseAfter === 'matchOver') {
      matches++;
      if (e.winner === seat) wins++;
    }
  }
  const opponents = names.filter((n, i) => n && i !== seat);
  return { matches, wins, hands, points, opponents };
}

// Totals across an account's games. Each item is a gameStats() result, or null for a game the player is not in.
export function accountStats(games) {
  const t = { games: 0, wins: 0, hands: 0, points: 0, opponents: new Map() };
  for (const g of games) {
    if (!g) continue;
    t.games += g.matches;
    t.wins += g.wins;
    t.hands += g.hands;
    t.points += g.points;
    for (const name of new Set(g.opponents)) t.opponents.set(name, (t.opponents.get(name) ?? 0) + 1);
  }
  return {
    games: t.games,
    wins: t.wins,
    hands: t.hands,
    avgPoints: t.hands ? Math.round((t.points / t.hands) * 10) / 10 : null,
    opponents: [...t.opponents].map(([name, together]) => ({ name, together })).sort((a, b) => b.together - a.together || a.name.localeCompare(b.name)).slice(0, 5),
  };
}
