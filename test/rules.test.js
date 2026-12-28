import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, validMeld, applyMove, viewFor } from '../src/rules.js';

const SU = 'SHDC';
const card = (r, s, d = 0) => ({ id: d * 52 + SU.indexOf(s) * 13 + r - 1, r, s });
const seeded = (seed) => {
  let x = seed;
  return () => (x = (x * 16807) % 2147483647) / 2147483647;
};
// Match state with explicit overrides; turn/drawn/declarer default to a clean "your draw" position.
const base = (over = {}) => ({ ...newMatch(seeded(1)), turn: 0, starter: 0, drawn: false, declarer: null, ...over });
const idsIn = (o, out = new Set()) => {
  if (Array.isArray(o)) o.forEach((x) => idsIn(x, out));
  else if (o && typeof o === 'object') {
    if (Number.isInteger(o.id)) out.add(o.id);
    Object.values(o).forEach((x) => idsIn(x, out));
  }
  return out;
};

test('validMeld: runs', () => {
  assert.ok(validMeld([card(1, 'S'), card(2, 'S'), card(3, 'S')])); // A-2-3
  assert.ok(validMeld([card(12, 'H'), card(13, 'H'), card(1, 'H')])); // Q-K-A
  assert.ok(!validMeld([card(13, 'S'), card(1, 'S'), card(2, 'S')])); // K-A-2 wraps
  assert.ok(!validMeld([card(1, 'S'), card(2, 'S'), card(12, 'S'), card(13, 'S')])); // A-2-Q-K
  assert.ok(!validMeld([card(4, 'S'), card(5, 'S'), card(5, 'S', 1)])); // duplicate rank in run
  assert.ok(!validMeld([card(3, 'S'), card(4, 'S'), card(5, 'H')])); // mixed suits
  assert.ok(!validMeld([card(3, 'S'), card(4, 'S')])); // too short
});

test('validMeld: sets', () => {
  assert.ok(validMeld([card(4, 'S'), card(4, 'H'), card(4, 'D')])); // repeated suits allowed
  assert.ok(!validMeld([card(4, 'S'), card(4, 'H')]));
});

test('newMatch deals 13 each, 13 extra, 1 face up, 64 stock, all 104 ids unique', () => {
  const s = newMatch(seeded(5));
  assert.equal(s.hands[0].length, 13);
  assert.equal(s.hands[1].length, 13);
  assert.equal(s.extra.length, 13);
  assert.equal(s.stock.length, 64);
  assert.equal(s.discard.length, 1);
  assert.equal(idsIn(s).size, 104);
  const took = applyMove(s, s.turn, { type: 'takePile' });
  assert.equal(took.hands[s.turn].length, 14);
  assert.equal(took.discard.length, 0);
});

test('melds forbidden before declaration', () => {
  const s = base({ drawn: true, hands: [[card(3, 'S'), card(4, 'S'), card(5, 'S'), card(9, 'H')], []] });
  const ids = s.hands[0].slice(0, 3).map((c) => c.id);
  assert.throws(() => applyMove(s, 0, { type: 'meld', cards: ids }), /declares/);
  assert.throws(() => applyMove(s, 0, { type: 'add', meldId: 1, cards: [s.hands[0][3].id] }), /declares/);
});

// After a draw, player 0 holds 14 cards: 13 that form 4 melds, plus KD to discard.
const DECLARE_HAND = [
  card(5, 'S'), card(5, 'H'), card(5, 'D'),
  card(2, 'C'), card(3, 'C'), card(4, 'C'),
  card(7, 'H'), card(8, 'H'), card(9, 'H'), card(10, 'H'),
  card(9, 'D'), card(9, 'C'), card(9, 'S'),
];
const KD = card(13, 'D');
const DECLARE_MELDS = [
  DECLARE_HAND.slice(0, 3).map((c) => c.id),
  DECLARE_HAND.slice(3, 6).map((c) => c.id),
  DECLARE_HAND.slice(6, 10).map((c) => c.id),
  DECLARE_HAND.slice(10, 13).map((c) => c.id),
];
const afterDraw = () => base({ drawn: true, hands: [[...DECLARE_HAND, KD], [card(2, 'S')]] });

