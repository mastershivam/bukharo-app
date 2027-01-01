// Bukharo rules: pure functions over plain-JSON state. No I/O, no mutation of inputs.

const SUITS = ['S', 'H', 'D', 'C'];
const HANDS_PER_MATCH = 5;

// Optional game rules, chosen when a game is created. All off by default.
//   jokerA  the 2 of spades and 7 of diamonds in every deck are wild jokers
//   jokerB  two extra joker cards per deck
//   wrap    "around the house": runs may wrap past the ace (K-A-2), up to 13 cards
//   fivePairs  five pairs of identical cards can be laid down to pick up the Bukharo
const normRules = (r = {}) => ({
  jokerA: Boolean(r.jokerA),
  jokerB: Boolean(r.jokerB),
  wrap: Boolean(r.wrap),
  fivePairs: Boolean(r.fivePairs),
});

const wild = (c) => c.joker !== undefined;
const cardValue = (c) => (c.joker === 'B' ? 10 : c.r === 1 || c.r > 10 ? 10 : c.r);
// The one seat with the highest value, or null when the top is shared.
const winnerOf = (v) => {
  const top = Math.max(...v);
  return v.indexOf(top) === v.lastIndexOf(top) ? v.indexOf(top) : null;
};
const sumBy = (list, f) => list.reduce((n, x) => n + f(x), 0);

// seated: a player holds the seat. sitting: seated, but joined mid-match and dealt in from the next hand.
const seatedOf = (s) => s.seated ?? s.hands.map(() => true);
const sittingOf = (s) => s.sitting ?? s.hands.map(() => false);
const playsOf = (s) => s.hands.map((_, p) => p).filter((p) => seatedOf(s)[p] && !sittingOf(s)[p]);
const seatsOf = (s) => seatedOf(s).flatMap((v, p) => (v ? [p] : []));
// The next seat after `from` that plays this hand.
function nextPlaying(s, from) {
  const play = playsOf(s);
  const n = s.hands.length;
  for (let i = 1; i <= n; i++) if (play.includes((from + i) % n)) return (from + i) % n;
  return from;
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 2 to 6 players, each for themselves. Two decks for two players, three for three or four, four for five or six; ids are unique.
function dealHand(starter, players, rng, rules, seats = [...Array(players).keys()]) {
  const deck = [];
  for (let d = 0; d < (players === 2 ? 2 : players <= 4 ? 3 : 4); d++) {
    SUITS.forEach((s, si) => {
      for (let r = 1; r <= 13; r++) {
        const card = { id: d * 52 + si * 13 + r - 1, r, s };
        if (rules.jokerA && ((r === 2 && s === 'S') || (r === 7 && s === 'D'))) card.joker = 'A';
        deck.push(card);
      }
    });
    if (rules.jokerB) for (let k = 0; k < 2; k++) deck.push({ id: 1000 + d * 2 + k, r: 0, s: 'J', joker: 'B' });
  }
  shuffle(deck, rng);
  const n = seats.length;
  const stock = deck.slice(n * 13 + 13);
  return {
    hands: Array.from({ length: players }, (_, p) => {
      const i = seats.indexOf(p);
      return i < 0 ? [] : deck.slice(i * 13, i * 13 + 13);
    }),
    extra: deck.slice(n * 13, n * 13 + 13),
    stock,
    discard: [stock.pop()], // one card face up, so the starter can draw or take it
    melds: Array.from({ length: players }, () => []),
    nextMeldId: 1,
    starter,
    turn: starter,
    drawn: false,
    declarer: null,
    justDeclared: false, // true for the rest of the declaring turn
    downCard: null, // the declaring or finishing discard, shown face down until flipped
    finish: Array(players).fill(0),
  };
}

export function newMatch(rng = Math.random, players = 2, rules = {}, seats = [...Array(players).keys()]) {
  const starter = seats[Math.floor(rng() * seats.length)];
  const opts = normRules(rules);
  return {
    ...dealHand(starter, players, rng, opts, seats),
    rules: opts,
    seated: Array.from({ length: players }, (_, p) => seats.includes(p)),
    sitting: Array(players).fill(false),
    handNo: 1,
    handsWon: Array(players).fill(0),
    phase: 'play',
    summary: null,
    past: [],
  };
}

// A run of the same suit with distinct ranks. Ace low (A-2-3) or high (Q-K-A); with the wrap rule, any arc of the 13 ranks.
function validRun(cards, rules) {
  const nat = cards.filter((c) => !wild(c));
  if (!nat.every((c) => c.s === nat[0].s)) return false;
  if (new Set(nat.map((c) => c.r)).size !== nat.length) return false;
  const n = cards.length;
  const fits = (vals, lo, hi) => {
    for (let st = lo; st + n - 1 <= hi; st++) if (vals.every((v) => v >= st && v <= st + n - 1)) return true;
    return false;
  };
  if (fits(nat.map((c) => c.r), 1, 13)) return true; // ace low
  if (fits(nat.map((c) => (c.r === 1 ? 14 : c.r)), 2, 14)) return true; // ace high
  if (!rules.wrap) return false;
  return [...Array(13).keys()].some((st) => nat.every((c) => (c.r - 1 - st + 13) % 13 < n));
}

// A set: naturals of one rank (suits may repeat); jokers fill in.
const validSet = (cards) => {
  const nat = cards.filter((c) => !wild(c));
  return nat.every((c) => c.r === nat[0].r);
};

export function validMeld(cards, rules = {}) {
  if (!Array.isArray(cards) || cards.length < 3 || cards.length > 13) return false;
  return validSet(cards) || validRun(cards, normRules(rules));
}

// Two identical cards (same rank and suit, so from different decks). Only used by the five pairs rule.
const isIdenticalPair = (g) => g.length === 2 && g[0].r === g[1].r && g[0].s === g[1].s;

// A player's first cards on the table must include two pure sequences: runs with no rule-A joker,
// or three identical cards (same rank and suit, from different decks).
function isPureSequence(g, rules) {
  if (g.every((c) => !wild(c) && c.r === g[0].r && c.s === g[0].s)) return true;
  if (g.some((c) => c.joker === 'A')) return false;
  const nat = g.filter((c) => !wild(c));
  const setShape = nat.length >= 2 && nat.every((c) => c.r === nat[0].r);
  return !setShape && validRun(g, rules);
}

function requireTwoRuns(groups, rules) {
  if (groups.filter((g) => isPureSequence(g, rules)).length < 2)
    throw new Error('Your first melds need at least two runs');
}

function checkIds(ids) {
  if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length)
    throw new Error('Bad card selection');
  return ids;
}

