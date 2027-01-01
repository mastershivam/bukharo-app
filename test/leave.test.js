import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeSeat, mergeAccountGames, leaveAccountGame } from '../src/leave.js';

test('leaving before the match starts frees the seat', () => {
  const game = { names: ['ann', 'bob', null], subs: ['s1', 's2', null], state: null };
  assert.equal(freeSeat(game, 1), null);
  assert.deepEqual(game.names, ['ann', null, null]);
  assert.deepEqual(game.subs, ['s1', null, null]);
});

test('leaving mid-match is refused and changes nothing', () => {
  const game = { names: ['ann', 'bob'], subs: ['s1', 's2'], state: { phase: 'play' } };
  assert.match(freeSeat(game, 1), /started/);
  assert.deepEqual(game.names, ['ann', 'bob']);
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
