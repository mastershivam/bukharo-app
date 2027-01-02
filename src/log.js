// Pure helpers for the per-game log. No I/O: the Game object passes in its state and log entries.

const HAND_END = new Set(['handOver', 'matchOver']);
const TURN_TYPES = new Set(['draw', 'takePile', 'layDown', 'meld', 'add', 'discard', 'declare', 'fivePairs', 'pass', 'next']);

// Zero-padded so storage.list() returns entries in the order they happened.
export const logKey = (seq) => `log:${String(seq).padStart(8, '0')}`;

const bump = (o, k) => {
  o[k] = (o[k] ?? 0) + 1;
};

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Metrics for one game, from its state and its log entries (oldest first).
export function summarize(game, entries) {
  const { names, state } = game;
  const created = entries.find((e) => e.type === 'create');
  const last = entries[entries.length - 1];
  const players = names.map((name, seat) => ({
    seat,
    name,
    joinedAt: null,
    pushSubscribed: Boolean(game.subs?.[seat]),
    moves: 0,
    rejected: 0,
    declares: 0,
    byType: {},
    waitsMs: [], // time this seat waited since the previous turn action
  }));
  if (created) players[0].joinedAt = created.at;

  const hands = new Map();
  const ensureHand = (h, at) => {
    if (h == null) return null;
    if (!hands.has(h)) {
      hands.set(h, { hand: h, startedAt: at, endedAt: null, durationMs: null, moves: 0, declaredBy: null, scores: null, winner: null });
    }
    return hands.get(h);
  };

  const moveLog = []; // every accepted turn action, oldest first
  const rejects = []; // every refused action
  const pushes = []; // every push attempt
  let moves = 0;
  let rejected = 0;
  let pushesSent = 0;
  let pushesFailed = 0;
  let leaves = 0;
  let chats = 0;
  const leaveLog = []; // every leave, oldest first
  const chatLog = []; // every chat message still in the log, oldest first
  let lastTurnAt = created?.at ?? null;

  for (const e of entries) {
    if (e.type === 'push') {
      if (e.ok) pushesSent++;
      else pushesFailed++;
      pushes.push({ at: e.at, seat: e.seat, name: e.name, ok: e.ok, status: e.status ?? null, error: e.error ?? null });
      continue;
    }
    const p = players[e.seat];
    if (e.type === 'join') {
      if (p) p.joinedAt = e.at;
      ensureHand(e.handNoAfter, e.at);
      continue;
    }
    if (!p || e.type === 'create' || e.type === 'subscribe') continue;
    if (!e.ok) {
      rejected++;
      p.rejected++;
      rejects.push({ at: e.at, seat: e.seat, name: e.name, type: e.type, error: e.error ?? null, handNo: e.handNo });
      continue;
    }
    if (e.type === 'leave') {
      leaves++;
      leaveLog.push({ at: e.at, seat: e.seat, name: e.name, handNo: e.handNo ?? null });
    }
    if (e.type === 'chat') {
      chats++;
      chatLog.push({ at: e.at, seat: e.seat, name: e.name, text: e.text ?? '' });
    }
    if (!TURN_TYPES.has(e.type)) continue;

    moves++;
    p.moves++;
    bump(p.byType, e.type);
    const wait = lastTurnAt != null ? e.at - lastTurnAt : null;
    if (wait != null) p.waitsMs.push(wait);
    moveLog.push({ at: e.at, seat: e.seat, name: e.name, type: e.type, handNo: e.handNo, waitMs: wait });
    lastTurnAt = e.at;

    const cur = ensureHand(e.handNo, e.at);
    if (cur && e.type !== 'next') cur.moves++;
    if (e.type === 'declare') {
      p.declares++;
      if (cur && cur.declaredBy == null) cur.declaredBy = e.seat;
    }
    ensureHand(e.handNoAfter, e.at); // 'next' starts the following hand
    if (cur && HAND_END.has(e.phaseAfter)) {
      cur.endedAt = e.at;
      cur.durationMs = e.at - cur.startedAt;
      cur.scores = e.scores ?? null;
      cur.winner = e.winner ?? null;
    }
  }

  return {
    code: game.code,
    names,
    status: state ? state.phase : 'waiting',
    handNo: state?.handNo ?? null,
    handsWon: state?.handsWon ?? null,
    createdAt: created?.at ?? null,
    lastActivityAt: last?.at ?? null,
    spanMs: created && last ? last.at - created.at : null,
    rules: created?.rules ?? null, // null for games created before rules were logged
    moves,
    rejected,
    pushesSent,
    pushesFailed,
    leaves,
    chats,
    leaveLog,
    chatLog,
    hands:[...hands.values()].sort((a, b) => a.hand - b.hand),
    moveLog,
    rejects,
    pushes,
    players: players.map(({ waitsMs, ...p }) => ({
      ...p,
      waitMs: {
        count: waitsMs.length,
        medianMs: median(waitsMs),
        maxMs: waitsMs.length ? Math.max(...waitsMs) : null,
      },
    })),
  };
}

// Totals across games for the dashboard. Takes the summaries from summarize().
export function overview(games) {
  const t = {
    games: games.length,
    waiting: 0,
    inPlay: 0,
    betweenHands: 0,
    matchOver: 0,
    handsCompleted: 0,
    moves: 0,
    rejected: 0,
    pushesSent: 0,
    pushesFailed: 0,
    leaves: 0,
    chats: 0,
    rulesUse: { jokerA: 0, jokerB: 0, wrap: 0, fivePairs: 0 }, // games that chose each optional rule
  };
  for (const g of games) {
    t.leaves += g.leaves;
    t.chats += g.chats;
    for (const k of Object.keys(t.rulesUse)) if (g.rules?.[k]) t.rulesUse[k]++;
    if (g.status === 'waiting') t.waiting++;
    else if (g.status === 'play') t.inPlay++;
    else if (g.status === 'handOver') t.betweenHands++;
    else if (g.status === 'matchOver') t.matchOver++;
    t.handsCompleted += g.hands.filter((h) => h.endedAt != null).length;
    t.moves += g.moves;
    t.rejected += g.rejected;
    t.pushesSent += g.pushesSent;
    t.pushesFailed += g.pushesFailed;
  }
  t.rejectedRate = t.moves + t.rejected ? t.rejected / (t.moves + t.rejected) : null;
  t.pushFailRate = t.pushesSent + t.pushesFailed ? t.pushesFailed / (t.pushesSent + t.pushesFailed) : null;
  return t;
}
