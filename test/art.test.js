import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('every card and the joker has its artwork', () => {
  const names = ['JK', ...['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].flatMap((r) => [...'SHDC'].map((s) => r + s))];
  for (const n of names) assert.match(readFileSync(new URL(`../public/art/${n}.svg`, import.meta.url), 'utf8'), /^<svg /, n);
});

test('number cards: the right number of pips, none touching, all clear of the corners', () => {
  for (const suit of 'SHDC')
    for (let rank = 2; rank <= 10; rank++) {
      const svg = readFileSync(new URL(`../public/art/${rank}${suit}.svg`, import.meta.url), 'utf8');
      const boxes = [...svg.matchAll(/translate\(([\d.]+) ([\d.]+)\)(?: rotate\(180\))? scale\(([\d.]+) ([\d.]+)\)/g)].map((m) => m.slice(1).map(Number));
      assert.equal(boxes.length, rank, `${rank}${suit}`);
      for (const [i, [x, y, w, h]] of boxes.entries()) {
        assert.ok(x - w >= 32 && x + w <= 60 && y - h >= 0 && y + h <= 132, `${rank}${suit} pip ${i} is outside the middle`);
        for (const [x2, y2, w2, h2] of boxes.slice(i + 1))
          assert.ok(Math.abs(x - x2) >= w + w2 + 1 || Math.abs(y - y2) >= h + h2 + 1, `${rank}${suit} pips touch`);
      }
    }
});
