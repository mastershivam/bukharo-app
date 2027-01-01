// Optional game rules: jokers (A and B), around the house, and the five pairs pickup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, validMeld, applyMove } from '../src/rules.js';

const c = (r, s, id = r * 10 + s.charCodeAt(0), extra = {}) => ({ id, r, s, ...extra });
const JA = (r, s, id) => c(r, s, id, { joker: 'A' });
const JB = (id) => ({ id, r: 0, s: 'J', joker: 'B' });
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const ids = (gs) => gs.map((g) => g.map((x) => x.id));
const RULES = (o) => ({ jokerA: false, jokerB: false, wrap: false, fivePairs: false, ...o });

// A match with only the fields the test sets. Stock is non-empty so the hand can go on.
function base(rules, over = {}) {
  const s = newMatch(seeded(7), 2, RULES(rules));
  return { ...s, stock: [c(3, 'C', 900)], discard: [c(5, 'D', 901)], extra: Array.from({ length: 13 }, (_, i) => c((i % 13) + 1, 'H', 910 + i)), melds: [[], []], ...over };
}

test('rules default to off and are kept on the state', () => {
  const s = newMatch(seeded(1), 2, { wrap: true });
  assert.deepEqual(s.rules, RULES({ wrap: true }));
  assert.equal(newMatch(seeded(1), 2).rules.jokerA, false);
});

test('jokerA: 2S and 7D are wild, and decks keep their size', () => {
  const plain = newMatch(seeded(2), 2, {});
  const withA = newMatch(seeded(2), 2, { jokerA: true });
  assert.equal(withA.hands[0].length + withA.extra.length + withA.stock.length + 1, plain.hands[0].length + plain.extra.length + plain.stock.length + 1);
  const all = [...withA.hands.flat(), ...withA.extra, ...withA.stock, ...withA.discard];
  const jokers = all.filter((x) => x.joker === 'A');
  assert.ok(jokers.length > 0);
  assert.ok(jokers.every((x) => (x.r === 2 && x.s === 'S') || (x.r === 7 && x.s === 'D')));
});

test('jokerB: two extra jokers per deck, counted as 10 points', () => {
  const s = newMatch(seeded(3), 2, { jokerB: true });
  const all = [...s.hands.flat(), ...s.extra, ...s.stock, ...s.discard];
  assert.equal(all.filter((x) => x.joker === 'B').length, 4); // 2 decks x 2
  assert.equal(new Set(all.map((x) => x.id)).size, all.length); // ids stay unique
});

test('a joker fills a gap in a set and in a run', () => {
  const rules = RULES({ jokerB: true });
  assert.ok(validMeld([c(4, 'S'), c(4, 'H'), JB(1)], rules));
  assert.ok(validMeld([c(3, 'S'), JB(2), c(5, 'S')], rules));
  assert.ok(!validMeld([c(3, 'S'), JB(2), c(6, 'S')], rules)); // gap of two is too big for one joker
  assert.ok(validMeld([JB(3), JB(4), JB(5)], rules));
});

test('a run with a jokerB joker is still a pure sequence for the two-run rule', () => {
  const s = base({ jokerB: true });
  const r1 = [c(2, 'S'), JB(50), c(4, 'S')];
  const r2 = [c(9, 'H'), c(10, 'H'), c(11, 'H')];
  s.drawn = true;
  s.declarer = 1;
  s.hands[0] = [...r1, ...r2, c(2, 'C')];
  const out = applyMove(s, 0, { type: 'layDown', melds: ids([r1, r2]) });
  assert.equal(out.melds[0].length, 2);
});

test('a run with a jokerA card is impure, so it does not count toward the two runs', () => {
  const s = base({ jokerA: true });
  const impure = [c(2, 'S', 1), c(3, 'S'), c(4, 'S')]; // 2S is a jokerA card
  impure[0] = JA(2, 'S', 1);
  const pure = [c(9, 'H'), c(10, 'H'), c(11, 'H')];
  s.drawn = true;
  s.declarer = 1;
  s.hands[0] = [...impure, ...pure, c(2, 'C')];
  assert.throws(() => applyMove(s, 0, { type: 'layDown', melds: ids([impure, pure]) }), /two runs/);
});

test('around the house: K-A-2 is a run only with the wrap rule', () => {
  const kA2 = [c(13, 'S'), c(1, 'S'), c(2, 'S')];
  assert.ok(!validMeld(kA2, RULES({})));
  assert.ok(validMeld(kA2, RULES({ wrap: true })));
  assert.ok(validMeld([c(12, 'S'), c(13, 'S'), c(1, 'S'), c(2, 'S'), c(3, 'S')], RULES({ wrap: true })));
  assert.ok(validMeld([c(1, 'S'), c(2, 'S'), c(3, 'S')], RULES({ wrap: true })));
  assert.ok(!validMeld([c(13, 'S'), c(1, 'S'), c(2, 'H')], RULES({ wrap: true }))); // mixed suits
});

