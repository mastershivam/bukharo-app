import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE_MS, markSeen, markAway, isOpen } from '../src/presence.js';

test('a device is open for ACTIVE_MS after its last poll', () => {
  const seen = new Map();
  markSeen(seen, 'https://fcm.googleapis.com/a', 1000);
  assert.equal(isOpen(seen, 'https://fcm.googleapis.com/a', 1000 + ACTIVE_MS - 1), true);
  assert.equal(isOpen(seen, 'https://fcm.googleapis.com/a', 1000 + ACTIVE_MS), false);
});

test('going away clears the mark at once', () => {
  const seen = new Map();
  markSeen(seen, 'https://fcm.googleapis.com/a', 1000);
  markAway(seen, 'https://fcm.googleapis.com/a');
  assert.equal(isOpen(seen, 'https://fcm.googleapis.com/a', 1001), false);
});

test('presence is per device: another device under the same player is not open', () => {
  const seen = new Map();
  markSeen(seen, 'https://laptop.example/x', 1000);
  assert.equal(isOpen(seen, 'https://phone.example/y', 1001), false);
});

test('no endpoint, or an endpoint never seen, is not open', () => {
  const seen = new Map();
  assert.equal(isOpen(seen, null, 0), false);
  assert.equal(isOpen(seen, undefined, 0), false);
  assert.equal(isOpen(seen, 'https://x.example/', 0), false);
});

test('markSeen ignores missing or oversized endpoints', () => {
  const seen = new Map();
  markSeen(seen, null, 5);
  markSeen(seen, '', 5);
  markSeen(seen, 'x'.repeat(3000), 5);
  assert.equal(seen.size, 0);
});
