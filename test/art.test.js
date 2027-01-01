import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('every card and the joker has its artwork', () => {
  const names = ['JK', ...['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].flatMap((r) => [...'SHDC'].map((s) => r + s))];
  for (const n of names) assert.match(readFileSync(new URL(`../public/art/${n}.svg`, import.meta.url), 'utf8'), /^<svg /, n);
});
