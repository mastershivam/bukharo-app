import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanChat, appendChat, chatFresh, CHAT_KEEP, CHAT_TTL_MS } from '../src/chat.js';

test('trims chat text and refuses empty or over-long messages', () => {
  assert.equal(cleanChat('  hi  '), 'hi');
  assert.throws(() => cleanChat('   '));
  assert.throws(() => cleanChat(undefined));
  assert.throws(() => cleanChat('x'.repeat(201)));
  assert.equal(cleanChat('x'.repeat(200)).length, 200);
});

test('keeps only the newest 50 chat messages', () => {
  let chat = [];
  for (let i = 1; i <= CHAT_KEEP + 5; i++) chat = appendChat(chat, { id: i });
  assert.equal(chat.length, CHAT_KEEP);
  assert.equal(chat[0].id, 6);
  assert.equal(chat.at(-1).id, CHAT_KEEP + 5);
});

test('chat older than 30 days is dropped; younger messages stay', () => {
  const now = 1_000_000_000_000;
  const list = [
    { id: 1, at: now - CHAT_TTL_MS - 1 },
    { id: 2, at: now - CHAT_TTL_MS + 60_000 },
    { id: 3, at: now },
  ];
  assert.deepEqual(chatFresh(list, now).map((m) => m.id), [2, 3]);
});
