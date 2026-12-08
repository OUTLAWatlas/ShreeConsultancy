// The whole API, as one Hono app on Cloudflare Workers.
//
// This replaces what used to be an Express service in front of Postgres
// plus a thin per-route proxy layer inside the Next.js dashboard. The
// dashboard is a static client-rendered bundle now, so it talks to this
// Worker directly and the session cookie is the only credential — the
// server-to-server API key that existed only to protect the old proxy hop
// is gone along with the hop.
//
// Bindings (wrangler.toml): DB (D1), BUCKET (R2), LOGIN_LIMIT /
// LEAD_LIMIT (rate limiters). Secrets: SESSION_SECRET, AUTOMATION_TOKEN,
// RESEND_API_KEY, EMAIL_FROM. Vars: PUBLIC_SITE_URL, ADMIN_URL.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { signToken, verifyToken, verifyPassword } from './crypto.js';
import { buildKey } from './storage.js';
import { sendEmail } from './email.js';

// The two kinds of signed token this Worker issues. They share a secret,
// so these tags are what keep them from standing in for each other — see
// the note in src/crypto.js.
const SESSION_TOKEN = 'session';
const FILE_TOKEN = 'file';

const SESSION_TTL_MS = 1000 * 60 * 60 * 8; // 8 hours
const DOWNLOAD_TTL_MS = 1000 * 60 * 60; // 1 hour, matches the old presigned URL
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const app = new Hono();

const allowedOrigins = (env) => [env.ADMIN_URL, env.PUBLIC_SITE_URL].filter(Boolean);
const isAllowedOrigin = (origin, c) => allowedOrigins(c.env).includes(origin);
const nowIso = () => new Date().toISOString();

// Browsers are the only clients that need CORS. The automation jobs and
// Resend call this Worker server-side, where CORS doesn't apply.
app.use(
  '*',
  cors({
    origin: (origin, c) => (isAllowedOrigin(origin, c) ? origin : null),
    credentials: true,
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type'],
  })
);

// CSRF: the session cookie is SameSite=None (the dashboard and this API
// sit on different hostnames), so same-site-ness can't be what stops a
// cross-site POST. For JSON bodies the CORS preflight already does —
// this closes the one gap CORS leaves open, the multipart file upload,
// whose content type browsers send without a preflight.
//
// It applies only where a session cookie is the credential. /automation/*
// is excluded deliberately: those callers are scripts, not browsers, and
// they authenticate with a header a cross-site page cannot set without a
// preflight it would never pass. Leaving them in would break them —
// Hono's csrf() reads a missing Content-Type as text/plain, which it
// treats as form-ish, so a bodyless POST from a cron job (no Origin, no
// Content-Type) gets a 403.
const browserCsrf = csrf({ origin: isAllowedOrigin });
app.use('*', (c, next) =>
  c.req.path.startsWith('/automation/') ? next() : browserCsrf(c, next)
);

/* ------------------------------------------------------------------ *
 * Guards
 * ------------------------------------------------------------------ */

// Every dashboard route. The signed cookie carries the user's role, so
// read-only accounts are rejected here rather than in a second layer:
// reads are always allowed, writes need 'admin'. Hiding buttons in the
// UI is a courtesy; this is the enforcement.
async function session(c, next) {
  const cookie = getCookie(c, 'admin_session');
  const payload = await verifyToken(c.env.SESSION_SECRET, SESSION_TOKEN, cookie);
  if (!payload) return c.json({ error: 'Not authenticated' }, 401);

  const isRead = c.req.method === 'GET' || c.req.method === 'HEAD';
  if (!isRead && payload.role !== 'admin') {
    return c.json({ error: 'This account is read-only.' }, 403);
  }

  c.set('user', payload);
  await next();
}

// The standalone tender-scraper and dunning jobs, which have their own
// shared secret so it can be rotated independently of anything else.
async function automationToken(c, next) {
  if (!c.env.AUTOMATION_TOKEN) {
    console.warn('AUTOMATION_TOKEN is not set — rejecting all automation requests.');
    return c.json({ error: 'Server misconfigured' }, 500);
  }
  if (c.req.header('x-automation-token') !== c.env.AUTOMATION_TOKEN) {
    return c.json({ error: 'Invalid automation token' }, 401);
  }
  await next();
}

