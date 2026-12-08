# Shree Consultancy — API

One Cloudflare Worker, built with [Hono](https://hono.dev), that owns all
the data. It replaced an Express service in front of Postgres, plus a
per-route proxy layer that used to live inside `admin-dashboard`.

| Was | Is now |
|---|---|
| Express on a long-lived Node host (~$5/mo) | A Worker (free to 100k requests/day) |
| Postgres + Prisma | D1 (SQLite at the edge), raw SQL |
| S3 SDK + presigned URLs | R2 bound directly to the Worker |
| bcryptjs | PBKDF2 via the runtime's native Web Crypto |
| In-memory rate-limit counters | Cloudflare's rate limiter |
| `x-api-key` from the dashboard's server | Nothing — the browser calls this directly |

That last row is the one that changed the shape of the app. The dashboard
is a static client-rendered bundle now, so there is no server of its own
in front of it, and therefore no server-to-server hop to protect. The
session cookie this Worker sets at login is the only credential, and this
Worker checks it on every request.

## Routes

| Route | Who calls it | How it is authorised |
|---|---|---|
| `GET /health` | anyone | — |
| `POST /leads` | the public site's intake form | CORS + rate limit |
| `POST /auth/login`, `/auth/logout`, `GET /auth/me` | the dashboard | the signed cookie (login: rate limited) |
| `/projects`, `/tenders`, `/invoices`, `/team`, `/dispatch` | the dashboard | the signed cookie; writes need `role = 'admin'` |
| `GET /files/raw?t=…` | a browser or Resend, following a link | the signed, expiring token in the URL |
| `/automation/*` | the scraper and dunning jobs | `x-automation-token` |

Read-only accounts are enforced in the one `session` middleware in
`src/index.js`: reads always pass, writes need `role = 'admin'`. The
dashboard hides write controls from a viewer, but that is a courtesy —
this is the check that matters.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars        # fill in SESSION_SECRET at least
npm run migrate:local                 # creates the local SQLite database
npm run dev                           # http://localhost:8787
```

`wrangler dev` runs D1 and R2 locally — no Docker, no Postgres, nothing to
install. The local database lives under `.wrangler/` and is gitignored.

Create a login (this prints SQL; it never touches a database itself, so
the password stays out of your shell history):

```bash
npm run hash-password -- you@example.com admin "Your Name"
# paste the printed statement into:
npx wrangler d1 execute shree-consultancy --local --command "<sql>"
```

Pass `viewer` instead of `admin` for a read-only account. Re-running it
for an existing email resets that password.

## Tests

```bash
npm test
```

Covers the pure logic that is painful to get wrong: object-key
sanitisation, the signed-token primitive behind both the session cookie
and every download link, and password hashing. No database, no network,
no Workers runtime needed.

## Schema changes

Add a numbered file to `migrations/` — never edit one that has already
been applied:

```bash
# migrations/0002_whatever.sql
npm run migrate:local       # try it locally first
npm run migrate:remote      # or just push: the deploy workflow applies it
```

D1 records which migrations have run, so applying them repeatedly is a
no-op.

## Notes

- **D1 has no boolean type.** `blocked`, `proposalGenerated` and
  `invoiceGenerated` are stored as 0/1 and converted back at the edge of
  each handler, so nothing downstream knows.
- **Dates are ISO-8601 strings**, which sort correctly as text — that is
  why `ORDER BY deadline` and `ORDER BY dueDate` still work.
- **`batch()` is a transaction.** Converting a tender uses it, so a tender
  can never end up marked converted without the project that justifies it.
- **R2 has no presigned URLs** through the Worker binding. `/files/raw`
  plus a signed, expiring token is the equivalent: it names one object,
  cannot be edited, and stops working after an hour. The bucket itself
  stays private.
