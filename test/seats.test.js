import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenHash, newSeatCode } from '../src/seats.js';

test('tokenHash: stable hex SHA-256, differs per token', async () => {
  const a = await tokenHash('abc');
  assert.equal(a, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'); // SHA-256 of "abc"
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await tokenHash('abc'));
  assert.notEqual(a, await tokenHash('abd'));
});

test('newSeatCode: 12 unambiguous characters, unique', () => {
  const codes = new Set();
  for (let i = 0; i < 200; i++) {
    const c = newSeatCode();
    assert.match(c, /^[abcdefghjkmnpqrstuvwxyz23456789]{12}$/);
    codes.add(c);
  }
  assert.equal(codes.size, 200);
});