test('declare: valid groups, discard one, pick up extra, turn continues', () => {
  const s = afterDraw();
  const out = applyMove(s, 0, { type: 'declare', melds: DECLARE_MELDS, discard: KD.id });
  assert.equal(out.declarer, 0);
  assert.equal(out.melds[0].length, 4);
  assert.deepEqual(out.hands[0], s.extra);
  assert.equal(out.extra, null);
  assert.equal(out.finish[0], 100);
  assert.equal(out.turn, 0);
  assert.equal(out.drawn, true);
  assert.equal(out.discard.at(-1).id, KD.id);
});

test('declare failures: not drawn, wrong count, invalid group, second declare', () => {
  const s = afterDraw();
  const decl = { type: 'declare', melds: DECLARE_MELDS, discard: KD.id };
  assert.throws(() => applyMove({ ...s, drawn: false }, 0, decl), /draw/i);
  assert.throws(() => applyMove(s, 0, { ...decl, melds: DECLARE_MELDS.slice(1) }), /all cards but one/);
  const bad = [[...DECLARE_MELDS[0], DECLARE_MELDS[1][0]], DECLARE_MELDS[1].slice(1), ...DECLARE_MELDS.slice(2)];
  assert.throws(() => applyMove(s, 0, { ...decl, melds: bad }), /valid meld/);
  const out = applyMove(s, 0, decl);
  assert.throws(() => applyMove(out, 0, decl), /already declared/);
});

test('after declaration: add to own meld; add that does not fit is rejected', () => {
  const s = base({
    declarer: 0,
    drawn: true,
    melds: [[{ id: 1, cards: [card(2, 'C'), card(3, 'C'), card(4, 'C')] }], []],
    hands: [[card(5, 'C'), card(9, 'H')], [card(2, 'S')]],
  });
  const out = applyMove(s, 0, { type: 'add', meldId: 1, cards: [card(5, 'C').id] });
  assert.equal(out.melds[0][0].cards.length, 4);
  assert.throws(() => applyMove(s, 0, { type: 'add', meldId: 1, cards: [card(9, 'H').id] }), /fit/);
});

test('declarer finishing by discarding last card: +100 and hand ends', () => {
  const s = base({
    declarer: 0,
    drawn: true,
    finish: [100, 0],
    melds: [[{ id: 90, cards: [card(4, 'S'), card(4, 'H'), card(4, 'D')] }], []],
    hands: [[card(7, 'H')], [card(2, 'S')]],
  });
  const out = applyMove(s, 0, { type: 'discard', card: card(7, 'H').id });
  assert.equal(out.phase, 'handOver');
  assert.equal(out.summary.lines[0][3].points, 200);
  assert.equal(out.summary.scores[0], 12 + 200 - 0);
  assert.equal(out.summary.winner, 0);
  assert.equal(out.handsWon[0], 1);
});

test('opponent finishing after declaration ends the hand with +100', () => {
  const s = base({
    declarer: 0,
    finish: [100, 0],
    turn: 1,
    drawn: true,
    melds: [[{ id: 90, cards: [card(4, 'S'), card(4, 'H'), card(4, 'D')] }], []],
    hands: [[], [card(2, 'S')]],
  });
  const out = applyMove(s, 1, { type: 'discard', card: card(2, 'S').id });
  assert.equal(out.phase, 'handOver');
  assert.deepEqual(out.summary.scores, [112, 100]);
  assert.equal(out.summary.winner, 0);
});

test('stock empty after discard ends hand without finish bonus', () => {
  const s = base({ drawn: true, stock: [], hands: [[card(2, 'D'), card(3, 'D')], [card(10, 'S')]] });
  const out = applyMove(s, 0, { type: 'discard', card: card(2, 'D').id });
  assert.equal(out.phase, 'handOver');
  assert.deepEqual(out.finish, [0, 0]);
});

