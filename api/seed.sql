-- Demo data for the dashboard, so every tab shows something instead of an
-- empty state. Safe to run more than once: it deletes its own rows first,
-- by the ids and the SEED- prefix it owns, and inserts them again.
--
--   npm run seed          -- local D1
--   npm run seed:remote   -- the deployed database
--
-- It assumes it owns Project ids 1-6 and TeamMember ids 1-5, which is true
-- on a fresh database. Delete this file and those rows once there is real
-- data; nothing in the app refers to it.
--
-- Dates are computed relative to 'now' so the invoice ages, the overdue
-- one and the tender deadlines stay plausible whenever this is run.
-- Values are rupees, matching formatINR in the dashboard.

DELETE FROM Project WHERE id <= 6;            -- cascades to ledger + invoices
DELETE FROM TeamMember WHERE id <= 5;
DELETE FROM Tender WHERE externalId LIKE '%:SEED-%';

INSERT INTO Project
  (id, title, client, discipline, stage, value, blocked, source,
   contactName, contactEmail, contactCompany, sqft,
   proposalGenerated, invoiceGenerated, createdAt, updatedAt)
VALUES
  (1, '132kV switchyard extension — feeder bay 7', 'Konkan Ispat Ltd',
      'Electrical', 'New Leads', 4850000, 0, 'lead-form',
      'R. Deshmukh', 'r.deshmukh@konkan-ispat.example', 'Konkan Ispat Ltd', 18000,
      0, 0, strftime('%Y-%m-%dT%H:%M:%SZ','now','-3 days'),
            strftime('%Y-%m-%dT%H:%M:%SZ','now','-3 days')),

  (2, '33/11kV indoor substation — detailed design', 'Deccan Grid Transmission',
      'Electrical', 'Quoting', 2400000, 0, 'manual',
      'S. Iyer', 's.iyer@deccangrid.example', 'Deccan Grid Transmission', 9500,
      1, 0, strftime('%Y-%m-%dT%H:%M:%SZ','now','-11 days'),
            strftime('%Y-%m-%dT%H:%M:%SZ','now','-2 days')),

  (3, 'Effluent treatment plant — civil works package', 'Sahyadri Agro Processing',
      'Civil', 'Drafting', 1750000, 1, 'tender',
      'M. Kulkarni', 'm.kulkarni@sahyadri-agro.example', 'Sahyadri Agro Processing', 26000,
      1, 1, strftime('%Y-%m-%dT%H:%M:%SZ','now','-24 days'),
            strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days')),

  (4, 'Pipe rack and equipment foundations — GFC drawings', 'Satpura Minerals',
      'Structural', 'Client Review', 3100000, 0, 'manual',
      'A. Fernandes', 'a.fernandes@satpuraminerals.example', 'Satpura Minerals', 41000,
      1, 1, strftime('%Y-%m-%dT%H:%M:%SZ','now','-52 days'),
            strftime('%Y-%m-%dT%H:%M:%SZ','now','-6 days')),

  (5, 'Solar evacuation and grid interconnection study', 'Vidarbha Power Utility',
      'Electrical', 'Invoicing', 1450000, 0, 'tender',
      'P. Rane', 'p.rane@vidarbha-power.example', 'Vidarbha Power Utility', NULL,
      1, 1, strftime('%Y-%m-%dT%H:%M:%SZ','now','-70 days'),
            strftime('%Y-%m-%dT%H:%M:%SZ','now','-9 days')),

  (6, 'Warehouse structural audit and retrofit scheme', 'Northline Logistics Park',
      'Structural', 'Closed', 980000, 0, 'lead-form',
      'K. Bhatt', 'k.bhatt@northlinepark.example', 'Northline Logistics Park', 64000,
      1, 1, strftime('%Y-%m-%dT%H:%M:%SZ','now','-120 days'),
            strftime('%Y-%m-%dT%H:%M:%SZ','now','-40 days'));

-- Extras billed on top of the scope value. The API adds these to the
-- project value when it auto-creates an invoice.
INSERT INTO LedgerEntry (projectId, item, amount, createdAt) VALUES
  (2, 'Site survey — 2 engineers, 3 days', 85000,  strftime('%Y-%m-%dT%H:%M:%SZ','now','-8 days')),
  (3, 'Additional soil investigation boreholes', 120000, strftime('%Y-%m-%dT%H:%M:%SZ','now','-20 days')),
  (3, 'Revision C — client-requested layout change', 65000, strftime('%Y-%m-%dT%H:%M:%SZ','now','-5 days')),
  (4, 'Third-party proof checking', 150000, strftime('%Y-%m-%dT%H:%M:%SZ','now','-30 days')),
  (5, 'Grid study software licence recharge', 40000, strftime('%Y-%m-%dT%H:%M:%SZ','now','-60 days'));

-- One per project, which the UNIQUE constraint on projectId enforces.
-- Covers all four statuses the dashboard filters on.
INSERT INTO Invoice
  (projectId, amount, status, dueDate, remindersSent, lastReminderAt, createdAt)
VALUES
  (3, 1935000, 'draft',   strftime('%Y-%m-%dT%H:%M:%SZ','now','+30 days'), 0, NULL,
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days')),
  (5, 1490000, 'sent',    strftime('%Y-%m-%dT%H:%M:%SZ','now','+4 days'),  1,
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days'),
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-9 days')),
  (4, 3250000, 'overdue', strftime('%Y-%m-%dT%H:%M:%SZ','now','-12 days'), 3,
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-7 days'),
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-42 days')),
  (6, 980000,  'paid',    strftime('%Y-%m-%dT%H:%M:%SZ','now','-50 days'), 1,
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-55 days'),
      strftime('%Y-%m-%dT%H:%M:%SZ','now','-75 days'));

INSERT INTO TeamMember (id, name, role, credential, discipline, draftsmen) VALUES
  (1, 'V. Shreekant',  'Principal Engineer',  'B.E. Electrical, Chartered Engineer (India)', 'Electrical', 4),
  (2, 'N. Joshi',      'Senior Design Lead',  'M.Tech Power Systems',                        'Electrical', 3),
  (3, 'D. Patil',      'Structural Lead',     'M.Tech Structural, Chartered Engineer (India)','Structural', 2),
  (4 ,'S. Nair',       'Civil Lead',          'B.E. Civil',                                   'Civil',      2),
  (5, 'T. Gaikwad',    'QA / Proof Checker',  'B.E. Electrical, 18 yrs',                      'Electrical', 0);

-- externalId mirrors what the scraper writes: '<portal>:<row id>'. The
-- SEED- prefix is what makes these removable without touching real ones.
INSERT INTO Tender
  (source, title, location, estValue, deadline, status, externalId, createdAt)
VALUES
  ('MahaTenders', 'Supply and erection of 11kV switchgear — 4 substations',
   'Pune, MH', 6200000, strftime('%Y-%m-%dT%H:%M:%SZ','now','+9 days'),
   'new', 'MahaTenders:SEED-48821', strftime('%Y-%m-%dT%H:%M:%SZ','now','-2 days')),
  ('MahaTenders', 'Design consultancy — industrial water treatment plant',
   'Nashik, MH', 2750000, strftime('%Y-%m-%dT%H:%M:%SZ','now','+16 days'),
   'new', 'MahaTenders:SEED-48907', strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days')),
  ('GeM', 'Structural proof checking services — rate contract',
   'Nagpur, MH', 1800000, strftime('%Y-%m-%dT%H:%M:%SZ','now','+22 days'),
   'new', 'GeM:SEED-77120', strftime('%Y-%m-%dT%H:%M:%SZ','now','-4 days')),
  ('GeM', 'Electrical safety audit — 12 pumping stations',
   'Aurangabad, MH', 940000, strftime('%Y-%m-%dT%H:%M:%SZ','now','-6 days'),
   'archived', 'GeM:SEED-76544', strftime('%Y-%m-%dT%H:%M:%SZ','now','-25 days')),
  ('MahaTenders', 'Solar evacuation study — 220kV interconnection',
   'Amravati, MH', 1450000, strftime('%Y-%m-%dT%H:%M:%SZ','now','-70 days'),
   'converted', 'MahaTenders:SEED-44110', strftime('%Y-%m-%dT%H:%M:%SZ','now','-72 days'));
