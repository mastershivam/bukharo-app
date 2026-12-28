// Bukharo rules: pure functions over plain-JSON state. No I/O, no mutation of inputs.

const SUITS = ['S', 'H', 'D', 'C'];
const HANDS_PER_MATCH = 5;

const cardValue = (c) => (c.r === 1 || c.r > 10 ? 10 : c.r);
// The one seat with the highest value, or null when the top is shared.
const winnerOf = (v) => {
  const top = Math.max(...v);
  return v.indexOf(top) === v.lastIndexOf(top) ? v.indexOf(top) : null;
};
const sumBy = (list, f) => list.reduce((n, x) => n + f(x), 0);

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 2 to 6 players, each for themselves. Two decks for two players, three for three or four, four for five or six; ids are unique.
function dealHand(starter, players, rng) {
  const deck = [];
  for (let d = 0; d < (players === 2 ? 2 : players <= 4 ? 3 : 4); d++)
    SUITS.forEach((s, si) => {
      for (let r = 1; r <= 13; r++) deck.push({ id: d * 52 + si * 13 + r - 1, r, s });
    });
  shuffle(deck, rng);
  const stock = deck.slice(players * 13 + 13);
  return {
    hands: Array.from({ length: players }, (_, p) => deck.slice(p * 13, p * 13 + 13)),
    extra: deck.slice(players * 13, players * 13 + 13),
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

export function newMatch(rng = Math.random, players = 2) {
  const starter = Math.floor(rng() * players);
  return { ...dealHand(starter, players, rng), handNo: 1, handsWon: Array(players).fill(0), phase: 'play', summary: null, past: [] };
}

export function validMeld(cards) {
  if (!Array.isArray(cards) || cards.length < 3 || cards.length > 13) return false;
  const ranks = cards.map((c) => c.r);
  if (ranks.every((r) => r === ranks[0])) return true; // set: same rank, suits may repeat
  if (!cards.every((c) => c.s === cards[0].s)) return false; // run: one suit
  const consecutive = (rs) => {
    const s = [...rs].sort((a, b) => a - b);
    return new Set(s).size === s.length && s[s.length - 1] - s[0] === s.length - 1;
  };
  if (consecutive(ranks)) return true; // ace low
  return ranks.includes(1) && consecutive(ranks.map((r) => (r === 1 ? 14 : r))); // ace high
}

// A player's first cards on the table must include two runs (a valid meld that is not a set).
// Three identical cards (same rank and suit, from different decks) also count as a pure sequence.
function isPureSequence(g) {
  return g.some((c) => c.r !== g[0].r) || g.every((c) => c.r === g[0].r && c.s === g[0].s);
}

function requireTwoRuns(groups) {
  if (groups.filter(isPureSequence).length < 2)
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
  if (s.declarer === null) throw new Error('Melding opens after someone declares');
}

function endHand(s) {
  const lines = s.hands.map((_, p) => [
    { label: 'Cards on table', points: sumBy(s.melds[p], (m) => sumBy(m.cards, cardValue)) },
    { label: 'Cards in hand', points: 0 - sumBy(s.hands[p], cardValue) },
    {
      label: 'Meld bonus',
      points: sumBy(s.melds[p], (m) => (m.cards.length === 13 ? 200 : m.cards.length >= 7 ? 100 : 0)),
    },
    { label: 'Finishing', points: s.finish[p] },
  ]);
  const scores = lines.map((l) => sumBy(l, (x) => x.points));
  const winner = winnerOf(scores);
  if (winner !== null) s.handsWon[winner] += 1;
  s.phase = s.handNo >= HANDS_PER_MATCH ? 'matchOver' : 'handOver';
  s.summary = { scores, lines, winner: s.phase === 'matchOver' ? winnerOf(s.handsWon) : winner };
  s.past = [...(s.past ?? []), { handNo: s.handNo, scores, lines }]; // every finished hand of this match
}

function passTurn(s) {
  s.lockedCard = null;
  s.drawn = false;
  s.justDeclared = false;
  s.downCard = null;
  s.turn = (s.turn + 1) % s.hands.length;
  if (!s.stock.length) endHand(s);
}

function nextHand(s, rng) {
  const players = s.hands.length;
  if (s.phase === 'matchOver') return newMatch(rng, players);
  if (s.phase !== 'handOver') throw new Error('Nothing to continue yet');
  return { ...s, ...dealHand((s.starter + 1) % players, players, rng), handNo: s.handNo + 1, phase: 'play', summary: null };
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
      // Taking a one-card pile means that card cannot be thrown back this turn, which would be skipping a go.
      s.lockedCard = s.discard.length === 1 ? s.discard[0].id : null;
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
      if (move.discard === s.lockedCard) throw new Error("You can't throw back the card you just picked up");
      if (all.length !== s.hands[seat].length - 1) throw new Error('Meld all cards but one to declare');
      const discarded = takeFromHand(s, seat, [move.discard])[0];
      const groupCards = groups.map((g) => takeFromHand(s, seat, g));
      if (!groupCards.every(validMeld)) throw new Error('Every group must be a valid meld');
      requireTwoRuns(groupCards);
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
    case 'meld': {
      requireOpen(s);
      // One meld, or several at once (how a player's first melds go down).
      const groups = Array.isArray(move.melds) ? move.melds : [move.cards];
      if (!groups.length) throw new Error('Bad card selection');
      groups.forEach((g) => checkIds(g));
      const ids = checkIds(groups.flat());
      if (ids.length >= s.hands[seat].length) throw new Error('Keep at least one card in hand');
      const groupCards = groups.map((g) => takeFromHand(s, seat, g));
      if (!groupCards.every(validMeld)) throw new Error('Not a valid meld');
      if (!s.melds[seat].length) requireTwoRuns(groupCards);
      groupCards.forEach((cards) => s.melds[seat].push({ id: s.nextMeldId++, cards }));
      break;
    }
    case 'add': {
      requireOpen(s);
      const meld = s.melds[seat].find((m) => m.id === move.meldId);
      if (!meld) throw new Error('No such meld of yours');
      const ids = checkIds(move.cards);
      if (ids.length >= s.hands[seat].length) throw new Error('Keep at least one card in hand');
      const cards = takeFromHand(s, seat, ids);
      if (!validMeld([...meld.cards, ...cards])) throw new Error('Those cards do not fit that meld');
      meld.cards.push(...cards);
      break;
    }
    case 'discard': {
      if (!s.drawn) throw new Error('Draw or take the pile first');
      if (!Number.isInteger(move.card)) throw new Error('Bad card selection');
      if (move.card === s.lockedCard) throw new Error("You can't throw back the card you just picked up");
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
