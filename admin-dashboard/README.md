# Shree Consultancy — Admin Dashboard

A separate Next.js app, deployed independently to `admins.shreeconsultancy.tech`.
The public site never contains any of this code, at build time or runtime —
it's a different deployment entirely.

**This is a static export.** `next build` emits plain HTML/CSS/JS to
`out/`; every page renders in the browser and fetches its own data from
the API Worker (see `/api`). There is no Node server here, which is why
there's no longer a proxy layer, no `SESSION_SECRET` and no
server-to-server API key in this folder — the only thing it needs to know
is where the API is.

## Setup
```
npm install
cp .env.local.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:8787
npm run dev                        # runs on :3001 by default
```

This needs the API Worker running too (`cd ../api && npm run dev`) — every
tab, and login itself, reads through it. Admin accounts are created there:
see `/api/README.md`.

Sign in at `/login` with the email and password you just created.

## Tabs
- **Pipeline** (`/dashboard`) — Kanban board. Drag cards between stages,
  toggle **blocked**, click a card for its detail drawer. The stats strip
  above the board is computed from live data fetched from the API.
- **Project detail drawer** — ledger entries persist via the API. The
  **Document Engine** still generates PDFs client-side via `jspdf`;
  marking a document generated is saved server-side, and generating the
  Final Invoice creates a real invoice record that shows up on the
  Invoices tab. **Send to Client** sends a real email via the API
  (Resend) — the recipient defaults to the project's contact email if it
  has one (leads from the intake form do; manually-created or
  tender-converted projects don't, so you'll need to fill it in), and can
  optionally attach whichever PDF was just generated in this session.
- **Tender Inbox** (`/tenders`) — **Convert** creates a project and marks
  the tender converted, both in one transaction.
- **Invoices** (`/invoices`) — **Mark paid** persists. Reminder counts
  come from the dunning service.
- **Team** (`/team`) — read-only.

## How auth works

The browser calls the API Worker directly, with an httpOnly, HMAC-signed
`admin_session` cookie the Worker sets at login. The cookie is scoped to
the API's own hostname — this app never reads it, and couldn't: it's
httpOnly, which is the point. A bundle-level XSS can make requests while
the user is signed in, but it cannot steal the session and use it later.

Because the dashboard and the API sit on different hostnames, the cookie
is `SameSite=None`, so same-site-ness isn't what blocks a cross-site
request. Two things do, both in the Worker: an explicit CORS allowlist
(which is why `ADMIN_URL` there has to match this app's real origin), and
a CSRF check on the one request type CORS doesn't preflight — the
multipart file upload.

**What changed when this became a static export:** Next middleware used to
turn away unauthenticated requests before any HTML was served. There's no
server left to do that, so `app/(protected)/layout.jsx` checks the session
on mount instead and bounces to `/login` if there isn't one. That's a
routing affordance, not access control — the shell markup is public, it
contains no client data, and every request for actual data is refused by
the Worker without a valid session.

## How the pieces fit together
- `lib/api.js` — the single place the API's URL and `credentials:
  'include'` live. A 401 outside `/auth` means the session expired, and
  this is where that turns into a bounce to `/login`.
- `lib/useResource.js` — loads one collection on mount, and hands back the
  setter the tabs need for optimistic updates. This replaced the server
  components that used to fetch and pass rows down as props.
- `app/(protected)/layout.jsx` — the session check and the app shell.
- `components/RoleContext.jsx` — shares the signed-in role with the tree
  so write controls can be hidden from a viewer.

## What's still a placeholder, on purpose

1. **No self-service password reset.** Passwords are set and reset with
   `npm run hash-password` in `/api` plus one `d1 execute`.
2. **The Team tab is read-only.** It's the org chart, separate from
   dashboard logins; editing it means adding write routes.
3. **No optimistic-update reconciliation on reload.** A failed write rolls
   the row back and says so, which is enough, but two people editing the
   same project at once will overwrite each other last-write-wins.

## Deploying
Nothing to do by hand: pushing to `main` builds `out/` and uploads it to
the `shree-consultancy-admin` Worker. See
[../DEPLOYMENT.md](../DEPLOYMENT.md). `NEXT_PUBLIC_API_URL` is a GitHub
Actions **variable**, because a static export bakes it into the bundle at
build time.

## Theming

Light and dark, with light as the default (the client asked for a
light-first UI). The switch is the sun/moon control in the top bar.

Mechanically: every colour resolves to a CSS variable defined in
`app/globals.css`, which `tailwind.config.js` exposes as semantic tokens
(`bg`, `surface`, `fg`, `accent`, `warn`). Because the variables hold bare
`R G B` triplets wrapped in `rgb(... / <alpha-value>)`, opacity modifiers
keep working — `text-fg/60` is correct in both themes, and no component
needs a `dark:` variant anywhere.

`lib/theme.js` holds the storage key and the inline script that sets
`data-theme` on `<html>` before first paint. That script is what stops a
dark-mode user seeing a white flash on every navigation; it has to stay
inline and synchronous in `app/layout.jsx`.

To make the theme follow the OS setting instead of defaulting to light,
change `DEFAULT_THEME` in `lib/theme.js` to `'system'`.

## Roles

The signed-in user's role rides in the session cookie and is shared with
client components through `components/RoleContext.jsx`. A `viewer` sees
every tab but no write controls, and the top bar shows a "read-only" badge
so the missing buttons are explained rather than confusing.

This is presentation only. The real enforcement is in the API Worker (see
`api/README.md`), which rejects writes from viewers regardless of what the
UI renders.
