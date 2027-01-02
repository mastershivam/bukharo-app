import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPrefs } from '../src/prefs.js';

test('keeps integer card ids in order, drops junk and duplicates', () => {
  const p = cleanPrefs({ hand: 3, order: [5, 2, 5, 'x', 7.5], staged: [[1, 2], [], ['a'], [9]] }, 100);
  assert.deepEqual(p, { at: 100, hand: 3, order: [5, 2], staged: [[1, 2], [9]] });
});

test('bad input gives an empty, valid record', () => {
  assert.deepEqual(cleanPrefs(null, 1), { at: 1, hand: null, order: [], staged: [] });
  assert.deepEqual(cleanPrefs({ order: 'nope', staged: 'nope' }, 1), { at: 1, hand: null, order: [], staged: [] });
});
