// WebAuthn helpers: CBOR reading, DER-to-raw signatures, and a simulated passkey sign-in checked end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cbor, derToRaw, b64url, unb64 } from '../src/webauthn.js';

const bytes = (...xs) => new Uint8Array(xs);

test('cbor reads ints, negative ints, byte and text strings, arrays and maps', () => {
  assert.equal(cbor(bytes(0x01)), 1);
  assert.equal(cbor(bytes(0x19, 0x01, 0x00)), 256);
  assert.equal(cbor(bytes(0x20)), -1);
  assert.equal(cbor(bytes(0x63, 0x61, 0x62, 0x63)), 'abc');
  assert.deepEqual(cbor(bytes(0x43, 1, 2, 3)), bytes(1, 2, 3));
  assert.deepEqual(cbor(bytes(0x82, 0x01, 0x02)), [1, 2]);
  const m = cbor(bytes(0xa2, 0x01, 0x02, 0x21, 0x41, 0x07));
  assert.equal(m.get(1), 2);
  assert.deepEqual(m.get(-2), bytes(7));
  assert.equal(cbor(bytes(0xf5)), true);
});

test('derToRaw turns a DER ECDSA signature into r || s, padded to 32 bytes each', () => {
  const r = new Uint8Array(32).fill(0x11);
  r[0] = 0x80; // high bit set, so DER adds a leading zero
  const s = new Uint8Array(32);
  s[31] = 5; // short value, must be left padded
  const encInt = (v) => {
    let b = [...v];
    while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.slice(1);
    if (b[0] & 0x80) b = [0, ...b];
    return [0x02, b.length, ...b];
  };
  const inner = [...encInt(r), ...encInt(s)];
  const der = new Uint8Array([0x30, inner.length, ...inner]);
  assert.deepEqual(derToRaw(der), new Uint8Array([...r, ...s]));
});

test('a simulated passkey sign-in verifies: authenticator data plus client data, ES256', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bukharo.example')));
  const authData = new Uint8Array([...rpIdHash, 0x01, 0, 0, 0, 7]); // UP flag, counter 7
  const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: 'abc', origin: 'https://bukharo.example' }));
  const cdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
  const signed = new Uint8Array([...authData, ...cdHash]);
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed)); // raw r || s
  // Encode as DER the way an authenticator would, then read it back.
  const encInt = (v) => {
    let b = [...v];
    while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.slice(1);
    if (b[0] & 0x80) b = [0, ...b];
    return [0x02, b.length, ...b];
  };
  const inner = [...encInt(raw.slice(0, 32)), ...encInt(raw.slice(32))];
  const der = new Uint8Array([0x30, inner.length, ...inner]);

  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(der), signed);
  assert.equal(ok, true);
  // A changed challenge in the client data breaks the signature.
  const tampered = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('other')));
  const bad = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(der), new Uint8Array([...authData, ...tampered]));
  assert.equal(bad, false);
  // base64url round trip, as the client sends it
  assert.deepEqual(unb64(b64url(authData)), authData);
});
