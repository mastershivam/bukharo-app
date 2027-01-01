import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameStats, accountStats } from '../src/stats.js';

test('gameStats: hands, points, matches and wins for one seat', () => {
  const entries = [
    { ok: true, phaseAfter: 'handOver', scores: [10, -5], winner: 0 },
    { ok: true, phaseAfter: 'matchOver', scores: [3, 20], winner: 1 },
    { ok: false, phaseAfter: 'matchOver', scores: [1, 1], winner: 0 }, // refused: not counted
    { ok: true, type: 'chat' },
  ];
  assert.deepEqual(gameStats(entries, ['Ann', 'Bo', null], 0), { matches: 1, wins: 0, hands: 2, points: 13, opponents: ['Bo'] });
  assert.equal(gameStats(entries, ['Ann', 'Bo', null], 1).wins, 1);
});

test('accountStats: totals, average per hand and most-played opponents', () => {
  const a = { matches: 1, wins: 1, hands: 2, points: 10, opponents: ['Bo', 'Cy'] };
  const b = { matches: 2, wins: 0, hands: 3, points: -5, opponents: ['Bo'] };
  const r = accountStats([a, null, b]);
  assert.equal(r.games, 3);
  assert.equal(r.wins, 1);
  assert.equal(r.avgPoints, 1);
  assert.deepEqual(r.opponents, [
    { name: 'Bo', together: 2 },
    { name: 'Cy', together: 1 },
  ]);
  assert.equal(accountStats([]).avgPoints, null);
});
