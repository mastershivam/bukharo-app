// Pure helpers for table chat. The Game object stores the list and writes each message to the log.

export const CHAT_MAX_CHARS = 200;
export const CHAT_KEEP = 50;

// Trims the text and returns it, or throws when it is empty or too long.
export function cleanChat(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!t || t.length > CHAT_MAX_CHARS) throw new Error(`Message must be 1-${CHAT_MAX_CHARS} characters`);
  return t;
}

// Keeps only the newest CHAT_KEEP messages.
export const appendChat = (chat, msg) => [...chat, msg].slice(-CHAT_KEEP);
