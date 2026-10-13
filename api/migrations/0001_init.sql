CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE loads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dat_load_id TEXT NOT NULL UNIQUE,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  miles REAL, rate REAL, rpm REAL,
  equipment TEXT, weight REAL, length REAL, size TEXT,
  pickup_date TEXT, deadhead_miles REAL,
  broker_name TEXT, broker_email TEXT, broker_phone TEXT,
  broker_mc TEXT, credit_score REAL, days_to_pay REAL,
  raw_json TEXT,
  status TEXT NOT NULL,
  found_at TEXT NOT NULL
);
CREATE INDEX idx_loads_status ON loads(status, id);

CREATE TABLE emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  load_id INTEGER NOT NULL REFERENCES loads(id),
  gmail_message_id TEXT, gmail_thread_id TEXT,
  subject TEXT NOT NULL, body TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT
);
CREATE INDEX idx_emails_load ON emails(load_id);
CREATE INDEX idx_emails_sent ON emails(sent_at);

CREATE TABLE replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_id INTEGER NOT NULL REFERENCES emails(id),
  gmail_message_id TEXT NOT NULL UNIQUE,
  from_address TEXT NOT NULL,
  received_at TEXT NOT NULL,
  body_text TEXT NOT NULL,
  hint_rate REAL, hint_pickup TEXT
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, type TEXT NOT NULL, detail TEXT NOT NULL
);

CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
