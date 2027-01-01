import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeSeat, mergeAccountGames, leaveAccountGame } from '../src/leave.js';
import { newMatch, applyMove, leaveSeat, joinSeat } from '../src/rules.js';

const rng = () => 0.5; // deterministic shuffles

// Every card id in the match, wherever it is: hands, stock, discard, the Bukharo and table groups.
const allIds = (s) =>
  [...s.hands.flat(), ...s.stock, ...s.discard, ...(s.extra ?? []), ...s.melds.flat().flatMap((m) => m.cards)].map((c) => c.id).sort((a, b) => a - b);

test('leaving before the match starts frees the seat', () => {
  const game = { names: ['ann', 'bob', null], subs: ['s1', 's2', null] };
  freeSeat(game, 1);
  assert.deepEqual(game.names, ['ann', null, null]);
  assert.deepEqual(game.subs, ['s1', null, null]);
});

test('mid-match leave: cards go back into the deck, none are lost, and the others play on', () => {
  const s = newMatch(rng, 3, {});
  const before = allIds(s);
  const after = leaveSeat(s, 1, rng);
  assert.deepEqual(allIds(after), before);
  assert.deepEqual(after.hands[1], []);
  assert.deepEqual(after.melds[1], []);
  assert.deepEqual(after.seated, [true, false, true]);
  assert.equal(after.phase, 'play');
  assert.equal(s.stock.length + 13, after.stock.length); // the leaver's 13 cards, no melds yet
});

test('a leaver who had the turn hands it to the next player', () => {
  const s = newMatch(rng, 3, {}); // starter is seat 1
  assert.equal(s.turn, 1);
  const after = leaveSeat(s, 1, rng);
  assert.equal(after.turn, 2);
  assert.equal(after.drawn, false);
  // Turns then skip the empty seat: seat 2 discards, seat 0 plays next, not seat 1.
  const drawn = applyMove(after, 2, { type: 'draw' }, rng);
  const discarded = applyMove(drawn, 2, { type: 'discard', card: drawn.hands[2][0].id }, rng);
  assert.equal(discarded.turn, 0);
});

test('with fewer than two players left, the match ends and the last player wins', () => {
  const s = newMatch(rng, 2, {});
  const after = leaveSeat(s, 1, rng);
  assert.equal(after.phase, 'matchOver');
  assert.equal(after.summary.winner, 0);
});

test('a player who joins mid-match sits out until the next hand is dealt', () => {
  const left = leaveSeat(newMatch(rng, 3, {}), 1, rng);
  const joined = joinSeat(left, 1);
  assert.deepEqual(joined.seated, [true, true, true]);
  assert.deepEqual(joined.sitting, [false, true, false]);
  assert.deepEqual(joined.hands[1], []);
  assert.throws(() => joinSeat(joined, 1), /taken/);
  const handOver = { ...joined, phase: 'handOver' };
  const next = applyMove(handOver, 0, { type: 'next' }, rng);
  assert.equal(next.hands[1].length, 13);
  assert.deepEqual(next.sitting, [false, false, false]);
  assert.equal(next.handNo, 2);
});

test('a new match after the match ends deals only to the players still seated', () => {
  const over = { ...leaveSeat(newMatch(rng, 3, {}), 1, rng), phase: 'matchOver' };
  const fresh = applyMove(over, 0, { type: 'next' }, rng);
  assert.equal(fresh.hands[1].length, 0);
  assert.equal(fresh.hands[0].length, 13);
  assert.deepEqual(fresh.seated, [true, false, true]);
});

test('leaving an empty seat is refused', () => {
  const left = leaveSeat(newMatch(rng, 3, {}), 1, rng);
  assert.throws(() => leaveSeat(left, 1, rng), /No player/);
});

test('a sign-in sync does not bring back a game the account left', () => {
  const r = mergeAccountGames(['aaaaaaaa'], ['bbbbbbbb'], ['bbbbbbbb', 'cccccccc'], false);
  assert.deepEqual(r.list, ['cccccccc', 'aaaaaaaa']);
  assert.deepEqual(r.left, ['bbbbbbbb']);
});

test('joining by a new invite clears the left mark and adds the game back', () => {
  const r = mergeAccountGames(['aaaaaaaa'], ['bbbbbbbb'], ['bbbbbbbb'], true);
  assert.deepEqual(r.list, ['bbbbbbbb', 'aaaaaaaa']);
  assert.deepEqual(r.left, []);
});

test('leaving removes the code from the account and marks it left', () => {
  const r = leaveAccountGame(['aaaaaaaa', 'bbbbbbbb'], [], 'aaaaaaaa');
  assert.deepEqual(r.list, ['bbbbbbbb']);
  assert.deepEqual(r.left, ['aaaaaaaa']);
});