function takeFromHand(s, seat, ids) {
  const cards = ids.map((id) => s.hands[seat].find((c) => c.id === id));
  if (cards.some((c) => !c)) throw new Error('That card is not in your hand');
  s.hands[seat] = s.hands[seat].filter((c) => !ids.includes(c.id));
  return cards;
}

function requireOpen(s) {
  if (s.declarer === null) throw new Error('Laying down opens after someone declares');
}

function endHand(s) {
  const inPlay = (v) => v.map((x, p) => (playsOf(s).includes(p) ? x : -Infinity)); // empty and sitting seats cannot win
  const lines = s.hands.map((_, p) => [
    { label: 'Cards on table', points: sumBy(s.melds[p], (m) => sumBy(m.cards, cardValue)) },
    { label: 'Cards in hand', points: 0 - sumBy(s.hands[p], cardValue) },
    {
      label: 'Lay down bonus',
      points: sumBy(s.melds[p], (m) => (m.cards.length === 13 ? 200 : m.cards.length >= 7 ? 100 : 0)),
    },
    { label: 'Finishing', points: s.finish[p] },
  ]);
  const scores = lines.map((l) => sumBy(l, (x) => x.points));
  const winner = winnerOf(inPlay(scores));
  if (winner !== null) s.handsWon[winner] += 1;
  s.phase = s.handNo >= HANDS_PER_MATCH ? 'matchOver' : 'handOver';
  s.summary = { scores, lines, winner: s.phase === 'matchOver' ? winnerOf(inPlay(s.handsWon)) : winner };
  s.past = [...(s.past ?? []), { handNo: s.handNo, scores, lines }]; // every finished hand of this match
}

function passTurn(s) {
  s.drawn = false;
  s.justDeclared = false;
  s.downCard = null;
  s.turn = nextPlaying(s, s.turn);
  if (!s.stock.length) endHand(s);
}

function nextHand(s, rng) {
  const players = s.hands.length;
  if (s.phase !== 'matchOver' && s.phase !== 'handOver') throw new Error('Nothing to continue yet');
  if (seatsOf(s).length < 2) throw new Error('Two players are needed to go on');
  if (s.phase === 'matchOver') return newMatch(rng, players, s.rules, seatsOf(s));
  const base = { ...s, seated: seatedOf(s), sitting: sittingOf(s).map(() => false) }; // sitting players are dealt in now
  return {
    ...base,
    ...dealHand(nextPlaying(base, s.starter), players, rng, s.rules, seatsOf(base)),
    handNo: s.handNo + 1,
    phase: 'play',
    summary: null,
  };
}

