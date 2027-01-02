// Seat tokens: each seat has a secret kept on the player's device. The server keeps only its SHA-256 hash.
const SEAT_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes (i, l, o, 0, 1)

export const tokenHash = async (token) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token))))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

// A code the game creator gives to a player on another device.
export function newSeatCode(length = 12) {
  let out = '';
  while (out.length < length) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 240) out += SEAT_ALPHABET[b % 30]; // 240 = 30 * 8, avoids modulo bias
  }
  return out;
}