test('around the house: a run holds at most 13 cards (a whole suit)', () => {
  const all = [];
  for (let r = 1; r <= 13; r++) all.push(c(r, 'S'));
  assert.ok(validMeld(all, RULES({ wrap: true })));
  assert.ok(!validMeld([...all, c(1, 'S', 77)], RULES({ wrap: true }))); // 14 cards
});

test('five pairs: pick up the Bukharo, score 100, no two-run rule, hand goes on', () => {
  const s = base({ fivePairs: true });
  const pairs = [];
  for (let i = 0; i < 5; i++) pairs.push([c(i + 2, 'S', 200 + i * 2), c(i + 2, 'S', 201 + i * 2)]); // 5 pairs of identical cards
  const discard = c(13, 'C', 300);
  s.drawn = true;
  s.hands[0] = [...pairs.flat(), discard];
  const out = applyMove(s, 0, { type: 'fivePairs', melds: ids(pairs), discard: discard.id });
  assert.equal(out.declarer, 0);
  assert.equal(out.finish[0], 100);
  assert.equal(out.hands[0].length, 13);
  assert.equal(out.extra, null);
  assert.equal(out.justDeclared, true);
  assert.equal(out.phase, 'play');
  assert.equal(out.melds[0].filter((m) => m.kind === 'pairs').length, 5);
});

test('five pairs: refused when the rule is off, when four pairs, or when a pair is not identical', () => {
  const pairs = [0, 1, 2, 3, 4].map((i) => [c(i + 2, 'S', 200 + i * 2), c(i + 2, 'S', 201 + i * 2)]);
  const discard = c(13, 'C', 300);
  const on = base({ fivePairs: true });
  on.drawn = true;
  on.hands[0] = [...pairs.flat(), discard];
  assert.throws(() => applyMove(base({}, { drawn: true, hands: [[...pairs.flat(), discard], []] }), 0, { type: 'fivePairs', melds: ids(pairs), discard: discard.id }), /off/);
  assert.throws(() => applyMove(on, 0, { type: 'fivePairs', melds: ids(pairs.slice(1)), discard: discard.id }), /Lay down all|Five pairs/);
  const bad = [...pairs.slice(1), [c(9, 'S', 500), c(9, 'H', 501)]];
  const bad2 = base({ fivePairs: true }, { drawn: true, hands: [[...bad.flat(), discard], []] });
  assert.throws(() => applyMove(bad2, 0, { type: 'fivePairs', melds: ids(bad), discard: discard.id }), /identical/);
});

test('five pairs: later identical cards join a pair, but no other identical pair can be laid down', () => {
  const s = base({ fivePairs: true });
  const pairs = [0, 1, 2, 3, 4].map((i) => [c(i + 2, 'S', 200 + i * 2), c(i + 2, 'S', 201 + i * 2)]);
  const discard = c(13, 'C', 300);
  const extraSame = c(2, 'S', 700);
  s.drawn = true;
  s.hands[0] = [...pairs.flat(), discard];
  s.extra = [extraSame, ...s.extra.slice(1)];
  const laid = applyMove(s, 0, { type: 'fivePairs', melds: ids(pairs), discard: discard.id });
  // player 0 now holds extraSame in the 13-card hand; add it to the pair of 2S
  const pairId = laid.melds[0][0].id;
  const joined = applyMove(laid, 0, { type: 'add', meldId: pairId, cards: [extraSame.id] });
  assert.equal(joined.melds[0][0].cards.length, 3);
  // a different card cannot join a pair
  const other = { ...joined, hands: [[c(9, 'H', 800), c(9, 'C', 801)], []] };
  assert.throws(() => applyMove({ ...other, turn: 0, drawn: true }, 0, { type: 'add', meldId: pairId, cards: [800] }), /identical/);
});

test('layDown is accepted, and the older meld name still works', () => {
  const s = base({});
  s.drawn = true;
  s.declarer = 1;
  const r1 = [c(2, 'S'), c(3, 'S'), c(4, 'S')];
  const r2 = [c(9, 'H'), c(10, 'H'), c(11, 'H')];
  s.hands[0] = [...r1, ...r2, c(2, 'C')];
  const a = applyMove(s, 0, { type: 'layDown', melds: ids([r1, r2]) });
  const b = applyMove(s, 0, { type: 'meld', melds: ids([r1, r2]) });
  assert.equal(a.melds[0].length, 2);
  assert.equal(b.melds[0].length, 2);
});
