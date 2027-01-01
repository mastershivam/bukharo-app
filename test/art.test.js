import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('every court card and the JK joker has its artwork', () => {
  const names = ['JK', ...[...'JQK'].flatMap((r) => [...'SHDC'].map((s) => r + s))];
  for (const n of names) assert.match(readFileSync(new URL(`../public/art/${n}.svg`, import.meta.url), 'utf8'), /^<svg /, n);
});
