// WebAuthn helpers (pure, no I/O): base64url, a minimal CBOR reader and DER-to-raw ECDSA signatures.

export const b64url = (data) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};


export const unb64 = (s) => {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(p + '='.repeat((4 - (p.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

export // Minimal CBOR reader: enough for the attestation object and COSE keys (ints, bytes, text, arrays, maps, simple values).
function cbor(buf) {
  let i = 0;
  const num = (info) => {
    if (info < 24) return info;
    if (info === 24) return buf[i++];
    if (info === 25) {
      i += 2;
      return (buf[i - 2] << 8) | buf[i - 1];
    }
    if (info === 26) {
      i += 4;
      return ((buf[i - 4] << 24) >>> 0) + (buf[i - 3] << 16) + (buf[i - 2] << 8) + buf[i - 1];
    }
    throw new Error('cbor: unsupported length');
  };
  const item = () => {
    const ib = buf[i++];
    const major = ib >> 5;
    const info = ib & 31;
    if (major === 0) return num(info);
    if (major === 1) return -1 - num(info);
    if (major === 2 || major === 3) {
      const n = num(info);
      const bytes = buf.slice(i, i + n);
      i += n;
      return major === 2 ? bytes : new TextDecoder().decode(bytes);
    }
    if (major === 4) return Array.from({ length: num(info) }, () => item());
    if (major === 5) {
      const map = new Map();
      for (let n = num(info); n > 0; n--) map.set(item(), item());
      return map;
    }
    if (major === 7 && info === 20) return false;
    if (major === 7 && info === 21) return true;
    if (major === 7 && info === 22) return null;
    throw new Error('cbor: unsupported item');
  };
  return item();
}


export // ECDSA signatures from WebAuthn are DER; WebCrypto wants the raw r || s.
function derToRaw(der) {
  let p = 2;
  const int = () => {
    const n = der[p + 1];
    let v = der.slice(p + 2, p + 2 + n);
    p += 2 + n;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  if (der[0] !== 0x30) throw new HttpError(401, 'Bad sign-in');
  const r = int();
  const s = int();
  return new Uint8Array([...r, ...s]);
}

