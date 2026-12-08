# Shree Consultancy — Public Site

The marketing landing page. Deploy this to `shreeconsultancy.tech`.

This app contains **zero admin code** — no dashboard component, no auth
logic, nothing. The triple-click-logo easter egg just navigates the browser
to `NEXT_PUBLIC_ADMIN_URL`, a completely separate deployment. There's nothing
for anyone to find in this app's JS bundle even if they go looking.

## Setup
```
npm install
cp .env.local.example .env.local   # NEXT_PUBLIC_API_URL + NEXT_PUBLIC_ADMIN_URL
npm run dev
```

This is a **static export** — `next build` emits plain HTML/CSS/JS to
`out/`, which Cloudflare serves as static assets. The only backend call it
makes is the intake form POSTing a lead to the API Worker (see `/api`).

## Content notes
- Team section leads with Suhas Patil (Founder & Principal), followed by the
  three discipline leads — Electrical, Civil, Structural — matching the real
  org chart. No "solo" or freelancer framing anywhere.
- "Global Reach" section (the scroll-linked wireframe globe) plots the real
  countries the firm has delivered projects in.
- Portfolio and services content is pulled from `data/projects.js` and the
  services list in `components/landing/ServicesBento.jsx`, sourced from the
  real project history and company profile.

## Deploying
Nothing to do by hand: pushing to `main` builds `out/` and uploads it to
the `shree-consultancy-site` Worker. See
[../DEPLOYMENT.md](../DEPLOYMENT.md).

The `NEXT_PUBLIC_*` values are GitHub Actions **variables**, not host
environment settings, because a static export bakes them into the bundle
at build time.
