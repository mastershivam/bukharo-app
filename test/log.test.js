import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logKey, summarize, overview } from '../src/log.js';

test('logKey sorts in creation order', () => {
  assert.ok(logKey(2) < logKey(10));
  assert.ok(logKey(99) < logKey(100));
});

test('summarize: counts, waits, hands and push results', () => {
  const entries = [
    { seq: 1, type: 'create', seat: 0, name: 'Ann', ok: true, at: 1000 },
    { seq: 2, type: 'join', seat: 1, name: 'Bo', ok: true, at: 2000, handNo: null, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 3, type: 'draw', seat: 0, name: 'Ann', ok: true, at: 5000, handNo: 1, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 4, type: 'discard', seat: 1, name: 'Bo', ok: false, error: 'Not your turn', at: 6000, handNo: 1, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 5, type: 'discard', seat: 0, name: 'Ann', ok: true, at: 9000, handNo: 1, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 6, type: 'draw', seat: 1, name: 'Bo', ok: true, at: 12000, handNo: 1, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 7, type: 'discard', seat: 1, name: 'Bo', ok: true, at: 20000, handNo: 1, handNoAfter: 1, phaseAfter: 'handOver', scores: [10, -5], winner: 0 },
    { seq: 8, type: 'push', seat: 1, name: 'Bo', ok: true, at: 20100 },
  ];
  const game = { code: 'abcd1234', names: ['Ann', 'Bo'], subs: [null, { endpoint: 'x' }], state: { phase: 'handOver', handNo: 1, handsWon: [1, 0] } };
  const m = summarize(game, entries);

  assert.equal(m.moves, 4);
  assert.equal(m.rejected, 1);
  assert.equal(m.pushesSent, 1);
  assert.equal(m.spanMs, 19100);
  assert.equal(m.status, 'handOver');

  const [ann, bo] = m.players;
  assert.equal(ann.moves, 2);
  assert.equal(ann.joinedAt, 1000);
  assert.equal(ann.waitMs.medianMs, 4000);
  assert.equal(bo.rejected, 1);
  assert.equal(bo.pushSubscribed, true);
  assert.equal(bo.waitMs.medianMs, 5500);
  assert.equal(bo.waitMs.maxMs, 8000);

  assert.equal(m.hands.length, 1);
  assert.deepEqual(m.hands[0], {
    hand: 1, startedAt: 2000, endedAt: 20000, durationMs: 18000, moves: 4, declaredBy: null, scores: [10, -5], winner: 0,
  });
});

test('summarize: a waiting game with no moves', () => {
  const m = summarize({ code: 'abcd1234', names: ['Ann', null], subs: [null, null], state: null }, [
    { seq: 1, type: 'create', seat: 0, name: 'Ann', ok: true, at: 1000 },
  ]);
  assert.equal(m.status, 'waiting');
  assert.equal(m.moves, 0);
  assert.deepEqual(m.hands, []);
  assert.equal(m.players[0].waitMs.medianMs, null);
});

test('overview: totals and rates across games', () => {
  const games = [
    { status: 'play', moves: 6, rejected: 2, pushesSent: 3, pushesFailed: 1, hands: [{ endedAt: 5 }, { endedAt: null }] },
    { status: 'waiting', moves: 0, rejected: 0, pushesSent: 0, pushesFailed: 0, hands: [] },
    { status: 'matchOver', moves: 4, rejected: 0, pushesSent: 1, pushesFailed: 0, hands: [{ endedAt: 9 }] },
  ];
  const t = overview(games);
  assert.equal(t.games, 3);
  assert.equal(t.waiting, 1);
  assert.equal(t.inPlay, 1);
  assert.equal(t.matchOver, 1);
  assert.equal(t.handsCompleted, 2);
  assert.equal(t.moves, 10);
  assert.equal(t.rejectedRate, 2 / 12);
  assert.equal(t.pushFailRate, 1 / 5);
});

test('summarize: drill-down lists for moves, rejections and pushes', () => {
  const entries = [
    { seq: 1, type: 'create', seat: 0, name: 'Ann', ok: true, at: 1000 },
    { seq: 2, type: 'join', seat: 1, name: 'Bo', ok: true, at: 2000, handNo: null, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 3, type: 'draw', seat: 0, name: 'Ann', ok: true, at: 5000, handNo: 1, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 4, type: 'discard', seat: 1, name: 'Bo', ok: false, error: 'Not your turn', at: 6000, handNo: 1, handNoAfter: 1, phaseAfter: 'play' },
    { seq: 5, type: 'push', seat: 1, name: 'Bo', ok: false, status: 404, at: 7000 },
  ];
  const m = summarize({ code: 'abcd1234', names: ['Ann', 'Bo'], subs: [null, null], state: null }, entries);
  assert.equal(m.moveLog.length, 1);
  assert.deepEqual(m.moveLog[0], { at: 5000, seat: 0, name: 'Ann', type: 'draw', handNo: 1, waitMs: 4000 });
  assert.equal(m.rejects.length, 1);
  assert.equal(m.rejects[0].error, 'Not your turn');
  assert.equal(m.pushes.length, 1);
  assert.equal(m.pushes[0].ok, false);
  assert.equal(m.pushes[0].status, 404);
});

test('summarize and overview: leaves, chat and optional rules', () => {
  const rules = { jokerA: true, jokerB: false, wrap: false, fivePairs: true };
  const entries = [
    { seq: 1, type: 'create', seat: 0, name: 'Ann', ok: true, at: 1000, players: 2, rules },
    { seq: 2, type: 'chat', seat: 0, name: 'Ann', ok: true, at: 2000, text: 'hi' },
    { seq: 3, type: 'leave', seat: 1, name: 'Bo', ok: true, at: 3000, handNo: null },
  ];
  const game = { code: 'abcd1234', names: ['Ann', null], subs: [null, null], state: null };
  const m = summarize(game, entries);
  assert.equal(m.leaves, 1);
  assert.equal(m.chats, 1);
  assert.equal(m.moves, 0);
  assert.deepEqual(m.rules, rules);

  const old = summarize({ ...game, code: 'old00001' }, [{ seq: 1, type: 'create', seat: 0, name: 'Ann', ok: true, at: 1 }]);
  assert.equal(old.rules, null);

  const t = overview([m, old]);
  assert.equal(t.leaves, 1);
  assert.equal(t.chats, 1);
  assert.deepEqual(t.rulesUse, { jokerA: 1, jokerB: 0, wrap: 0, fivePairs: 1 });
});

test('summarize: leave and chat entries are listed with their time and player', () => {
  const entries = [
    { seq: 1, type: 'create', seat: 0, name: 'Ann', ok: true, at: 1000 },
    { seq: 2, type: 'chat', seat: 0, name: 'Ann', ok: true, at: 2000, text: 'hi' },
    { seq: 3, type: 'leave', seat: 1, name: 'Bo', ok: true, at: 3000, handNo: 2 },
  ];
  const m = summarize({ code: 'abcd1234', names: ['Ann', 'Bo'], subs: [], state: null }, entries);
  assert.deepEqual(m.chatLog, [{ at: 2000, seat: 0, name: 'Ann', text: 'hi' }]);
  assert.deepEqual(m.leaveLog, [{ at: 3000, seat: 1, name: 'Bo', handNo: 2 }]);
  assert.equal(m.chats, 1);
  assert.equal(m.leaves, 1);
});
