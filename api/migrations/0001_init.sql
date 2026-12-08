-- D1 (SQLite) schema. Ported from the Postgres/Prisma schema this
-- replaced: same tables and columns, SQLite types.
--
-- Booleans are INTEGER 0/1 and datetimes are ISO-8601 TEXT, which is how
-- SQLite stores both. src/index.js converts 0/1 back to real booleans on
-- the way out so the dashboard never sees the storage detail.

CREATE TABLE Project (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  title             TEXT    NOT NULL,
  client            TEXT    NOT NULL,
  discipline        TEXT    NOT NULL,
  stage             TEXT    NOT NULL DEFAULT 'New Leads',
  value             INTEGER NOT NULL,
  blocked           INTEGER NOT NULL DEFAULT 0,
  source            TEXT    NOT NULL DEFAULT 'manual', -- manual | lead-form | tender
  contactName       TEXT,
  contactEmail      TEXT,
  contactCompany    TEXT,
  sqft              INTEGER,
  proposalGenerated INTEGER NOT NULL DEFAULT 0,
  invoiceGenerated  INTEGER NOT NULL DEFAULT 0,
  createdAt         TEXT    NOT NULL,
  updatedAt         TEXT    NOT NULL
);

CREATE TABLE LedgerEntry (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  projectId INTEGER NOT NULL REFERENCES Project(id) ON DELETE CASCADE,
  item      TEXT    NOT NULL,
  amount    INTEGER NOT NULL,
  createdAt TEXT    NOT NULL
);
CREATE INDEX LedgerEntry_projectId ON LedgerEntry(projectId);

CREATE TABLE Tender (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT    NOT NULL,
  title      TEXT    NOT NULL,
  location   TEXT    NOT NULL DEFAULT 'Unknown',
  estValue   INTEGER NOT NULL DEFAULT 0,
  deadline   TEXT    NOT NULL,
  status     TEXT    NOT NULL DEFAULT 'new', -- new | archived | converted
  -- Dedup key the scraper derives from each portal listing, so re-running
  -- it never creates duplicates.
  externalId TEXT    UNIQUE,
  createdAt  TEXT    NOT NULL
);

CREATE TABLE Invoice (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  projectId      INTEGER NOT NULL UNIQUE REFERENCES Project(id) ON DELETE CASCADE,
  amount         INTEGER NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'draft', -- draft | sent | overdue | paid
  dueDate        TEXT    NOT NULL,
  remindersSent  INTEGER NOT NULL DEFAULT 0,
  lastReminderAt TEXT,
  createdAt      TEXT    NOT NULL
);

CREATE TABLE TeamMember (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  role       TEXT    NOT NULL,
  credential TEXT    NOT NULL,
  discipline TEXT    NOT NULL,
  draftsmen  INTEGER NOT NULL DEFAULT 0
);

-- Real login accounts, separate from TeamMember (org-chart display data).
-- Created with `npm run hash-password` + a d1 execute; no default
-- password ever ships here.
CREATE TABLE AdminUser (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  email        TEXT    NOT NULL UNIQUE,
  passwordHash TEXT    NOT NULL,
  name         TEXT,
  -- 'admin' can do everything; 'viewer' reads every tab and can change
  -- nothing. Enforced in src/index.js, mirrored in the dashboard UI.
  role         TEXT    NOT NULL DEFAULT 'admin',
  createdAt    TEXT    NOT NULL
);

-- Metadata for an object living in R2, not in the database. `key` is the
-- object's path in the bucket.
CREATE TABLE ProjectFile (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  projectId   INTEGER NOT NULL REFERENCES Project(id) ON DELETE CASCADE,
  filename    TEXT    NOT NULL,
  key         TEXT    NOT NULL,
  contentType TEXT    NOT NULL,
  size        INTEGER NOT NULL,
  kind        TEXT    NOT NULL, -- cad | proposal | invoice
  createdAt   TEXT    NOT NULL
);
CREATE INDEX ProjectFile_projectId ON ProjectFile(projectId);
