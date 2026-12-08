# Shree Consultancy — Repo Structure

Everything runs on Cloudflare. Three deployable pieces plus two scheduled
scripts:

```
shree-consultancy/
  public-site/           → shreeconsultancy.tech        (static export, Workers assets)
  admin-dashboard/       → admins.shreeconsultancy.tech (static export, Workers assets)
  api/                   → api.shreeconsultancy.tech    (Hono Worker + D1 + R2)
  automations/
    tender-scraper/      → standalone script, nightly cron on GitHub Actions
    dunning/             → standalone script, daily cron on GitHub Actions
```

**Running cost: $0/month plus the domain**, at this app's volume. See
[DEPLOYMENT.md](./DEPLOYMENT.md).

## How it fits together

Both frontends are **static exports** — `next build` emits plain
HTML/CSS/JS, every page renders in the browser, and Cloudflare serves the
files as static assets. Static asset requests don't invoke a Worker, so
the two sites cost nothing to serve however much they're read.

That means neither site has a server of its own, so `api` is the only
thing that holds data or secrets. All three callers reach it over HTTPS,
each with its own credential:

- **admin-dashboard → api**: the browser calls `api` directly with an
  httpOnly, HMAC-signed session cookie that `api` issued at login. There
  used to be a Next.js server in the middle holding a server-to-server
  API key; with no server left, that hop and its key are gone.
- **public-site → api**: the intake form POSTs a lead straight to the
  public `/leads` route (CORS-scoped to the site's origin, rate-limited).
- **tender-scraper / dunning → api**: a separate shared secret,
  `x-automation-token`, so it can be rotated independently of anything
  else.

The public site's JS bundle contains no admin code whatsoever — they are
separate builds and separate deployments.

## Local development

```bash
cd api && npm install
cp .dev.vars.example .dev.vars          # see api/README.md for each value
npm run migrate:local                   # local SQLite, no Docker needed
npm run hash-password -- you@example.com admin "Your Name"
# paste the SQL it prints:
npx wrangler d1 execute shree-consultancy --local --command "<sql>"
npm run dev                             # localhost:8787

cd ../admin-dashboard && npm install
cp .env.local.example .env.local        # NEXT_PUBLIC_API_URL=http://localhost:8787
npm run dev                             # localhost:3001

cd ../public-site && npm install
cp .env.local.example .env.local        # NEXT_PUBLIC_API_URL=http://localhost:8787
npm run dev                             # localhost:3000

cd ../automations/tender-scraper && npm install && npx playwright install chromium
cp .env.example .env                    # BACKEND_URL=http://localhost:8787, same AUTOMATION_TOKEN
npm start                               # run manually, or on a cron

cd ../dunning && npm install
cp .env.example .env
npm start
```

`next dev` still runs a dev server locally — that's just the dev
experience. `next build` is what produces the static `out/` directory
that actually gets deployed.

## Deployment

**Every push to `main` deploys itself** — `.github/workflows/deploy.yml`
tests the Worker, applies any new D1 migration, deploys the Worker, then
builds and deploys both sites. Nothing is uploaded by hand.

Full first-time setup, including the Cloudflare resources and the four
secrets: **[DEPLOYMENT.md](./DEPLOYMENT.md)**.

See each folder's own README for the details specific to that piece.