// Scores a hand where the stock runs out: player 0 holds 3D, player 1 holds 10S.
const scoreWith = (melds0) => {
  const s = base({ drawn: true, stock: [], melds: [melds0, []], hands: [[card(2, 'D'), card(3, 'D')], [card(10, 'S')]] });
  return applyMove(s, 0, { type: 'discard', card: card(2, 'D').id }).summary;
};

test('scoring: 13-card meld is 200 (not 300), table minus hand', () => {
  const run13 = [];
  for (let r = 1; r <= 13; r++) run13.push(card(r, 'S'));
  const sum = scoreWith([{ id: 1, cards: run13 }]);
  assert.equal(sum.lines[0][0].points, 94); // A=10, 2..10=54, J/Q/K=30
  assert.equal(sum.lines[0][2].points, 200);
  assert.deepEqual(sum.scores, [94 + 200 - 3, -10]);
  assert.equal(sum.winner, 0);
});

test('viewFor: finished hands of the match are listed in past, with their breakdown', () => {
  const s = base({ drawn: true, stock: [], hands: [[card(2, 'D'), card(3, 'D')], [card(10, 'S')]] });
  const out = applyMove(s, 0, { type: 'discard', card: card(2, 'D').id });
  const past = viewFor(out, 1).past;
  assert.equal(past.length, 1);
  assert.equal(past[0].handNo, 1);
  assert.deepEqual(past[0].scores, out.summary.scores);
  assert.deepEqual(past[0].lines, out.summary.lines);
});

test('scoring: 7-card meld gets 100 bonus', () => {
  const run7 = [2, 3, 4, 5, 6, 7, 8].map((r) => card(r, 'H'));
  const sum = scoreWith([{ id: 1, cards: run7 }]);
  assert.equal(sum.lines[0][2].points, 100);
  assert.equal(sum.scores[0], 35 + 100 - 3);
});

test('viewFor hides opponent hand, stock and extra', () => {
  const s = newMatch(seeded(7));
  const view = viewFor(s, 0);
  assert.deepEqual(view.hand, s.hands[0]);
  assert.deepEqual(view.counts, [13, 13]);
  assert.equal(view.stockCount, 64);
  assert.equal(view.extraLeft, true);
  const shown = idsIn(view);
  for (const c of [...s.hands[1], ...s.stock, ...s.extra]) assert.ok(!shown.has(c.id), `leaked ${c.id}`);
});

test('applyMove does not mutate its input', () => {
  const s = newMatch(seeded(3));
  const snap = JSON.stringify(s);
  const out = applyMove(s, s.turn, { type: 'draw' });
  assert.equal(JSON.stringify(s), snap);
  assert.notEqual(out, s);
  assert.equal(out.hands[s.turn].length, 14);
});

test('malformed and illegal moves throw', () => {
  const s = newMatch(seeded(4));
  const me = s.turn, them = 1 - s.turn;
  assert.throws(() => applyMove(s, me, null), Error);
  assert.throws(() => applyMove(s, me, { type: 'bogus' }), Error);
  assert.throws(() => applyMove(s, them, { type: 'draw' }), /Not your turn/);
  assert.throws(() => applyMove(s, me, { type: 'discard', card: s.hands[me][0].id }), /Draw/);
  assert.throws(() => applyMove(s, me, { type: 'discard', card: 'x' }), Error);
  assert.throws(() => applyMove({ ...s, discard: [] }, me, { type: 'takePile' }), /empty/);
  const d = applyMove(s, me, { type: 'draw' });
  assert.throws(() => applyMove(d, me, { type: 'draw' }), /already/);
  assert.throws(() => applyMove(d, me, { type: 'discard', card: 9999 }), /not in your hand/);
  assert.throws(() => applyMove(d, me, { type: 'declare', melds: 'x', discard: 1 }), Error);
  assert.throws(() => applyMove(d, me, { type: 'declare', melds: [[1, 1]], discard: 2 }), Error);
  assert.throws(() => applyMove(d, me, { type: 'meld', cards: [s.hands[me][0].id, 'y'] }), Error);
  assert.throws(() => applyMove(s, me, { type: 'next' }), /Nothing/);
});