// A player leaves at any time. Their cards, in hand and on the table, go back into the stock and the others play on.
// With fewer than two players left, the match ends and the last player left wins it.
export function leaveSeat(state, seat, rng = Math.random) {
  const s = structuredClone(state);
  const seated = seatedOf(s);
  if (!Number.isInteger(seat) || !seated[seat]) throw new Error('No player in that seat');
  const back = [...s.hands[seat], ...s.melds[seat].flatMap((m) => m.cards)];
  s.hands[seat] = [];
  s.melds[seat] = [];
  s.stock = shuffle([...s.stock, ...back], rng);
  s.seated = seated.map((v, p) => v && p !== seat);
  s.sitting = sittingOf(s).map((v, p) => v && p !== seat);
  if (s.phase === 'play' && s.turn === seat) passTurn(s);
  if (seatsOf(s).length < 2 && s.phase !== 'matchOver') {
    if (s.phase === 'play') endHand(s);
    const last = seatsOf(s);
    s.phase = 'matchOver';
    s.summary = { ...s.summary, winner: last.length ? last[0] : null };
  }
  return s;
}

// A new player takes an empty seat mid-match. They sit out until the next hand is dealt.
export function joinSeat(state, seat) {
  const s = structuredClone(state);
  const seated = seatedOf(s);
  if (!Number.isInteger(seat) || seat < 0 || seat >= seated.length || seated[seat]) throw new Error('That seat is taken');
  s.seated = seated.map((v, p) => v || p === seat);
  s.sitting = sittingOf(s).map((v, p) => v || p === seat);
  return s;
}

// Lay-down moves. 'layDown' is the name now; 'meld' is still accepted for devices running an older copy of the app.
function layDown(s, seat, move) {
  requireOpen(s);
  // One group, or several at once (how a player's first melds go down).
  const groups = Array.isArray(move.melds) ? move.melds : [move.cards];
  if (!groups.length) throw new Error('Bad card selection');
  groups.forEach((g) => checkIds(g));
  const ids = checkIds(groups.flat());
  if (ids.length >= s.hands[seat].length) throw new Error('Keep at least one card in hand');
  const groupCards = groups.map((g) => takeFromHand(s, seat, g));
  if (!groupCards.every((g) => validMeld(g, s.rules))) throw new Error('Not a valid meld');
  if (!s.melds[seat].length) requireTwoRuns(groupCards, s.rules);
  groupCards.forEach((cards) => s.melds[seat].push({ id: s.nextMeldId++, cards }));
}