// Cloudflare's own rate limiter — no state of our own to keep, which is
// the point: a Worker gets no shared memory between isolates, so the
// in-memory counters this replaced never actually limited anything once
// there was more than one isolate.
async function overLimit(limiter, key) {
  if (!limiter) return false; // binding absent (e.g. a bare local run)
  const { success } = await limiter.limit({ key });
  return !success;
}

/* ------------------------------------------------------------------ *
 * Row shaping
 *
 * SQLite has no boolean type, so these columns come back as 0/1. Convert
 * at the edge; nothing downstream should know.
 * ------------------------------------------------------------------ */

const toProject = (r) => ({
  ...r,
  blocked: Boolean(r.blocked),
  proposalGenerated: Boolean(r.proposalGenerated),
  invoiceGenerated: Boolean(r.invoiceGenerated),
});

app.get('/health', (c) => c.json({ ok: true }));

/* ------------------------------------------------------------------ *
 * Auth
 * ------------------------------------------------------------------ */

app.post('/auth/login', async (c) => {
  const { email, password } = await c.req.json().catch(() => ({}));
  if (!email || !password) {
    return c.json({ error: 'Email and password are required' }, 400);
  }

  if (await overLimit(c.env.LOGIN_LIMIT, String(email).toLowerCase())) {
    return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429);
  }

  const user = await c.env.DB.prepare('SELECT * FROM AdminUser WHERE email = ?')
    .bind(String(email).toLowerCase())
    .first();

  // Same response either way — whether the address exists isn't something
  // an unauthenticated caller should be able to probe.
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const token = await signToken(
    c.env.SESSION_SECRET,
    SESSION_TOKEN,
    { sub: user.id, email: user.email, name: user.name, role: user.role || 'admin' },
    SESSION_TTL_MS
  );

  setCookie(c, 'admin_session', token, {
    httpOnly: true, // a bundle-level XSS still can't read it
    secure: true,
    // The dashboard is served from a different hostname than this API, so
    // the cookie has to survive a cross-site request. CSRF is covered by
    // the CORS allowlist and the csrf() middleware above instead.
    sameSite: 'None',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  });

  return c.json({ user: { email: user.email, name: user.name, role: user.role || 'admin' } });
});

app.post('/auth/logout', (c) => {
  deleteCookie(c, 'admin_session', { path: '/', secure: true, sameSite: 'None' });
  return c.json({ ok: true });
});

// What the dashboard's protected layout calls on mount to decide between
// rendering the shell and bouncing to /login.
app.get('/auth/me', session, (c) => {
  const { email, name, role } = c.get('user');
  return c.json({ user: { email, name, role } });
});

/* ------------------------------------------------------------------ *
 * Leads — public. The marketing site's intake form posts here directly.
 * ------------------------------------------------------------------ */

const DISCIPLINE_BY_TYPE = {
  'Switchyard / Substation': 'Electrical',
  'Industrial Plant': 'Electrical',
  'Renewable / Solar': 'Electrical',
  'Water & Utility': 'Civil',
  Other: 'Electrical',
};

app.post('/leads', async (c) => {
  const ip = c.req.header('cf-connecting-ip') || 'unknown';
  if (await overLimit(c.env.LEAD_LIMIT, ip)) {
    return c.json({ error: 'Too many submissions. Try again later.' }, 429);
  }

  const { type, budget, sqft, name, email, company } = await c.req.json().catch(() => ({}));
  if (!name || !email || !budget) {
    return c.json({ error: 'name, email and budget are required' }, 400);
  }

  const row = await c.env.DB.prepare(
    `INSERT INTO Project (title, client, discipline, value, stage, source,
                          contactName, contactEmail, contactCompany, sqft, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, 'New Leads', 'lead-form', ?, ?, ?, ?, ?, ?)
     RETURNING id`
  )
    .bind(
      `${type || 'New enquiry'} — ${company || name}`,
      company || name,
      DISCIPLINE_BY_TYPE[type] || 'Electrical',
      Number(budget),
      name,
      email,
      company || null,
      sqft ? Number(sqft) : null,
      nowIso(),
      nowIso()
    )
    .first();

  return c.json({ ok: true, id: row.id }, 201);
});

