// Prints a new VAPID key pair. Keys go to stdout only; nothing is written to disk.
// Set them as Worker secrets: npx wrangler secret put VAPID_PUBLIC_KEY / VAPID_PRIVATE_JWK
import { webcrypto } from 'node:crypto';

const { subtle } = webcrypto;
const { publicKey, privateKey } = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);

const raw = Buffer.from(await subtle.exportKey('raw', publicKey)); // 0x04 || x || y, uncompressed P-256 point
const jwk = await subtle.exportKey('jwk', privateKey);

console.log(`VAPID_PUBLIC_KEY=${raw.toString('base64url')}`);
console.log(`VAPID_PRIVATE_JWK=${JSON.stringify(jwk)}`);
