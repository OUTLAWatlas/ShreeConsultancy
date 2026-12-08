// Signed tokens and password hashing, both on the Web Crypto API that the
// Workers runtime provides natively.
//
// Password hashing is PBKDF2-SHA256 rather than bcrypt on purpose: bcryptjs
// is pure JS and burns far more Worker CPU time per login than the native
// crypto.subtle path, which the runtime runs outside the JS budget.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 100_000;

function toBase64Url(bytes) {
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/* ------------------------------------------------------------------ *
 * Signed tokens
 *
 * One HMAC-signed `payload.signature` format backs two things: the admin
 * session cookie, and the short-lived URL that lets a browser (or Resend,
 * fetching an email attachment) pull one file out of the private R2
 * bucket without a session.
 *
 * Both are signed with the same secret, so `type` is not decoration — it
 * is what stops one being replayed as the other. Without it, anyone
 * holding a file-download link could send it as their session cookie and
 * read every project, invoice and team row: it verifies, it hasn't
 * expired, and nothing else distinguishes it. It's a required argument on
 * both sides so it can't be forgotten at a call site.
 * ------------------------------------------------------------------ */

async function hmacKey(secret) {
  if (!secret) throw new Error('SESSION_SECRET is not set.');
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signToken(secret, type, payload, ttlMs) {
  const value = toBase64Url(
    encoder.encode(JSON.stringify({ ...payload, typ: type, exp: Date.now() + ttlMs }))
  );
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(value));
  return `${value}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifyToken(secret, type, token) {
  if (!token) return null;
  const [value, signature] = token.split('.');
  if (!value || !signature) return null;

  let valid;
  try {
    valid = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      fromBase64Url(signature),
      encoder.encode(value)
    );
  } catch {
    return null; // malformed base64 in the signature
  }
  if (!valid) return null;

  try {
    const payload = JSON.parse(decoder.decode(fromBase64Url(value)));
    if (payload.typ !== type) return null;
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Passwords
 * ------------------------------------------------------------------ */

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

// Constant-time on the hash comparison, so a wrong password can't be
// narrowed down byte by byte from response timing.
export async function verifyPassword(password, stored) {
  const [scheme, iterations, salt, hash] = String(stored).split('$');
  if (scheme !== 'pbkdf2' || !iterations || !salt || !hash) return false;

  const expected = fromBase64Url(hash);
  const actual = await derive(password, fromBase64Url(salt), Number(iterations));
  if (expected.length !== actual.length) return false;

  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected[i] ^ actual[i];
  return diff === 0;
}
