# Deployment

Everything runs on Cloudflare, and every push to `main` deploys itself.

| Piece | What it is | Goes to | Cost |
|---|---|---|---|
| `api` | Hono Worker, owns D1 + R2 | Cloudflare Workers | free |
| `public-site` | Static export, client-rendered | Workers static assets | free |
| `admin-dashboard` | Static export, client-rendered | Workers static assets | free |
| `automations/*` | Two scheduled scripts | GitHub Actions | free |

Plus Resend for email (free to 3,000/mo) and the domain (~$10/year).

**Do steps 1–5 once, by hand. After that you never deploy again — you
push.** The order matters: the Cloudflare resources have to exist before
the first deploy can bind to them.

---

## 0. Before you start

```bash
npm install -g wrangler     # or use npx wrangler everywhere below
wrangler login              # opens a browser, authorises this machine
```

Generate the two shared secrets now and keep them somewhere safe:

```bash
openssl rand -hex 32   # SESSION_SECRET    (the Worker only)
openssl rand -hex 32   # AUTOMATION_TOKEN  (the Worker + GitHub Actions)
```

On Windows, `openssl` is on Git Bash's PATH but not PowerShell's. The
PowerShell equivalent, run twice:

```powershell
[Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
```

`AUTOMATION_TOKEN` has to match in both places or the nightly jobs 401.

---

## 1. Domain

`shreeconsultancy.tech` is already on this Cloudflare account, so its DNS
is Cloudflare's and there is nothing to transfer. If you ever move to
another domain, buying it at **Cloudflare Registrar** (dash.cloudflare.com
→ Domain Registration) keeps that true — it sells at cost with no renewal
markup.

Nothing to configure here. Each Worker claims its own hostname on deploy
(see step 5), and Cloudflare writes the DNS record itself:

| Subdomain | Worker |
|---|---|
| `shreeconsultancy.tech` | `shree-consultancy-site` |
| `admins.shreeconsultancy.tech` | `shree-consultancy-admin` |
| `api.shreeconsultancy.tech` | `shree-consultancy-api` |

---

## 2. Database and file storage

```bash
cd api
wrangler d1 create shree-consultancy
wrangler r2 bucket create shree-consultancy-files
```

`d1 create` prints a `database_id`. **Paste it into `api/wrangler.toml`**
over `REPLACE_WITH_D1_DATABASE_ID` and commit that — it's an identifier,
not a secret.

R2 asks for a payment method the first time even though this stays inside
the free 10GB. There are no R2 API tokens to create and no bucket CORS to
configure: the bucket is bound to the Worker directly, and the browser
never talks to it. Downloads go through a short-lived signed link from the
Worker, so the bucket stays private.

Then create the tables:

```bash
wrangler d1 migrations apply shree-consultancy --remote
```

---

## 3. Email (Resend)

1. Sign up at resend.com and add `shreeconsultancy.tech` as a domain.
2. It gives you DKIM/SPF records — add them in Cloudflare DNS.
3. Wait for verification, then create an API key.

Until the domain is verified you can only send to your own address, which
is enough to test with.

---

## 4. The Worker's secrets

From `api/`:

```bash
wrangler secret put SESSION_SECRET      # the one you generated
wrangler secret put AUTOMATION_TOKEN    # the one you generated
wrangler secret put RESEND_API_KEY
wrangler secret put EMAIL_FROM          # e.g. Shree Consultancy <billing@shreeconsultancy.tech>
```

These live only in Cloudflare — never in the repo, never in a build.

The two public URLs the Worker needs are in `api/wrangler.toml` under
`[vars]`, because they aren't secret. They are the **CORS allowlist and
the CSRF check**: if `ADMIN_URL` doesn't exactly match the dashboard's
real origin, every tab comes back empty.

Deploy it once by hand so the subdomains in step 5 have something to
attach to:

```bash
wrangler deploy
curl https://shree-consultancy-api.<your-subdomain>.workers.dev/health
```

---

## 5. Automatic deploys, and the domains

**Settings → Secrets and variables → Actions**, on this repo.

Secrets:

| Secret | Where to get it |
|---|---|
| `CLOUDFLARE_API_TOKEN` | dash.cloudflare.com → My Profile → API Tokens → **Create Token** → "Edit Cloudflare Workers" template, then add **D1: Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | the Workers & Pages overview page, right-hand sidebar |
| `BACKEND_URL` | `https://api.shreeconsultancy.tech` (used by the two cron jobs) |
| `AUTOMATION_TOKEN` | must match the Worker's exactly |

Variables (not secrets — these get baked into the browser bundles):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://api.shreeconsultancy.tech` |
| `NEXT_PUBLIC_ADMIN_URL` | `https://admins.shreeconsultancy.tech` |
| `NEXT_PUBLIC_SITE_URL` | `https://shreeconsultancy.tech` |