/* ------------------------------------------------------------------ *
 * Projects
 * ------------------------------------------------------------------ */

app.get('/projects', session, async (c) => {
  // One round trip for both tables, grouped here — cheaper than a join
  // that repeats every project row per ledger entry.
  const [projects, ledger] = await c.env.DB.batch([
    c.env.DB.prepare('SELECT * FROM Project ORDER BY id'),
    c.env.DB.prepare('SELECT * FROM LedgerEntry ORDER BY id'),
  ]);

  const byProject = new Map();
  for (const entry of ledger.results) {
    const list = byProject.get(entry.projectId) || [];
    list.push(entry);
    byProject.set(entry.projectId, list);
  }

  return c.json({
    projects: projects.results.map((p) => ({
      ...toProject(p),
      ledgerEntries: byProject.get(p.id) || [],
    })),
  });
});

app.post('/projects', session, async (c) => {
  const { title, client, discipline, value, stage } = await c.req.json().catch(() => ({}));
  if (!title || !client || !discipline || !value) {
    return c.json({ error: 'title, client, discipline and value are required' }, 400);
  }

  const project = await c.env.DB.prepare(
    `INSERT INTO Project (title, client, discipline, value, stage, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(title, client, discipline, Number(value), stage || 'New Leads', nowIso(), nowIso())
    .first();

  return c.json({ project: { ...toProject(project), ledgerEntries: [] } }, 201);
});

// Allowlist so a stray extra key in a request body can't overwrite
// something it shouldn't. The value functions also coerce booleans to the
// 0/1 SQLite stores.
const PATCHABLE_FIELDS = {
  stage: String,
  blocked: (v) => (v ? 1 : 0),
  value: Number,
  proposalGenerated: (v) => (v ? 1 : 0),
  invoiceGenerated: (v) => (v ? 1 : 0),
};

app.patch('/projects/:id', session, async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));

  const columns = [];
  const values = [];
  for (const [field, coerce] of Object.entries(PATCHABLE_FIELDS)) {
    if (field in body) {
      columns.push(`${field} = ?`);
      values.push(coerce(body[field]));
    }
  }
  if (columns.length === 0) return c.json({ error: 'No valid fields to update' }, 400);

  const project = await c.env.DB.prepare(
    `UPDATE Project SET ${columns.join(', ')}, updatedAt = ? WHERE id = ? RETURNING *`
  )
    .bind(...values, nowIso(), id)
    .first();
  if (!project) return c.json({ error: 'Project not found' }, 404);

  // Generating the final invoice is also the moment a real Invoice record
  // should exist. Draft, due in 30 days, amount = scope value + ledger
  // total. Only creates it the first time.
  if (body.invoiceGenerated === true) {
    const existing = await c.env.DB.prepare('SELECT id FROM Invoice WHERE projectId = ?')
      .bind(id)
      .first();
    if (!existing) {
      const { total } = await c.env.DB.prepare(
        'SELECT COALESCE(SUM(amount), 0) AS total FROM LedgerEntry WHERE projectId = ?'
      )
        .bind(id)
        .first();
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 30);
      await c.env.DB.prepare(
        `INSERT INTO Invoice (projectId, amount, status, dueDate, createdAt)
         VALUES (?, ?, 'draft', ?, ?)`
      )
        .bind(id, project.value + total, dueDate.toISOString(), nowIso())
        .run();
    }
  }

  return c.json({ project: toProject(project) });
});

app.post('/projects/:id/ledger', session, async (c) => {
  const { item, amount } = await c.req.json().catch(() => ({}));
  if (!item || !amount) return c.json({ error: 'item and amount are required' }, 400);

  const entry = await c.env.DB.prepare(
    'INSERT INTO LedgerEntry (projectId, item, amount, createdAt) VALUES (?, ?, ?, ?) RETURNING *'
  )
    .bind(Number(c.req.param('id')), item, Number(amount), nowIso())
    .first();

  return c.json({ entry }, 201);
});

/* ------------------------------------------------------------------ *
 * Project files — CAD uploads and persisted generated documents.
 * ------------------------------------------------------------------ */

app.get('/projects/:id/files', session, async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM ProjectFile WHERE projectId = ? ORDER BY id DESC'
  )
    .bind(Number(c.req.param('id')))
    .all();
  return c.json({ files: results });
});

// multipart/form-data, field name "file". The bytes go straight from the
// request to R2 without being buffered into a string.
app.post('/projects/:id/files', session, async (c) => {
  const projectId = Number(c.req.param('id'));
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return c.json({ error: 'file is required' }, 400);

  if (file.size > MAX_UPLOAD_BYTES) {
    return c.json({ error: 'That file is too large (50MB limit).' }, 413);
  }

  const key = buildKey(projectId, file.name);
  const contentType = file.type || 'application/octet-stream';
  await c.env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType } });

  const row = await c.env.DB.prepare(
    `INSERT INTO ProjectFile (projectId, filename, key, contentType, size, kind, createdAt)
     VALUES (?, ?, ?, ?, ?, 'cad', ?) RETURNING *`
  )
    .bind(projectId, file.name, key, contentType, file.size, nowIso())
    .first();

  return c.json({ file: row }, 201);
});

// Persists a PDF the browser already generated with jsPDF (base64 JSON,
// not multipart). This is what lets a proposal generated last week still
// be attached to an email today without regenerating it.
app.post('/projects/:id/documents', session, async (c) => {
  const projectId = Number(c.req.param('id'));
  const { kind, filename, contentBase64 } = await c.req.json().catch(() => ({}));
  if (!kind || !filename || !contentBase64) {
    return c.json({ error: 'kind, filename and contentBase64 are required' }, 400);
  }

  const binary = atob(String(contentBase64).replace(/^data:.*;base64,/, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

  const key = buildKey(projectId, filename);
  await c.env.BUCKET.put(key, bytes, { httpMetadata: { contentType: 'application/pdf' } });

  const row = await c.env.DB.prepare(
    `INSERT INTO ProjectFile (projectId, filename, key, contentType, size, kind, createdAt)
     VALUES (?, ?, ?, 'application/pdf', ?, ?, ?) RETURNING *`
  )
    .bind(projectId, filename, key, bytes.length, kind, nowIso())
    .first();

  return c.json({ file: row }, 201);
});

// Mints a short-lived signed URL rather than streaming the bytes through
// this response — same contract the S3 presigned URL had, so the browser
// and Resend both just follow a link. fileId rides as a query param to
// keep this off a second nested dynamic segment.
app.get('/projects/:id/files/download', session, async (c) => {
  const file = await c.env.DB.prepare('SELECT * FROM ProjectFile WHERE id = ? AND projectId = ?')
    .bind(Number(c.req.query('fileId')), Number(c.req.param('id')))
    .first();
  if (!file) return c.json({ error: 'File not found' }, 404);
  return c.json({ url: await downloadUrl(c, file) });
});

app.delete('/projects/:id/files', session, async (c) => {
  const { fileId } = await c.req.json().catch(() => ({}));
  const file = await c.env.DB.prepare('SELECT * FROM ProjectFile WHERE id = ? AND projectId = ?')
    .bind(Number(fileId), Number(c.req.param('id')))
    .first();
  if (!file) return c.json({ error: 'File not found' }, 404);

  await c.env.BUCKET.delete(file.key);
  await c.env.DB.prepare('DELETE FROM ProjectFile WHERE id = ?').bind(file.id).run();
  return c.json({ ok: true });
});

async function downloadUrl(c, file) {
  const token = await signToken(
    c.env.SESSION_SECRET,
    FILE_TOKEN,
    { key: file.key, filename: file.filename },
    DOWNLOAD_TTL_MS
  );
  return `${new URL(c.req.url).origin}/files/raw?t=${encodeURIComponent(token)}`;
}

// The only unauthenticated way into the bucket, and the token is the
// authorisation: it names one object, it is signed, and it expires. Needed
// because R2's Worker binding has no presigned-URL equivalent, and because
// Resend fetches an attachment itself rather than being handed bytes.
app.get('/files/raw', async (c) => {
  const payload = await verifyToken(c.env.SESSION_SECRET, FILE_TOKEN, c.req.query('t'));
  if (!payload?.key || !payload.filename) {
    return c.json({ error: 'This link has expired.' }, 403);
  }

  const object = await c.env.BUCKET.get(payload.key);
  if (!object) return c.json({ error: 'File not found' }, 404);

  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${payload.filename.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});

/* ------------------------------------------------------------------ *
 * Tenders
 * ------------------------------------------------------------------ */

app.get('/tenders', session, async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM Tender ORDER BY deadline').all();
  return c.json({ tenders: results });
});

// PATCH { status: 'archived' }             — simple status change
// PATCH { action: 'convert', discipline }  — status -> converted AND
//   creates a matching Project in "New Leads".
app.patch('/tenders/:id', session, async (c) => {
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));

  if (body.action === 'convert') {
    const tender = await c.env.DB.prepare('SELECT * FROM Tender WHERE id = ?').bind(id).first();
    if (!tender) return c.json({ error: 'Tender not found' }, 404);

    // batch() runs as one transaction, so a tender can never end up
    // marked converted without the project that justifies it.
    const [, created] = await c.env.DB.batch([
      c.env.DB.prepare("UPDATE Tender SET status = 'converted' WHERE id = ?").bind(id),
      c.env.DB.prepare(
        `INSERT INTO Project (title, client, discipline, value, stage, source, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'New Leads', 'tender', ?, ?) RETURNING *`
      ).bind(
        tender.title,
        tender.source,
        body.discipline || 'Electrical',
        tender.estValue,
        nowIso(),
        nowIso()
      ),
    ]);

    return c.json({
      tender: { ...tender, status: 'converted' },
      project: toProject(created.results[0]),
    });
  }

  if (body.status) {
    const tender = await c.env.DB.prepare('UPDATE Tender SET status = ? WHERE id = ? RETURNING *')
      .bind(body.status, id)
      .first();
    if (!tender) return c.json({ error: 'Tender not found' }, 404);
    return c.json({ tender });
  }

  return c.json({ error: 'Nothing to update' }, 400);
});

/* ------------------------------------------------------------------ *
 * Invoices
 * ------------------------------------------------------------------ */

const INVOICE_WITH_PROJECT = `
  SELECT i.*, p.title AS projectTitle, p.client AS projectClient, p.contactEmail AS projectEmail
  FROM Invoice i JOIN Project p ON p.id = i.projectId`;

const toInvoice = (r) => {
  const { projectTitle, projectClient, projectEmail, ...invoice } = r;
  return {
    ...invoice,
    project: { title: projectTitle, client: projectClient, contactEmail: projectEmail },
  };
};

app.get('/invoices', session, async (c) => {
  const { results } = await c.env.DB.prepare(`${INVOICE_WITH_PROJECT} ORDER BY i.dueDate`).all();
  return c.json({ invoices: results.map(toInvoice) });
});

app.patch('/invoices/:id', session, async (c) => {
  const { status } = await c.req.json().catch(() => ({}));
  if (!status) return c.json({ error: 'status is required' }, 400);

  const invoice = await c.env.DB.prepare('UPDATE Invoice SET status = ? WHERE id = ? RETURNING *')
    .bind(status, Number(c.req.param('id')))
    .first();
  if (!invoice) return c.json({ error: 'Invoice not found' }, 404);
  return c.json({ invoice });
});

/* ------------------------------------------------------------------ *
 * Team
 * ------------------------------------------------------------------ */

app.get('/team', session, async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM TeamMember ORDER BY id').all();
  return c.json({ team: results });
});

/* ------------------------------------------------------------------ *
 * Dispatch — send a document to a client.
 *
 * An attachment is referenced by `fileId` (a persisted ProjectFile) rather
 * than raw bytes, which keeps request bodies small and is what makes a
 * document generated weeks ago still attachable. `attachment.contentBase64`
 * stays supported for a PDF that only exists in the browser.
 * ------------------------------------------------------------------ */

app.post('/dispatch', session, async (c) => {
  const { to, subject, message, fileId, attachment } = await c.req.json().catch(() => ({}));
  if (!to || !subject || !message) {
    return c.json({ error: 'to, subject and message are required' }, 400);
  }

  let attachments = [];
  if (fileId) {
    const file = await c.env.DB.prepare('SELECT * FROM ProjectFile WHERE id = ?')
      .bind(Number(fileId))
      .first();
    if (!file) return c.json({ error: 'File not found' }, 404);
    // Resend fetches the file from this URL itself rather than this Worker
    // pulling the whole thing into memory first.
    attachments = [{ filename: file.filename, path: await downloadUrl(c, file) }];
  } else if (attachment?.contentBase64) {
    attachments = [{ filename: attachment.filename, content: attachment.contentBase64 }];
  }

  const result = await sendEmail(c.env, { to, subject, html: message, attachments });
  return c.json({ ok: true, id: result.id });
});

/* ------------------------------------------------------------------ *
 * Automation — the scraper and dunning jobs.
 * ------------------------------------------------------------------ */

// Upserts on externalId so re-running the scraper never duplicates.
app.post('/automation/tenders', automationToken, async (c) => {
  const { source, title, location, estValue, deadline, externalId } = await c.req
    .json()
    .catch(() => ({}));
  if (!source || !title || !externalId) {
    return c.json({ error: 'source, title and externalId are required' }, 400);
  }

  const tender = await c.env.DB.prepare(
    `INSERT INTO Tender (source, title, location, estValue, deadline, externalId, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(externalId) DO UPDATE SET
       source = excluded.source, title = excluded.title,
       location = excluded.location, estValue = excluded.estValue,
       deadline = excluded.deadline
     RETURNING *`
  )
    .bind(
      source,
      title,
      location || 'Unknown',
      Number(estValue) || 0,
      new Date(deadline).toISOString(),
      externalId,
      nowIso()
    )
    .first();

  return c.json({ tender }, 201);
});

app.get('/automation/invoices', automationToken, async (c) => {
  const { results } = await c.env.DB.prepare(
    `${INVOICE_WITH_PROJECT} WHERE i.status IN ('draft', 'sent', 'overdue')`
  ).all();
  return c.json({ invoices: results.map(toInvoice) });
});

// The dunning job only says "a checkpoint was hit for this invoice" — the
// email is sent here, so the Resend key lives in exactly one place.
app.post('/automation/invoices/:id/remind', automationToken, async (c) => {
  const id = Number(c.req.param('id'));
  const row = await c.env.DB.prepare(`${INVOICE_WITH_PROJECT} WHERE i.id = ?`).bind(id).first();
  if (!row) return c.json({ error: 'Invoice not found' }, 404);

  const invoice = toInvoice(row);
  const isPastDue = new Date() > new Date(invoice.dueDate);

  if (invoice.project.contactEmail) {
    await sendEmail(c.env, {
      to: invoice.project.contactEmail,
      subject: `Reminder: invoice for ${invoice.project.title}`,
      html: `<p>This is a reminder that payment for <strong>${invoice.project.title}</strong> (₹${invoice.amount}) is ${isPastDue ? 'now overdue' : 'due'} on ${new Date(invoice.dueDate).toDateString()}.</p>`,
    });
  } else {
    // No contact email on file (a tender-converted or manually created
    // project) — still record the checkpoint so it shows in the dashboard,
    // but there is nowhere to send it.
    console.warn(`Invoice ${id}: no contact email on file — reminder recorded, not sent.`);
  }

  const updated = await c.env.DB.prepare(
    `UPDATE Invoice SET remindersSent = remindersSent + 1, lastReminderAt = ?, status = ?
     WHERE id = ? RETURNING *`
  )
    .bind(
      nowIso(),
      isPastDue && invoice.status === 'sent' ? 'overdue' : invoice.status,
      id
    )
    .first();

  return c.json({ invoice: updated });
});

// Anything a handler threw. Keep this last.
app.onError((err, c) => {
  console.error(err);
  // Only errors that deliberately carry a status get their message shown;
  // anything else is an internal detail the caller shouldn't read. The
  // fallback matters: Hono's csrf() rejection carries a status and no
  // message at all, which would otherwise surface as an empty string.
  if (err.status) return c.json({ error: err.message || 'Request rejected' }, err.status);
  return c.json({ error: 'Internal server error' }, 500);
});

export default app;