export function applyMove(state, seat, move, rng = Math.random) {
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.hands.length) throw new Error('Unknown player');
  if (!move || typeof move !== 'object') throw new Error('Bad move');
  const s = structuredClone(state);
  if (move.type === 'next') return nextHand(s, rng);
  if (s.phase !== 'play') throw new Error('This hand is over');
  if (s.turn !== seat) throw new Error('Not your turn');

  switch (move.type) {
    case 'draw':
      if (s.drawn) throw new Error('You already drew this turn');
      if (!s.stock.length) throw new Error('Draw pile is empty');
      s.hands[seat].push(s.stock.pop());
      s.drawn = true;
      break;
    case 'takePile':
      if (s.drawn) throw new Error('You already drew this turn');
      if (!s.discard.length) throw new Error('Discard pile is empty');
      s.hands[seat].push(...s.discard);
      s.discard = [];
      s.drawn = true;
      break;
    case 'declare': {
      if (s.declarer !== null) throw new Error('Someone already declared');
      if (!s.drawn) throw new Error('Draw or take the pile first');
      const groups = move.melds;
      if (!Array.isArray(groups) || !groups.length) throw new Error('Bad declaration');
      groups.forEach((g) => checkIds(g));
      const all = groups.flat();
      checkIds([...all, move.discard]);
      if (all.length !== s.hands[seat].length - 1) throw new Error('Meld all cards but one to declare');
      const discarded = takeFromHand(s, seat, [move.discard])[0];
      const groupCards = groups.map((g) => takeFromHand(s, seat, g));
      if (!groupCards.every((g) => validMeld(g, s.rules))) throw new Error('Every group must be a valid meld');
      requireTwoRuns(groupCards, s.rules);
      groupCards.forEach((cards) => s.melds[seat].push({ id: s.nextMeldId++, cards }));
      s.discard.push(discarded);
      s.downCard = discarded.id;
      s.finish[seat] += 100;
      s.hands[seat] = s.extra;
      s.extra = null;
      s.declarer = seat;
      s.justDeclared = true;
      break;
    }
    case 'fivePairs': {
      // Optional rule: five pairs of identical cards go down in one turn, with one discard, and pick up the Bukharo.
      // It counts as the hand's declaration, scores +100, and needs no two-run rule.
      if (!s.rules.fivePairs) throw new Error('The five pairs rule is off in this game');
      if (s.declarer !== null) throw new Error('Someone already declared');
      if (!s.drawn) throw new Error('Draw or take the pile first');
      const groups = move.melds;
      if (!Array.isArray(groups) || !groups.length) throw new Error('Bad declaration');
      groups.forEach((g) => checkIds(g));
      const all = groups.flat();
      checkIds([...all, move.discard]);
      if (all.length !== s.hands[seat].length - 1) throw new Error('Lay down all cards but one');
      const discarded = takeFromHand(s, seat, [move.discard])[0];
      const groupCards = groups.map((g) => takeFromHand(s, seat, g));
      const pairs = groupCards.filter((g) => g.length === 2);
      const rest = groupCards.filter((g) => g.length !== 2);
      if (pairs.length !== 5) throw new Error('Five pairs are needed');
      if (!pairs.every(isIdenticalPair)) throw new Error('Each pair must be two identical cards');
      if (!rest.every((g) => validMeld(g, s.rules))) throw new Error('Every other group must be a valid meld');
      s.melds[seat].push(...pairs.map((cards) => ({ id: s.nextMeldId++, cards, kind: 'pairs' })));
      s.melds[seat].push(...rest.map((cards) => ({ id: s.nextMeldId++, cards })));
      s.discard.push(discarded);
      s.downCard = discarded.id;
      s.finish[seat] += 100;
      s.hands[seat] = s.extra;
      s.extra = null;
      s.declarer = seat;
      s.justDeclared = true;
      break;
    }
    case 'layDown':
    case 'meld': // older app versions
      layDown(s, seat, move);
      break;
    case 'add': {
      requireOpen(s);
      const meld = s.melds[seat].find((m) => m.id === move.meldId);
      if (!meld) throw new Error('No such meld of yours');
      const ids = checkIds(move.cards);
      if (ids.length >= s.hands[seat].length) throw new Error('Keep at least one card in hand');
      const cards = takeFromHand(s, seat, ids);
      if (meld.kind === 'pairs') {
        // A pair from the five pairs rule only takes more identical cards.
        const c0 = meld.cards[0];
        if (!cards.every((c) => c.r === c0.r && c.s === c0.s)) throw new Error('Only identical cards can join that pair');
      } else if (!validMeld([...meld.cards, ...cards], s.rules)) throw new Error('Those cards do not fit that meld');
      meld.cards.push(...cards);
      break;
    }
    case 'discard': {
      if (!s.drawn) throw new Error('Draw or take the pile first');
      if (!Number.isInteger(move.card)) throw new Error('Bad card selection');
      if (s.declarer === null && s.hands[seat].length === 1) throw new Error('With one card left, declare instead of discarding');
      s.discard.push(takeFromHand(s, seat, [move.card])[0]);
      if (s.declarer !== null && !s.hands[seat].length) {
        s.finish[seat] += 100;
        s.downCard = move.card;
        endHand(s);
      } else passTurn(s);
      break;
    }
    case 'pass':
      // The declarer already discarded to declare, so ending that turn needs no second discard.
      if (!s.justDeclared) throw new Error('Discard a card to end your turn');
      passTurn(s);
      break;
    default:
      throw new Error('Unknown move');
  }
  return s;
}

export function viewFor(s, seat) {
  return {
    you: seat,
    rules: s.rules ?? normRules(),
    hand: s.hands[seat],
    counts: s.hands.map((h) => h.length),
    stockCount: s.stock.length,
    extraLeft: Array.isArray(s.extra) && s.extra.length > 0,
    discard: s.discard,
    downCard: s.downCard ?? null,
    melds: s.melds,
    turn: s.turn,
    drawn: s.drawn,
    declarer: s.declarer,
    canPass: s.turn === seat && Boolean(s.justDeclared),
    handNo: s.handNo,
    handsWon: s.handsWon,
    phase: s.phase,
    summary: s.summary,
    past: s.past ?? [],
  };
}

export { normRules };
