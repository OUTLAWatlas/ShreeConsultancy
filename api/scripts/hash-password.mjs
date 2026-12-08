// Creates (or resets) a dashboard login.
//
// Prints the SQL to run — it never touches the database itself, so the same
// output works against a local D1 and a remote one, and the password never
// goes near a shell history file or a wrangler argument.
//
//   npm run hash-password -- someone@example.com admin "Their Name"
//
// then paste the printed statement into:
//   npx wrangler d1 execute shree-consultancy --remote --command "<sql>"
//
// Run with --local instead of --remote for the dev database.
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../src/crypto.js';

const [email, role = 'admin', name = null] = process.argv.slice(2);

if (!email) {
  console.error('Usage: npm run hash-password -- <email> [admin|viewer] [name]');
  process.exit(1);
}
if (role !== 'admin' && role !== 'viewer') {
  console.error(`Unknown role "${role}" — use admin or viewer.`);
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stderr });
const password = await rl.question(`Password for ${email}: `);
rl.close();

if (password.length < 12) {
  console.error('Use at least 12 characters.');
  process.exit(1);
}

const hash = await hashPassword(password);
const quote = (v) => (v === null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

console.log(
  `INSERT INTO AdminUser (email, passwordHash, name, role, createdAt) ` +
    `VALUES (${quote(email.toLowerCase())}, ${quote(hash)}, ${quote(name)}, ${quote(role)}, ${quote(new Date().toISOString())}) ` +
    `ON CONFLICT(email) DO UPDATE SET passwordHash = excluded.passwordHash, role = excluded.role;`
);