Now push to `main` (or **Actions → Deploy → Run workflow**). That runs the
Worker's tests, applies any new migration, deploys the Worker, then builds
both sites and uploads them. From here on, that is the whole deployment
process.

**Do not also connect the repo under Workers → Builds in the Cloudflare
dashboard.** That is a second, competing deploy path: it clones the repo and
runs one command at the repo root, where there is no `wrangler.toml` — so it
fails with *"Could not detect a directory containing static files"* — and
even configured per-Worker it would not run the tests or the D1 migrations.
If it is already connected, delete the connection: **the Worker → Settings
→ Build → Disconnect**. GitHub Actions deploys all three Workers.

The domains need no clicking: each `wrangler.toml` declares its own, so
`wrangler deploy` attaches it, writes the DNS record and issues the
certificate.

```toml
routes = [
  { pattern = "admins.shreeconsultancy.tech", custom_domain = true }
]
```

Two things follow from that, and both have bitten this project:

- Adding `routes` **disables `workers.dev`** for that Worker, so the
  `*.workers.dev` URL stops answering. The custom domain becomes the only
  route in, which is why it is worth confirming each hostname serves before
  anything depends on it.
- A Worker's own hostname is not enough. `ADMIN_URL` and `PUBLIC_SITE_URL`
  in `api/wrangler.toml` are the API's CORS allowlist, so changing a site's
  domain means editing those two and redeploying the API — otherwise the
  dashboard loads and every tab fails CORS.

---

## 6. Create your login

No account ships with this codebase. From `api/`:

```bash
npm run hash-password -- you@shreeconsultancy.tech admin "Your Name"
```

It prompts for the password and prints an SQL statement. Run that:

```bash
wrangler d1 execute shree-consultancy --remote --command "<the printed SQL>"
```

The password is never passed as an argument, so it stays out of your shell
history. Read-only accounts take `viewer` instead of `admin`. Re-running
it for an existing email resets that password.

The **Team** tab reads the org chart from the `TeamMember` table, which
starts empty — add rows the same way when you want content there.

---

## 7. Post-deploy checks

In order; each depends on the ones above it.

- [ ] `curl https://api.shreeconsultancy.tech/health` → `{"ok":true}`
- [ ] Public site loads at the apex domain; the theme toggle survives a refresh
- [ ] Submit the intake form → a new card appears in the dashboard's **New Leads** column
- [ ] Sign in to the dashboard; all four tabs load (empty is fine, an error is not)
- [ ] Drag a pipeline card to another stage, refresh — it stayed
- [ ] Open a project → **Generate Proposal PDF** → it downloads *and* appears under **Files**
- [ ] **Send to Client** with your own address → email arrives with the attachment
- [ ] Trigger `dunning.yml` by hand from the Actions tab → it completes green
- [ ] Sign in as a `viewer` account → write controls are gone, tabs still readable

If the dashboard loads but every tab errors, it is almost always
`ADMIN_URL` in `api/wrangler.toml` not matching the dashboard's real
origin — the browser's console will show a CORS failure.

---

## Keeping things in sync

The failure mode is a value changed in one place and not the other.

| Value | Lives in |
|---|---|
| `AUTOMATION_TOKEN` | the Worker's secrets **and** GitHub Actions secrets |
| `ADMIN_URL` / `PUBLIC_SITE_URL` (`api/wrangler.toml`) | must equal each site's real origin, or CORS rejects the browser |
| `NEXT_PUBLIC_API_URL` (GitHub variable) | must equal the Worker's real origin |
| `SESSION_SECRET` | the Worker only — **changing it signs everyone out immediately**, and invalidates every outstanding file-download link |

---

## Rough running cost

| Service | Free allowance | This app |
|---|---|---|
| Workers (the API) | 100,000 requests/day | nowhere near it |
| Workers static assets | unmetered | both sites |
| D1 | 5GB, 5M row reads + 100k writes/day | nowhere near it |
| R2 | 10GB stored, no egress charges | depends on CAD files |
| GitHub Actions | 2,000 min/mo on private repos | a few min/day |
| Resend | 3,000 emails/mo | nowhere near it |

**$0/month plus the domain**, until real traffic. The only line that can
realistically grow is R2 storage, at $0.015/GB/month past the first 10GB.

What this replaced cost about $5/month for a Node host and its Postgres,
which had to stay running whether anyone used it or not.

---

## What isn't set up

Deliberately out of scope, in rough priority order:

1. **Backups.** `wrangler d1 export shree-consultancy --remote --output=backup.sql`
   dumps the database; nothing in this repo runs that for you. Worth a
   scheduled workflow once there's real data in it.
2. **Error tracking.** No Sentry; failures surface in `wrangler tail` and
   the Workers dashboard's logs only (`[observability]` is on, so the last
   few days are queryable there).
3. **Staging environment.** One environment only. CI builds every PR, but
   nothing deploys except `main`.
4. **A second migration path.** D1 migrations are forward-only here —
   there is no down-migration, so a bad one is fixed by writing another.
