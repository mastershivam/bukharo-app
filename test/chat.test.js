import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanChat, appendChat, CHAT_KEEP } from '../src/chat.js';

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