test('3 and 4 players: three decks, one extra pile, own hands stay private', () => {
  for (const n of [3, 4]) {
    const s = newMatch(seeded(9), n);
    assert.equal(s.hands.length, n);
    assert.equal(s.extra.length, 13);
    assert.equal(s.stock.length, 155 - 13 * (n + 1));
    assert.equal(idsIn(s).size, 156);
    const shown = idsIn(viewFor(s, 1));
    for (const c of [...s.hands[0], ...s.hands[2], ...s.extra]) assert.ok(!shown.has(c.id), `leaked ${c.id}`);
  }
});

test('4 players: turns go round, then the starter rotates', () => {
  let s = { ...newMatch(seeded(2), 4), turn: 2, starter: 2 };
  for (const seat of [2, 3, 0, 1]) {
    assert.equal(s.turn, seat);
    s = applyMove(s, seat, { type: 'draw' });
    s = applyMove(s, seat, { type: 'discard', card: s.hands[seat][0].id });
  }
  assert.equal(s.turn, 2);
  const next = applyMove({ ...s, phase: 'handOver' }, 0, { type: 'next' });
  assert.equal(next.starter, 3);
  assert.equal(next.hands.length, 4);
  assert.throws(() => applyMove(s, 4, { type: 'draw' }), /Unknown player/);
});

test('3 players: anyone may meld after a declaration; a shared top score wins nobody the hand', () => {
  const run = (d) => [card(2, 'C', d), card(3, 'C', d), card(4, 'C', d)];
  const s = {
    ...newMatch(seeded(2), 3), turn: 2, drawn: true, declarer: 0, stock: [],
    melds: [[{ id: 1, cards: run(0) }], [{ id: 2, cards: run(1) }], [{ id: 3, cards: [card(7, 'S'), card(7, 'H'), card(7, 'D')] }]],
    hands: [[], [], [...run(2), card(9, 'H'), card(10, 'H')]],
  };
  const melded = applyMove(s, 2, { type: 'meld', cards: run(2).map((c) => c.id) });
  const out = applyMove(melded, 2, { type: 'discard', card: card(9, 'H').id });
  assert.deepEqual(out.summary.scores, [9, 9, 20]);
  assert.equal(out.summary.winner, 2);
  assert.deepEqual(out.handsWon, [0, 0, 1]);
});

test('declarer can end that turn without a second discard; nobody else can pass', () => {
  const s = afterDraw();
  assert.throws(() => applyMove(s, 0, { type: 'pass' }), /Discard/);
  const out = applyMove(s, 0, { type: 'declare', melds: DECLARE_MELDS, discard: KD.id });
  assert.equal(viewFor(out, 0).canPass, true);
  const passed = applyMove(out, 0, { type: 'pass' });
  assert.equal(passed.turn, 1);
  assert.equal(passed.drawn, false);
  assert.equal(passed.hands[0].length, 13);
  const theirs = applyMove(passed, 1, { type: 'draw' });
  assert.throws(() => applyMove(theirs, 1, { type: 'pass' }), /Discard/);
});

test('first melds need two runs, when declaring and for everyone else', () => {
  const ids = (cards) => cards.map((c) => c.id);
  const set = (r, d = 0) => [card(r, 'S', d), card(r, 'H', d), card(r, 'D', d)];
  const run = (s, d = 0) => [card(2, s, d), card(3, s, d), card(4, s, d)];
  const spare = card(13, 'C');

  const oneRun = [set(5), set(9), run('C')];
  const d = base({ drawn: true, hands: [[...oneRun.flat(), spare], []] });
  assert.throws(() => applyMove(d, 0, { type: 'declare', melds: oneRun.map(ids), discard: spare.id }), /two runs/);

  const after = base({ declarer: 1, drawn: true, hands: [[...run('C'), ...run('H'), ...set(9), spare], []] });
  assert.throws(() => applyMove(after, 0, { type: 'meld', cards: ids(run('C')) }), /two runs/);
  assert.throws(() => applyMove(after, 0, { type: 'meld', melds: [ids(run('C')), ids(set(9))] }), /two runs/);
  assert.throws(() => applyMove(after, 0, { type: 'meld', melds: [ids(run('C')), ids(run('C'))] }), /Bad card/);
  const open = applyMove(after, 0, { type: 'meld', melds: [ids(run('C')), ids(run('H'))] });
  assert.equal(open.melds[0].length, 2);
  // once open, any single meld goes down
  assert.equal(applyMove(open, 0, { type: 'meld', cards: ids(set(9)) }).melds[0].length, 3);
});

