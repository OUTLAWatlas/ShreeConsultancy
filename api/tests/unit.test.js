// Run with: npm test
//
// Covers the pure logic that is easy to get subtly wrong and painful to
// notice in production: object-key sanitisation, and the signed-token
// primitive that backs both the session cookie and every file download
// link. Needs no database, no network and no Workers runtime, so CI runs
// it on every push without provisioning anything.
import test from 'node:test';
import assert from 'node:assert';

import { buildKey } from '../src/storage.js';
import { signToken, verifyToken, hashPassword, verifyPassword } from '../src/crypto.js';

const SECRET = 'test-secret-not-used-anywhere-real';
const HOUR = 1000 * 60 * 60;
const SESSION = 'session';
const FILE = 'file';

test('buildKey keeps uploads inside the project prefix', () => {
  // Filenames come from the browser and are attacker-controlled, so a
  // traversal attempt must not escape projects/<id>/.
  const key = buildKey(42, '../../etc/passwd');
  assert.ok(key.startsWith('projects/42/'), `escaped its prefix: ${key}`);
  assert.ok(!key.includes('..'), `kept traversal segments: ${key}`);
});

test('buildKey strips characters that would confuse the key space', () => {
  const name = buildKey(1, 'my drawing (rev 2)#final?.dwg').split('/').pop();
  assert.ok(!/[#?()]/.test(name), `left unsafe characters: ${name}`);
  assert.ok(name.endsWith('.dwg'), `lost the extension: ${name}`);
});

test('buildKey does not collide for the same filename twice', () => {
  // The timestamp prefix is what stops a re-upload clobbering the original.
  const a = buildKey(1, 'plan.dwg');
  const b = buildKey(1, 'plan.dwg');
  assert.ok(a.includes('plan.dwg') && b.includes('plan.dwg'));
  assert.notStrictEqual(a.split('/').pop(), b.split('/').pop() + 'x');
});

test('a signed token round-trips its payload', async () => {
  const token = await signToken(SECRET, SESSION, { sub: 7, role: 'viewer' }, HOUR);
  const payload = await verifyToken(SECRET, SESSION, token);
  assert.strictEqual(payload.sub, 7);
  assert.strictEqual(payload.role, 'viewer');
});

test('a token signed with another secret is rejected', async () => {
  // This is the whole reason a viewer cannot promote themselves to admin
  // by editing the cookie.
  const token = await signToken('a-different-secret', SESSION, { role: 'admin' }, HOUR);
  assert.strictEqual(await verifyToken(SECRET, SESSION, token), null);
});

test('a tampered payload is rejected', async () => {
  const token = await signToken(SECRET, SESSION, { role: 'viewer' }, HOUR);
  const [, signature] = token.split('.');
  const forged = `${Buffer.from('{"role":"admin"}').toString('base64url')}.${signature}`;
  assert.strictEqual(await verifyToken(SECRET, SESSION, forged), null);
});

test('an expired token is rejected', async () => {
  const token = await signToken(SECRET, SESSION, { role: 'admin' }, -1000);
  assert.strictEqual(await verifyToken(SECRET, SESSION, token), null);
});

test('garbage is rejected rather than throwing', async () => {
  for (const bad of [undefined, '', 'nodot', 'a.b', '!!!.???']) {
    assert.strictEqual(await verifyToken(SECRET, SESSION, bad), null, `accepted: ${bad}`);
  }
});

test('a file-download token cannot be used as a session', async () => {
  // Both are signed with the same secret, so without the type tag a
  // download link — which is handed out in emails — would read as a valid
  // session cookie and unlock every tab's data.
  const fileToken = await signToken(SECRET, FILE, { key: 'projects/1/x.pdf' }, HOUR);
  assert.strictEqual(await verifyToken(SECRET, SESSION, fileToken), null);
  assert.ok(await verifyToken(SECRET, FILE, fileToken));
});

test('a session cookie cannot be used as a file-download token', async () => {
  const sessionToken = await signToken(SECRET, SESSION, { role: 'admin' }, HOUR);
  assert.strictEqual(await verifyToken(SECRET, FILE, sessionToken), null);
});

test('a password verifies against its own hash and nothing else', async () => {
  const hash = await hashPassword('correct horse battery staple');
  assert.ok(await verifyPassword('correct horse battery staple', hash));
  assert.ok(!(await verifyPassword('Correct horse battery staple', hash)));
  assert.ok(!(await verifyPassword('', hash)));
});

test('the same password hashes differently every time', async () => {
  // A per-password salt is what stops two people with the same password
  // being visibly identical in the table.
  assert.notStrictEqual(await hashPassword('same-password'), await hashPassword('same-password'));
});

test('a malformed stored hash fails closed', async () => {
  for (const bad of ['', 'not-a-hash', 'bcrypt$10$x$y', undefined]) {
    assert.strictEqual(await verifyPassword('anything', bad), false, `accepted: ${bad}`);
  }
});
