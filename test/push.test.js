import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptPayload, unb64 } from '../src/push.js';

const b64url = (u8) => Buffer.from(u8).toString('base64url');

// Receiver side of RFC 8291, written separately from the sender so the round trip checks both.
async function decrypt(body, uaPriv, uaPubRaw, auth) {
  const u8 = (x) => new Uint8Array(x);
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = u8(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, uaPriv, 256));
  const hkdf = async (s, ikm, info, len) => {
    const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return u8(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, k, len * 8));
  };
  const enc = new TextEncoder();
  const cat = (...a) => Buffer.concat(a.map((x) => Buffer.from(x)));
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), uaPubRaw, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const padded = u8(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ct));
  assert.equal(padded[padded.length - 1], 2); // last-record delimiter
  return new TextDecoder().decode(padded.slice(0, -1));
}

test('a turn payload round-trips through the device-side decryption', async () => {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const body = await encryptPayload('{"turn":true}', b64url(uaPubRaw), b64url(auth));
  assert.equal(await decrypt(body, ua.privateKey, uaPubRaw, auth), '{"turn":true}');
});

test('unb64 accepts base64url with or without padding', () => {
  assert.deepEqual([...unb64('-_8')], [251, 255]);
  assert.deepEqual([...unb64('-_8=')], [251, 255]);
});
