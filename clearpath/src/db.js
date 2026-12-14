'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const db = new DatabaseSync(config.DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA synchronous = NORMAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email_enc TEXT NOT NULL,
    email_hash TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('recipient', 'donor', 'reviewer', 'admin')),
    handle TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deletion_requested', 'suspended')),
    email_verified_at TEXT,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    legal_name_enc TEXT,
    dob_enc TEXT,
    region_state TEXT,
    identity_status TEXT NOT NULL DEFAULT 'unstarted'
      CHECK (identity_status IN ('unstarted', 'pending', 'verified', 'rejected')),
    identity_fingerprint TEXT,
    identity_reviewed_at TEXT,
    identity_review_note TEXT,
    phone_enc TEXT,
    phone_verified_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip_hash TEXT,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id, kind);

  CREATE TABLE IF NOT EXISTS phone_codes (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    phone_enc TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    case_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('gov_id', 'selfie', 'debt_statement')),
    original_name_enc TEXT,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    storage_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending', 'approved', 'rejected')),
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, kind);
  CREATE INDEX IF NOT EXISTS idx_documents_case ON documents(case_id);

  CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    public_code TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    category TEXT NOT NULL,
    creditor_type TEXT NOT NULL,
    creditor_name_enc TEXT NOT NULL,
    creditor_fingerprint TEXT NOT NULL,
    account_last4 TEXT,
    amount_cents INTEGER NOT NULL,
    verified_amount_cents INTEGER,
    region_state TEXT NOT NULL,
    household_size INTEGER,
    urgency TEXT NOT NULL DEFAULT 'standard' CHECK (urgency IN ('standard', 'urgent')),
    private_story_enc TEXT NOT NULL,
    public_story TEXT,
    status TEXT NOT NULL DEFAULT 'submitted'
      CHECK (status IN ('draft', 'submitted', 'under_review', 'verified', 'funded', 'paid', 'rejected', 'closed')),
    verification_level TEXT NOT NULL DEFAULT 'none',
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    submitted_at TEXT,
    approved_at TEXT,
    paid_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status);
  CREATE INDEX IF NOT EXISTS idx_cases_user ON cases(user_id);
  CREATE INDEX IF NOT EXISTS idx_cases_fingerprint ON cases(creditor_fingerprint);

  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    public_code TEXT NOT NULL UNIQUE,
    case_id TEXT NOT NULL REFERENCES cases(id),
    donor_id TEXT NOT NULL REFERENCES users(id),
    amount_cents INTEGER NOT NULL,
    fee_cents INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'held'
      CHECK (status IN ('held', 'released', 'refunded', 'failed')),
    processor TEXT NOT NULL DEFAULT 'demo',
    processor_ref TEXT NOT NULL,
    card_brand TEXT,
    card_last4 TEXT,
    idempotency_key TEXT NOT NULL,
    receipt_code TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    released_at TEXT,
    UNIQUE (donor_id, idempotency_key)
  );
  CREATE INDEX IF NOT EXISTS idx_payments_case ON payments(case_id);
  CREATE INDEX IF NOT EXISTS idx_payments_donor ON payments(donor_id);

  CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    meta TEXT,
    ip_hash TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    reporter_id TEXT NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL,
    details_enc TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    resolved_by TEXT
  );

  CREATE TABLE IF NOT EXISTS consents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    version TEXT NOT NULL,
    granted_at TEXT NOT NULL,
    ip_hash TEXT
  );

  CREATE TABLE IF NOT EXISTS payout_accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    method TEXT NOT NULL CHECK (method IN ('qcard', 'fib', 'bank')),
    account_name_enc TEXT NOT NULL,
    account_number_enc TEXT NOT NULL,
    account_last4 TEXT NOT NULL,
    bank_name_enc TEXT,
    branch_enc TEXT,
    phone_enc TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
    is_default INTEGER NOT NULL DEFAULT 0,
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_payout_accounts_user ON payout_accounts(user_id);

  CREATE TABLE IF NOT EXISTS cashouts (
    id TEXT PRIMARY KEY,
    public_code TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id),
    account_id TEXT NOT NULL REFERENCES payout_accounts(id),
    case_id TEXT REFERENCES cases(id),
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested'
      CHECK (status IN ('requested', 'approved', 'rejected', 'paid', 'cancelled')),
    reference TEXT,
    note_enc TEXT,
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    paid_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cashouts_user ON cashouts(user_id);
  CREATE INDEX IF NOT EXISTS idx_cashouts_status ON cashouts(status);
`);

/* Lightweight migrations for databases created before a column existed. */
function addColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

addColumn('cases', 'payout_route', "TEXT NOT NULL DEFAULT 'creditor'");
addColumn('payments', 'release_destination', "TEXT NOT NULL DEFAULT 'creditor'");


function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}

function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}

function run(sql, ...params) {
  return db.prepare(sql).run(...params);
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw error;
  }
}

function nowIso() {
  return new Date().toISOString();
}

// First-run setup: demo fixtures in development, or a single admin in production.
const userCount = one('SELECT COUNT(*) AS n FROM users').n;
if (userCount === 0) {
  const { runSeed } = require('./seed');
  runSeed({ db, one, all, run, tx, nowIso });
}

module.exports = {
  db,
  one,
  all,
  run,
  tx,
  nowIso,
};
