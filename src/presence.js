// A device counts as having the app open when it polled its game within ACTIVE_MS.
// The app polls every 4 s while visible, so 6 s allows for one late poll. A 1 s window
// would call an open app closed most of the time and send it pushes. Going to the
// background clears the mark at once (markAway), so the window is not what stops pushes then.
export const ACTIVE_MS = 6_000;

// Keys are push endpoints, so the check is per device, not per player.
export function markSeen(seenAt, endpoint, now) {
  if (typeof endpoint === 'string' && endpoint.length > 0 && endpoint.length <= 2048) seenAt.set(endpoint, now);
}

export function markAway(seenAt, endpoint) {
  if (typeof endpoint === 'string') seenAt.delete(endpoint);
}

export function isOpen(seenAt, endpoint, now) {
  if (typeof endpoint !== 'string' || !endpoint) return false;
  const last = seenAt.get(endpoint);
  return last !== undefined && now - last < ACTIVE_MS;
}
