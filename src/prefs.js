// A player's own hand order and staged groups, kept per seat so they follow the player to other devices.
// Only that seat's payload carries them. Ids are card ids (integers); anything else is dropped.
export function cleanPrefs(input, at) {
  const ids = (v, max) => (Array.isArray(v) ? [...new Set(v.filter(Number.isInteger))].slice(0, max) : []);
  return {
    at,
    hand: Number.isInteger(input?.hand) ? input.hand : null,
    order: ids(input?.order, 200),
    staged: (Array.isArray(input?.staged) ? input.staged : []).slice(0, 20).map((g) => ids(g, 20)).filter((g) => g.length),
  };
}