test('the declaring and finishing cards are face down until the turn or hand moves on', () => {
  const out = applyMove(afterDraw(), 0, { type: 'declare', melds: DECLARE_MELDS, discard: KD.id });
  assert.equal(viewFor(out, 1).downCard, KD.id);
  assert.equal(applyMove(out, 0, { type: 'pass' }).downCard, null);
  assert.equal(applyMove(out, 0, { type: 'discard', card: out.hands[0][0].id }).downCard, null);

  const last = base({ declarer: 0, drawn: true, hands: [[card(7, 'H')], [card(2, 'S')]] });
  const done = applyMove(last, 0, { type: 'discard', card: card(7, 'H').id });
  assert.equal(done.phase, 'handOver');
  assert.equal(done.downCard, card(7, 'H').id);
});

test('discarding your last card before a declaration is refused', () => {
  const s = base({ drawn: true });
  s.hands[0] = [card(5, 'D', 1)];
  assert.throws(() => applyMove(s, 0, { type: 'discard', card: s.hands[0][0].id }), /declare instead/);
});

test('a one-card pile cannot be thrown straight back', () => {
  const pile = card(5, 'D', 1);
  const s = base({ drawn: false });
  s.discard = [pile];
  s.hands[0] = [card(2, 'S'), card(9, 'C')];
  const taken = applyMove(s, 0, { type: 'takePile' });
  assert.throws(() => applyMove(taken, 0, { type: 'discard', card: pile.id }), /throw back/);
  const ok = applyMove(taken, 0, { type: 'discard', card: card(2, 'S').id });
  assert.equal(ok.discard.at(-1).id, card(2, 'S').id);
});

test('melding is allowed before drawing once someone has declared', () => {
  const s = base({ drawn: false, declarer: 1 });
  s.melds[0] = [{ id: 900, cards: [card(2, 'S'), card(3, 'S'), card(4, 'S')] }];
  s.hands[0] = [card(7, 'H'), card(7, 'D'), card(7, 'C'), card(9, 'C')];
  const out = applyMove(s, 0, { type: 'meld', cards: [card(7, 'H').id, card(7, 'D').id, card(7, 'C').id] });
  assert.equal(out.melds[0].length, 2);
});

test('5 and 6 players: four decks, each hand of 13 and the extra pile dealt', () => {
  for (const n of [5, 6]) {
    const s = newMatch(seeded(3), n);
    assert.equal(s.hands.length, n);
    assert.ok(s.hands.every((h) => h.length === 13));
    assert.equal(s.extra.length, 13);
    const all = [...s.hands.flat(), ...s.extra, ...s.stock, ...s.discard];
    assert.equal(all.length, 208);
    assert.equal(new Set(all.map((c) => c.id)).size, 208);
  }
});

test('three identical cards count as a pure sequence for the two runs', () => {
  const triple = (r, s) => [card(r, s, 0), card(r, s, 1), card(r, s, 2)];
  const a = triple(7, 'H');
  const b = triple(9, 'S');
  const last = card(2, 'C', 3);
  const s = base({ drawn: true });
  s.hands[0] = [...a, ...b, last];
  const out = applyMove(s, 0, { type: 'declare', melds: [a.map((c) => c.id), b.map((c) => c.id)], discard: last.id });
  assert.equal(out.declarer, 0);
});
