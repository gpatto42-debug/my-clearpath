'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const config = require('./config');
const { db, one, all, run, tx, nowIso } = require('./db');
const {
  encrypt,
  decrypt,
  encryptBuffer,
  decryptBuffer,
  hmac,
  sha256Hex,
  randomToken,
  randomCode,
  randomHex,
  safeEqual,
  hashPassword,
  verifyPassword,
  normalizeEmail,
  isValidEmail,
  ageFromDob,
} = require('./crypto');
const C = require('./constants');
const i18n = require('./i18n');
const views = require('./views/base');
const pages = require('./views/pages');

const { html, str, raw, money, dateShort, categoryLabel, stateLabel } = views;

const PUBLIC_CASE_STATUSES = new Set(['verified', 'funded', 'paid']);
const ACTIVE_CASE_STATUSES = new Set(['submitted', 'under_review', 'verified', 'funded']);
const PRIVATE_PREFIXES = ['/recipient', '/review', '/settings', '/verify', '/donor', '/payments', '/documents'];

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
};

const UPLOAD_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

const DUMMY_PASSWORD_HASH = hashPassword('clearpath-dummy-password-not-real');

/* ------------------------------------------------------------------ */
/* Generic helpers                                                     */
/* ------------------------------------------------------------------ */

function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    let value = part.slice(index + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // keep raw value
    }
    if (key) out[key] = value;
  }
  return out;
}

function addSetCookie(res, serialized) {
  const previous = res.getHeader('Set-Cookie');
  if (!previous) {
    res.setHeader('Set-Cookie', serialized);
  } else {
    res.setHeader('Set-Cookie', [...(Array.isArray(previous) ? previous : [previous]), serialized]);
  }
}

function serializeCookie(name, value, { maxAge = null, httpOnly = true, sameSite = 'Lax', path: cookiePath = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${cookiePath}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (config.IS_PROD) parts.push('Secure');
  if (maxAge !== null) parts.push(`Max-Age=${Math.floor(maxAge)}`);
  return parts.join('; ');
}

function clearCookie(res, name) {
  addSetCookie(res, `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${config.IS_PROD ? '; Secure' : ''}`);
}

function clientIp(req) {
  const rawIp = req.socket?.remoteAddress || 'unknown';
  return hmac(rawIp, 'ip');
}

function audit(ctx, action, entityType = null, entityId = null, meta = null) {
  run(
    'INSERT INTO audit_log (id, actor_id, action, entity_type, entity_id, meta, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    crypto.randomUUID(),
    ctx.user ? ctx.user.id : null,
    action,
    entityType,
    entityId,
    meta ? JSON.stringify(meta) : null,
    ctx.ipHash,
    nowIso()
  );
}

function safeNext(value, fallback = '/') {
  if (!value || typeof value !== 'string') return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  try {
    const url = new URL(value, config.BASE_URL);
    if (url.origin !== new URL(config.BASE_URL).origin) return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC_INDIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/**
 * Convert Arabic-Indic (٠-٩) and Persian-Indic (۰-۹) digits to ASCII digits.
 * Arabic and Kurdish users often type numbers on an Arabic keyboard; the
 * server should accept those digits in money, phone, date, and code fields.
 */
function normalizeDigits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, (digit) => {
    const arabic = ARABIC_INDIC_DIGITS.indexOf(digit);
    if (arabic >= 0) return String(arabic);
    return String(EXTENDED_ARABIC_INDIC_DIGITS.indexOf(digit));
  });
}

function uniqueHandle(role) {
  const prefix = role === 'recipient' ? 'Neighbor' : role === 'donor' ? 'Giver' : 'Member';
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const handle = `${prefix}-${randomCode(4)}`;
    if (!one('SELECT 1 AS found FROM users WHERE handle = ?', handle)) return handle;
  }
  return `${prefix}-${randomHex(4).toUpperCase()}`;
}

function uniqueCaseCode() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const code = `CP-${randomCode(4)}`;
    if (!one('SELECT 1 AS found FROM cases WHERE public_code = ?', code)) return code;
  }
  throw new Error('Could not allocate a case code');
}

function uniquePaymentCode(column, prefix, table) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const code = `${prefix}-${randomCode(6)}`;
    if (!one(`SELECT 1 AS found FROM ${table} WHERE ${column} = ?`, code)) return code;
  }
  throw new Error('Could not allocate a receipt code');
}

function loadProfile(userId) {
  const profile = one('SELECT * FROM profiles WHERE user_id = ?', userId);
  if (!profile) return null;
  return {
    ...profile,
    legal_name: profile.legal_name_enc ? decrypt(profile.legal_name_enc) : null,
    dob: profile.dob_enc ? decrypt(profile.dob_enc) : null,
    phone: profile.phone_enc ? decrypt(profile.phone_enc) : null,
  };
}

function decorateUser(row) {
  return {
    id: row.id,
    email: decrypt(row.email_enc),
    role: row.role,
    handle: row.handle,
    status: row.status,
    email_verified_at: row.email_verified_at,
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
}

function loadUserByEmail(email) {
  const row = one('SELECT * FROM users WHERE email_hash = ?', hmac(normalizeEmail(email), 'email'));
  return row || null;
}

function isReviewer(user) {
  return Boolean(user && (user.role === 'reviewer' || user.role === 'admin'));
}

function publicCase(row) {
  return {
    public_code: row.public_code,
    category: row.category,
    region_state: row.region_state,
    household_size: row.household_size,
    urgency: row.urgency,
    amount_cents: row.amount_cents,
    verified_amount_cents: row.verified_amount_cents,
    public_story: row.public_story,
    status: row.status,
    created_at: row.created_at,
    approved_at: row.approved_at,
    raised_cents: Number(row.raised_cents || 0),
  };
}

function raisedFor(caseId) {
  return Number(one(
    "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payments WHERE case_id = ? AND status IN ('held', 'released')",
    caseId
  ).total);
}

function caseByCode(code) {
  return one(
    `SELECT c.*, u.handle AS owner_handle,
      COALESCE((SELECT SUM(p.amount_cents) FROM payments p WHERE p.case_id = c.id AND p.status IN ('held', 'released')), 0) AS raised_cents
     FROM cases c JOIN users u ON u.id = c.user_id
     WHERE c.public_code = ?`,
    code
  );
}

function decryptCase(row) {
  return {
    ...row,
    creditor_name: row.creditor_name_enc ? decrypt(row.creditor_name_enc) : null,
    private_story: row.private_story_enc ? decrypt(row.private_story_enc) : null,
  };
}

function documentsForCase(caseId) {
  return all(
    'SELECT id, kind, mime, size, status, original_name_enc, created_at, reviewed_at FROM documents WHERE case_id = ? ORDER BY created_at DESC',
    caseId
  ).map((doc) => ({ ...doc, original_name: doc.original_name_enc ? decrypt(doc.original_name_enc) : null }));
}

function documentsForUser(userId, kinds = null) {
  const rows = kinds
    ? all(
      `SELECT id, kind, mime, size, status, original_name_enc, created_at, reviewed_at FROM documents WHERE user_id = ? AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY created_at DESC`,
      userId, ...kinds
    )
    : all(
      'SELECT id, kind, mime, size, status, original_name_enc, created_at, reviewed_at FROM documents WHERE user_id = ? ORDER BY created_at DESC',
      userId
    );
  return rows.map((doc) => ({ ...doc, original_name: doc.original_name_enc ? decrypt(doc.original_name_enc) : null }));
}

function stats() {
  const caseCount = one("SELECT COUNT(*) AS n FROM cases WHERE status IN ('verified', 'funded', 'paid')").n;
  const committed = one("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payments WHERE status IN ('held', 'released')").n;
  const delivered = one("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payments WHERE status = 'released'").n;
  const states = one("SELECT COUNT(DISTINCT region_state) AS n FROM cases WHERE status IN ('verified', 'funded', 'paid')").n;
  return { cases: Number(caseCount), committed: Number(committed), delivered: Number(delivered), states: Number(states) };
}

/* ------------------------------------------------------------------ */
/* Cash-out helpers                                                    */
/* ------------------------------------------------------------------ */

function payoutAccountsFor(userId) {
  return all(
    'SELECT * FROM payout_accounts WHERE user_id = ? ORDER BY is_default DESC, created_at DESC',
    userId
  ).map((account) => ({
    ...account,
    account_name: account.account_name_enc ? decrypt(account.account_name_enc) : null,
    account_number: account.account_number_enc ? decrypt(account.account_number_enc) : null,
    bank_name: account.bank_name_enc ? decrypt(account.bank_name_enc) : null,
    branch: account.branch_enc ? decrypt(account.branch_enc) : null,
    phone: account.phone_enc ? decrypt(account.phone_enc) : null,
  }));
}

function cashoutsFor(userId) {
  return all(
    `SELECT co.*, pa.method, pa.account_last4, c.public_code AS case_code
     FROM cashouts co
     JOIN payout_accounts pa ON pa.id = co.account_id
     LEFT JOIN cases c ON c.id = co.case_id
     WHERE co.user_id = ? ORDER BY co.created_at DESC`,
    userId
  );
}

/**
 * Cash-out balance is the sum of payments on the recipient's own cases that
 * were routed to cash-out, minus requests already committed. Cases paid
 * directly to a creditor (or switched to creditor payout) are excluded.
 */
function cashoutAvailableCents(userId) {
  const gross = one(
    `SELECT COALESCE(SUM(p.amount_cents), 0) AS total
     FROM payments p JOIN cases c ON c.id = p.case_id
     WHERE c.user_id = ? AND c.payout_route = 'recipient' AND c.status IN ('funded', 'paid')
       AND p.status IN ('held', 'released') AND p.release_destination = 'recipient'`,
    userId
  ).total;
  const committed = one(
    `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM cashouts
     WHERE user_id = ? AND status IN ('requested', 'approved', 'paid')`,
    userId
  ).total;
  return Math.max(0, Number(gross) - Number(committed));
}

function cashoutByCode(code) {
  return one(
    `SELECT co.*, u.handle, pa.method, pa.account_last4, pa.account_name_enc, c.public_code AS case_code
     FROM cashouts co
     JOIN users u ON u.id = co.user_id
     JOIN payout_accounts pa ON pa.id = co.account_id
     LEFT JOIN cases c ON c.id = co.case_id
     WHERE co.public_code = ?`,
    code
  );
}

function uniqueCashoutCode() {
  return uniquePaymentCode('public_code', 'CO', 'cashouts');
}

function verificationState(user, profile) {
  const email = Boolean(user.email_verified_at);
  const phone = Boolean(profile && profile.phone_verified_at);
  const identity = Boolean(profile && profile.identity_status === 'verified');
  const identityPending = Boolean(profile && profile.identity_status === 'pending');
  const blockers = [];
  if (!email) blockers.push('Verify your email address.');
  if (!phone) blockers.push('Verify your phone number.');
  if (!identity) blockers.push(identityPending ? 'Your identity is still in review.' : 'Complete identity verification.');
  const done = [email, phone, identity].filter(Boolean).length;
  return { email, phone, identity, identityPending, blockers, done, total: 3, percent: Math.round((done / 3) * 100) };
}

function findPii(text, legalName = null) {
  const value = String(text || '');
  const checks = [
    [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'email address'],
    [/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/, 'phone number'],
    [/(?:https?:\/\/|www\.)/i, 'web link'],
    [/\b\d{3}-\d{2}-\d{4}\b/, 'Social Security number'],
    [/\b\d{6,}\b/, 'long account or ID number'],
    [/\b\d+\s+[A-Za-z0-9.\s]{2,30}\s+(?:st|street|ave|avenue|rd|road|ln|lane|blvd|boulevard|dr|drive|ct|court|way|pl|place)\b/i, 'street address'],
    [/\b(?:my name is|i am|i'm)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/, 'name phrase'],
    [/@[A-Za-z0-9_]{2,}/, 'social handle'],
  ];
  for (const [pattern, label] of checks) {
    if (pattern.test(value)) return label;
  }
  if (legalName) {
    const normalized = legalName.trim().toLowerCase();
    if (normalized.length >= 4 && value.toLowerCase().includes(normalized)) return 'your legal name';
    const parts = normalized.split(/\s+/).filter((part) => part.length >= 3 && !/^[a-z]\.?$/.test(part));
    if (parts.length >= 2 && parts.every((part) => value.toLowerCase().includes(part))) return 'your legal name';
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function textField(body, key, { label = 'This field', min = 0, max = 2000, required = true } = {}) {
  const value = String(body[key] ?? '').trim();
  if (required && value.length < Math.max(min, 1)) throw new InputError(`${label} is required.`);
  if (value && value.length < min) throw new InputError(`${label} must be at least ${min} characters.`);
  if (value.length > max) throw new InputError(`${label} must be ${max} characters or fewer.`);
  return value;
}

function optionalTextField(body, key, { label = 'This field', max = 2000 } = {}) {
  const value = String(body[key] ?? '').trim();
  if (value.length > max) throw new InputError(`${label} must be ${max} characters or fewer.`);
  return value;
}

function parseAmountCents(value, { min = 10000, max = 2500000, label = 'Amount' } = {}) {
  const cleaned = normalizeDigits(value).replace(/[$,\s]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) {
    throw new InputError(`${label} must be a dollar amount, like 1250.00.`);
  }
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isFinite(cents) || cents < min || cents > max) {
    throw new InputError(`${label} must be between ${money(min)} and ${money(max)}.`);
  }
  return cents;
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 10) {
    throw new InputError('Password must be at least 10 characters.');
  }
  if (password.length > 200) throw new InputError('Password is too long.');
}

function validateDob(value) {
  const dob = normalizeDigits(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw new InputError('Enter a valid date of birth.');
  const age = ageFromDob(dob);
  if (age === null || age < 18) throw new InputError('You must be at least 18 years old.');
  if (age > 120) throw new InputError('Enter a valid date of birth.');
  return dob;
}

function decodeUpload(value, { label, allow = UPLOAD_TYPES, maxBytes = config.MAX_FILE_BYTES } = {}) {
  let data = String(value || '').trim();
  if (!data) throw new InputError(`${label} is required.`);
  data = data.replace(/^data:[^;]+;base64,/, '');
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(data)) throw new InputError(`${label} is not valid base64 data.`);
  const compact = data.replace(/\s+/g, '');
  if (compact.length > Math.ceil(maxBytes * 4 / 3) + 16) throw new InputError(`${label} must be 3 MB or smaller.`);
  const buffer = Buffer.from(compact, 'base64');
  if (!buffer.length) throw new InputError(`${label} is empty.`);
  if (buffer.length > maxBytes) throw new InputError(`${label} must be 3 MB or smaller.`);

  let mime = null;
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') mime = 'application/pdf';
  else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) mime = 'image/jpeg';
  else if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) mime = 'image/png';
  if (!mime || !allow.has(mime)) {
    throw new InputError(`${label} must be a PDF, JPG, or PNG file.`);
  }
  return { buffer, mime, size: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
}

function storeDocument({ userId, caseId = null, kind, filename, upload, status = 'pending' }) {
  const id = crypto.randomUUID();
  const storageKey = `${randomHex(24)}.enc`;
  fs.writeFileSync(path.join(config.UPLOAD_DIR, storageKey), encryptBuffer(upload.buffer));
  run(
    `INSERT INTO documents
      (id, user_id, case_id, kind, original_name_enc, mime, size, sha256, storage_key, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, userId, caseId, kind, encrypt(filename), upload.mime, upload.size, upload.sha256, storageKey, status, nowIso()
  );
  return id;
}

function deleteDocument(doc) {
  if (!doc) return;
  try {
    fs.unlinkSync(path.join(config.UPLOAD_DIR, doc.storage_key));
  } catch {
    // best effort
  }
  run('DELETE FROM documents WHERE id = ?', doc.id);
}

/* ------------------------------------------------------------------ */
/* Sessions and CSRF                                                   */
/* ------------------------------------------------------------------ */

function ensureAnonymousCsrf(req, res, cookies) {
  const existing = cookies.cp_csrf;
  if (existing && existing.includes('.')) {
    const [token, signature] = existing.split('.');
    if (token && signature && safeEqual(hmac(token, 'csrf'), signature)) return existing;
  }
  const token = randomToken(32);
  const signed = `${token}.${hmac(token, 'csrf')}`;
  addSetCookie(res, serializeCookie('cp_csrf', signed, { maxAge: config.SESSION_TTL_MS / 1000 }));
  return signed;
}

function createSession(req, res, userId) {
  const token = randomToken(32);
  const id = sha256Hex(token);
  const csrfToken = randomToken(32);
  const now = nowIso();
  const expires = new Date(Date.now() + config.SESSION_TTL_MS).toISOString();
  run(
    'INSERT INTO sessions (id, user_id, csrf_token, created_at, expires_at, ip_hash, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, userId, csrfToken, now, expires, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300)
  );
  addSetCookie(res, serializeCookie('cp_session', token, { maxAge: config.SESSION_TTL_MS / 1000 }));
  return { id, token, csrfToken };
}

function loadContext(req, res) {
  const url = new URL(req.url, config.BASE_URL);
  const cookies = parseCookies(req.headers.cookie);
  const queryLocale = i18n.normalizeLocale(url.searchParams.get('lang'));
  const locale = queryLocale || i18n.localeFromRequest(cookies[config.LOCALE_COOKIE], req.headers['accept-language']);
  const localeInfo = i18n.localeInfo(locale);
  if (queryLocale && res) {
    addSetCookie(res, serializeCookie(config.LOCALE_COOKIE, queryLocale, {
      httpOnly: false,
      maxAge: 365 * 24 * 60 * 60,
    }));
  }
  const ctx = {
    req,
    res,
    url,
    path: url.pathname,
    query: url.searchParams,
    params: {},
    body: {},
    cookies,
    locale,
    localeInfo,
    dir: localeInfo.dir,
    t: i18n.translator(locale),
    user: null,
    session: null,
    profile: null,
    csrf: null,
    ipHash: clientIp(req),
    notice: url.searchParams.get('notice') || null,
    demoCode: url.searchParams.get('demo_code') || null,
  };

  const sessionToken = cookies.cp_session;
  if (sessionToken) {
    const sid = sha256Hex(sessionToken);
    const row = one(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
              u.id, u.email_enc, u.role, u.handle, u.status, u.email_verified_at, u.created_at, u.last_login_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
      sid
    );
    if (row && row.expires_at > nowIso() && row.status === 'active') {
      ctx.session = { id: row.session_id, csrf_token: row.csrf_token };
      ctx.user = decorateUser(row);
      ctx.profile = loadProfile(row.id);
      ctx.csrf = row.csrf_token;
      // Sliding expiration, refreshed at most once per day.
      if (new Date(row.expires_at).getTime() - Date.now() < config.SESSION_TTL_MS - 24 * 60 * 60 * 1000) {
        run('UPDATE sessions SET expires_at = ? WHERE id = ?', new Date(Date.now() + config.SESSION_TTL_MS).toISOString(), sid);
      }
    } else {
      if (row) run('DELETE FROM sessions WHERE id = ?', sid);
      clearCookie(res, 'cp_session');
    }
  }

  if (!ctx.csrf) ctx.csrf = ensureAnonymousCsrf(req, res, cookies);
  return ctx;
}

/* ------------------------------------------------------------------ */
/* HTTP plumbing                                                       */
/* ------------------------------------------------------------------ */

function setSecurityHeaders(req, res, pathname) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; connect-src 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  if (config.IS_PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (PRIVATE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
}

function sendHtml(res, node, status = 200, extraHeaders = {}) {
  const body = str(node);
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...extraHeaders });
  res.end(body);
}

function sendJson(res, value, status = 200, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders });
  res.end(body);
}

function sendText(res, text, status = 200, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...extraHeaders });
  res.end(text);
}

function redirect(res, location, status = 303) {
  res.writeHead(status, { Location: location, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Redirecting to ${location}`);
}

function renderError(ctx, res, status = 500) {
  sendHtml(res, pages.errorPage(ctx), status);
}

function renderNotFound(ctx, res) {
  sendHtml(res, pages.notFound(ctx), 404);
}

function renderForbidden(ctx, res) {
  sendHtml(res, pages.forbidden(ctx), 403);
}

async function readBody(req) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > config.MAX_BODY_BYTES) throw new InputError('Request is too large.', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > config.MAX_BODY_BYTES) throw new InputError('Request is too large.', 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  const buffer = Buffer.concat(chunks);
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type === 'application/json') {
    try {
      const parsed = JSON.parse(buffer.toString('utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      throw new InputError('Invalid JSON body.', 400);
    }
  }
  if (type === 'application/x-www-form-urlencoded' || type === '') {
    const params = new URLSearchParams(buffer.toString('utf8'));
    const out = Object.create(null);
    for (const [key, value] of params) out[key] = value;
    return out;
  }
  throw new InputError('Unsupported content type.', 415);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  // Some local browsers and privacy modes send "Origin: null". In development,
  // allow it so local testing still works; CSRF validation remains enforced.
  if (!config.IS_PROD && origin === 'null') return true;
  const allowed = new Set();
  try {
    allowed.add(new URL(config.BASE_URL).origin);
  } catch {
    // ignore malformed base URL
  }
  // In development, allow the actual Host so localhost and 127.0.0.1 both work.
  // Production must rely on the configured BASE_URL only.
  if (!config.IS_PROD && req.headers.host) {
    allowed.add(`http://${req.headers.host}`);
    allowed.add(`https://${req.headers.host}`);
  }
  return allowed.has(origin);
}

const rateBuckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  if (rateBuckets.size > 20000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.reset < now) rateBuckets.delete(bucketKey);
    }
  }
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.reset < now) {
    bucket = { count: 0, reset: now + windowMs };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= max;
}

function serveStatic(req, res, pathname) {
  if (!pathname.startsWith('/assets/')) return false;
  const relative = pathname.slice('/assets/'.length);
  if (!relative || relative.includes('..') || relative.includes('\\')) return false;
  const publicRoot = path.resolve(config.ROOT, 'public');
  const file = path.resolve(publicRoot, relative);
  if (!file.startsWith(`${publicRoot}${path.sep}`)) return false;
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const type = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': config.IS_PROD ? 'public, max-age=3600' : 'public, max-age=60',
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

const routes = [];

function route(method, pattern, handler) {
  const keys = [];
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([A-Za-z]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  routes.push({ method, regex: new RegExp(`^${escaped}/?$`), keys, handler });
}

function matchRoute(method, pathname) {
  for (const entry of routes) {
    if (entry.method !== method) continue;
    const match = entry.regex.exec(pathname);
    if (!match) continue;
    const params = {};
    entry.keys.forEach((key, index) => {
      try {
        params[key] = decodeURIComponent(match[index + 1]);
      } catch {
        params[key] = match[index + 1];
      }
    });
    return { handler: entry.handler, params };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Auth guards                                                         */
/* ------------------------------------------------------------------ */

function requireAuth(ctx, res) {
  if (ctx.user) return true;
  redirect(res, `/login?next=${encodeURIComponent(`${ctx.path}${ctx.url.search}`)}`);
  return false;
}

function requireRole(ctx, res, roles) {
  if (!ctx.user) {
    redirect(res, `/login?next=${encodeURIComponent(`${ctx.path}${ctx.url.search}`)}`);
    return false;
  }
  if (!roles.includes(ctx.user.role)) {
    renderForbidden(ctx, res);
    return false;
  }
  return true;
}

function requireReviewer(ctx, res) {
  if (!ctx.user) {
    redirect(res, `/login?next=${encodeURIComponent(`${ctx.path}${ctx.url.search}`)}`);
    return false;
  }
  if (!isReviewer(ctx.user)) {
    renderForbidden(ctx, res);
    return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Public routes                                                       */
/* ------------------------------------------------------------------ */

route('GET', '/', (ctx, res) => {
  const featured = all(
    `SELECT c.public_code, c.category, c.region_state, c.household_size, c.urgency, c.amount_cents,
            c.verified_amount_cents, c.public_story, c.status, c.created_at, c.approved_at,
            COALESCE((SELECT SUM(p.amount_cents) FROM payments p WHERE p.case_id = c.id AND p.status IN ('held', 'released')), 0) AS raised_cents
     FROM cases c
     WHERE c.status IN ('verified', 'funded') AND c.public_story IS NOT NULL
     ORDER BY CASE WHEN c.urgency = 'urgent' THEN 0 ELSE 1 END, c.approved_at DESC
     LIMIT 3`
  );
  sendHtml(res, pages.landing(ctx, { stats: stats(), featured }));
});

route('GET', '/cases', (ctx, res) => {
  const category = ctx.query.get('category') || '';
  const state = ctx.query.get('state') || '';
  const sort = ctx.query.get('sort') || 'urgent';
  const filters = {
    category: C.CATEGORY_MAP[category] ? category : '',
    state: C.STATE_MAP[state] ? state : '',
    sort: ['urgent', 'newest', 'smallest'].includes(sort) ? sort : 'urgent',
  };
  const where = ["c.status IN ('verified', 'funded', 'paid')", 'c.public_story IS NOT NULL'];
  const params = [];
  if (filters.category) {
    where.push('c.category = ?');
    params.push(filters.category);
  }
  if (filters.state) {
    where.push('c.region_state = ?');
    params.push(filters.state);
  }
  const order = filters.sort === 'newest'
    ? 'c.approved_at DESC'
    : filters.sort === 'smallest'
      ? 'c.verified_amount_cents ASC'
      : "CASE WHEN c.urgency = 'urgent' THEN 0 ELSE 1 END, c.approved_at DESC";
  const cases = all(
    `SELECT c.public_code, c.category, c.region_state, c.household_size, c.urgency, c.amount_cents,
            c.verified_amount_cents, c.public_story, c.status, c.created_at, c.approved_at,
            COALESCE((SELECT SUM(p.amount_cents) FROM payments p WHERE p.case_id = c.id AND p.status IN ('held', 'released')), 0) AS raised_cents
     FROM cases c WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 60`,
    ...params
  );
  const total = Number(one(`SELECT COUNT(*) AS n FROM cases c WHERE ${where.join(' AND ')}`, ...params).n);
  sendHtml(res, pages.casesIndex(ctx, { cases, filters, total }));
});

route('GET', '/cases/:code', (ctx, res) => {
  const row = caseByCode(ctx.params.code);
  if (!row) return renderNotFound(ctx, res);
  const owner = ctx.user && ctx.user.id === row.user_id;
  const reviewer = isReviewer(ctx.user);
  if (!PUBLIC_CASE_STATUSES.has(row.status) && !owner && !reviewer) return renderNotFound(ctx, res);
  if (!PUBLIC_CASE_STATUSES.has(row.status)) {
    if (owner) return redirect(res, `/recipient/cases/${row.public_code}`);
    return redirect(res, `/review/cases/${row.public_code}`);
  }
  sendHtml(res, pages.caseDetail(ctx, {
    c: publicCase(row),
    raised: Number(row.raised_cents),
    isOwner: owner,
    isReviewer: reviewer,
  }));
});

route('GET', '/legal/privacy', (ctx, res) => sendHtml(res, pages.privacyPage(ctx)));
route('GET', '/legal/terms', (ctx, res) => sendHtml(res, pages.termsPage(ctx)));
route('GET', '/safety', (ctx, res) => sendHtml(res, pages.safetyPage(ctx)));

route('GET', '/robots.txt', (ctx, res) => {
  sendText(res, 'User-agent: *\nDisallow: /recipient\nDisallow: /review\nDisallow: /settings\nDisallow: /verify\nDisallow: /donor\nDisallow: /payments\nDisallow: /documents\nDisallow: /login\nDisallow: /register\n');
});

route('GET', '/healthz', (ctx, res) => sendJson(res, { ok: true }));

function switchLanguage(ctx, res, value) {
  const locale = i18n.normalizeLocale(value);
  if (!locale) return renderNotFound(ctx, res);
  let next = safeNext(ctx.query.get('next'), '/');
  // A `?lang=` override in the return URL would fight the cookie we just set.
  try {
    const target = new URL(next, config.BASE_URL);
    target.searchParams.delete('lang');
    next = `${target.pathname}${target.search}`;
  } catch {
    next = '/';
  }
  addSetCookie(res, serializeCookie(config.LOCALE_COOKIE, locale, {
    httpOnly: false,
    maxAge: 365 * 24 * 60 * 60,
  }));
  redirect(res, next);
}

route('GET', '/language/:locale', (ctx, res) => switchLanguage(ctx, res, ctx.params.locale));

// Short, memorable aliases so a direct URL such as /ar always selects Arabic.
const LANGUAGE_ALIASES = {
  en: 'en',
  english: 'en',
  ar: 'ar',
  arabic: 'ar',
  ku: 'ckb',
  kurdish: 'ckb',
  ckb: 'ckb',
};
for (const [alias, locale] of Object.entries(LANGUAGE_ALIASES)) {
  route('GET', `/${alias}`, (ctx, res) => switchLanguage(ctx, res, locale));
}

route('GET', '/cashout', (ctx, res) => {
  sendHtml(res, pages.cashoutPublic(ctx));
});

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */

route('GET', '/login', (ctx, res) => {
  if (ctx.user) return redirect(res, '/');
  sendHtml(res, pages.login(ctx, { next: safeNext(ctx.query.get('next'), '') }));
});

route('POST', '/login', async (ctx, res) => {
  const email = normalizeEmail(ctx.body.email);
  const password = String(ctx.body.password || '');
  const next = safeNext(ctx.body.next, '');
  const ipKey = `login:${ctx.ipHash}:${hmac(email, 'login')}`;
  if (!rateLimit(ipKey, 8, 15 * 60 * 1000) || !rateLimit(`login-ip:${ctx.ipHash}`, 30, 60 * 60 * 1000)) {
    return sendHtml(res, pages.login(ctx, { error: 'Too many sign-in attempts. Try again in a few minutes.', email, next }), 429);
  }
  const row = loadUserByEmail(email);
  const valid = row
    ? verifyPassword(password, row.password_hash)
    : (verifyPassword(password, DUMMY_PASSWORD_HASH), false);
  if (!valid || !row || row.status !== 'active') {
    audit({ ...ctx, user: row ? decorateUser(row) : null }, 'auth.login_failed', 'user', row ? row.id : null);
    return sendHtml(res, pages.login(ctx, { error: 'Email or password is incorrect.', email, next }), 401);
  }
  if (ctx.session) run('DELETE FROM sessions WHERE id = ?', ctx.session.id);
  createSession(ctx.req, res, row.id);
  run('UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(), row.id);
  ctx.user = decorateUser(row);
  audit(ctx, 'auth.login', 'user', row.id);
  redirect(res, next || (row.role === 'recipient' ? '/recipient' : row.role === 'donor' ? '/donor' : '/review'));
});

route('GET', '/register', (ctx, res) => {
  if (ctx.user) return redirect(res, '/');
  const role = ctx.query.get('role') === 'donor' ? 'donor' : 'recipient';
  sendHtml(res, pages.register(ctx, { role }));
});

route('POST', '/register', async (ctx, res) => {
  const role = ctx.body.role === 'donor' ? 'donor' : ctx.body.role === 'recipient' ? 'recipient' : null;
  const values = { email: normalizeEmail(ctx.body.email) };
  const fail = (message, status = 400) => sendHtml(res, pages.register(ctx, { error: message, values, role: role || 'recipient' }), status);
  if (!rateLimit(`register:${ctx.ipHash}`, 5, 60 * 60 * 1000)) {
    return fail('Too many account attempts from this connection. Try again later.', 429);
  }
  try {
    if (!role) throw new InputError('Choose whether you are here to get help or support cases.');
    if (!isValidEmail(values.email)) throw new InputError('Enter a valid email address.');
    validatePassword(ctx.body.password);
    if (ctx.body.password !== ctx.body.password2) throw new InputError('Passwords do not match.');
    if (values.email && ctx.body.password.toLowerCase() === values.email.toLowerCase()) {
      throw new InputError('Choose a password that is not your email address.');
    }
    if (ctx.body.terms !== 'yes' || ctx.body.privacy !== 'yes' || ctx.body.age !== 'yes') {
      throw new InputError('You must accept the terms, privacy notice, and age confirmation.');
    }
    if (loadUserByEmail(values.email)) {
      throw new InputError('An account with that email may already exist. Try logging in instead.');
    }

    const userId = crypto.randomUUID();
    const now = nowIso();
    const handle = uniqueHandle(role);
    tx(() => {
      run(
        `INSERT INTO users (id, email_enc, email_hash, password_hash, role, handle, status, email_verified_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?)`,
        userId, encrypt(values.email), hmac(values.email, 'email'), hashPassword(ctx.body.password), role, handle, now
      );
      run('INSERT INTO profiles (user_id, identity_status) VALUES (?, ?)', userId, 'unstarted');
      for (const kind of ['terms', 'privacy']) {
        run(
          'INSERT INTO consents (id, user_id, kind, version, granted_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)',
          crypto.randomUUID(), userId, kind, '2026-01', now, ctx.ipHash
        );
      }
    });

    const token = randomToken(32);
    run(
      'INSERT INTO tokens (id, user_id, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      sha256Hex(token), userId, 'email_verify', new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), now
    );

    if (ctx.session) run('DELETE FROM sessions WHERE id = ?', ctx.session.id);
    createSession(ctx.req, res, userId);
    const row = one('SELECT * FROM users WHERE id = ?', userId);
    ctx.user = decorateUser(row);
    ctx.profile = loadProfile(userId);
    audit(ctx, 'auth.register', 'user', userId, { role });
    redirect(res, `/verify?notice=account_created`);
  } catch (error) {
    if (error instanceof InputError) return fail(error.message, error.status);
    throw error;
  }
});

route('POST', '/logout', (ctx, res) => {
  if (ctx.session) run('DELETE FROM sessions WHERE id = ?', ctx.session.id);
  clearCookie(res, 'cp_session');
  if (ctx.user) audit(ctx, 'auth.logout', 'user', ctx.user.id);
  redirect(res, '/?notice=logged_out');
});

route('GET', '/verify-email', (ctx, res) => {
  const token = String(ctx.query.get('token') || '');
  if (!token) return redirect(res, '/login');
  const tokenHash = sha256Hex(token);
  const row = one(
    "SELECT * FROM tokens WHERE id = ? AND kind = 'email_verify' AND used_at IS NULL AND expires_at > ?",
    tokenHash, nowIso()
  );
  if (!row) {
    return sendHtml(res, pages.login(ctx, { error: 'That verification link is invalid or has expired. Sign in and request a new one.' }), 400);
  }
  run('UPDATE tokens SET used_at = ? WHERE id = ?', nowIso(), tokenHash);
  run('UPDATE users SET email_verified_at = ? WHERE id = ? AND email_verified_at IS NULL', nowIso(), row.user_id);
  const userRow = one('SELECT * FROM users WHERE id = ?', row.user_id);
  audit({ ...ctx, user: userRow ? decorateUser(userRow) : null }, 'verify.email', 'user', row.user_id);
  redirect(res, ctx.user ? '/verify?notice=email_verified' : '/login?notice=email_verified');
});

/* ------------------------------------------------------------------ */
/* Recipient verification                                              */
/* ------------------------------------------------------------------ */

route('GET', '/verify', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  if (isReviewer(ctx.user)) return redirect(res, '/review');
  const verification = verificationState(ctx.user, ctx.profile);
  const phoneRow = one('SELECT * FROM phone_codes WHERE user_id = ? AND expires_at > ?', ctx.user.id, nowIso());
  const base = {
    profile: { ...ctx.profile, email_verified_at: ctx.user.email_verified_at },
    emailVerified: verification.email,
    phoneVerified: verification.phone,
    phonePending: Boolean(phoneRow),
  };
  if (ctx.user.role === 'donor') {
    return sendHtml(res, pages.verifyCenter(ctx, {
      ...base,
      identityStatus: 'verified',
      pendingDocs: [],
      blockers: [],
      isRecipient: false,
    }));
  }
  sendHtml(res, pages.verifyCenter(ctx, {
    ...base,
    identityStatus: ctx.profile ? ctx.profile.identity_status : 'unstarted',
    pendingDocs: documentsForUser(ctx.user.id, ['gov_id', 'selfie']).filter((doc) => doc.status === 'pending'),
    blockers: verification.blockers,
    isRecipient: true,
  }));
});

route('POST', '/verify/phone/send', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  if (!rateLimit(`phone:${ctx.user.id}`, 5, 60 * 60 * 1000)) {
    return redirect(res, '/verify?notice=phone_rate');
  }
  const rawPhone = normalizeDigits(ctx.body.phone).replace(/[^\d+]/g, '');
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return redirect(res, '/verify?notice=phone_invalid');
  }
  const phone = rawPhone.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+1${digits}` : `+${digits}`;
  const code = String(crypto.randomInt(100000, 1000000));
  run(
    `INSERT INTO phone_codes (user_id, code_hash, phone_enc, expires_at, attempts, created_at)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, phone_enc = excluded.phone_enc,
       expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at`,
    ctx.user.id, sha256Hex(`${ctx.user.id}:${code}`), encrypt(phone), new Date(Date.now() + 10 * 60 * 1000).toISOString(), nowIso()
  );
  audit(ctx, 'verify.phone_sent', 'user', ctx.user.id);
  const suffix = config.DEMO_MODE ? `&demo_code=${code}` : '';
  redirect(res, `/verify?notice=phone_sent${suffix}`);
});

route('POST', '/verify/phone/confirm', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const code = normalizeDigits(ctx.body.code).trim();
  if (!/^\d{6}$/.test(code)) return redirect(res, '/verify?notice=phone_invalid');
  const row = one('SELECT * FROM phone_codes WHERE user_id = ?', ctx.user.id);
  if (!row || row.expires_at <= nowIso()) {
    if (row) run('DELETE FROM phone_codes WHERE user_id = ?', ctx.user.id);
    return redirect(res, '/verify?notice=phone_expired');
  }
  if (row.attempts >= 5) {
    run('DELETE FROM phone_codes WHERE user_id = ?', ctx.user.id);
    return redirect(res, '/verify?notice=phone_expired');
  }
  if (!safeEqual(sha256Hex(`${ctx.user.id}:${code}`), row.code_hash)) {
    run('UPDATE phone_codes SET attempts = attempts + 1 WHERE user_id = ?', ctx.user.id);
    return redirect(res, '/verify?notice=phone_bad');
  }
  tx(() => {
    run('UPDATE profiles SET phone_enc = ?, phone_verified_at = ? WHERE user_id = ?', row.phone_enc, nowIso(), ctx.user.id);
    run('DELETE FROM phone_codes WHERE user_id = ?', ctx.user.id);
  });
  audit(ctx, 'verify.phone', 'user', ctx.user.id);
  redirect(res, '/verify?notice=phone_verified');
});

route('POST', '/verify/identity', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const verification = verificationState(ctx.user, ctx.profile);
  if (!verification.email) return redirect(res, '/verify?notice=verify_email_first');
  if (ctx.profile && ['pending', 'verified'].includes(ctx.profile.identity_status)) {
    return redirect(res, '/verify?notice=identity_already');
  }
  try {
    const legalName = textField(ctx.body, 'legal_name', { label: 'Legal name', min: 2, max: 120 });
    const dob = validateDob(ctx.body.dob);
    const state = String(ctx.body.region_state || '');
    if (!C.STATE_MAP[state]) throw new InputError('Choose a valid state.');
    if (ctx.body.identity_consent !== 'yes') throw new InputError('Consent is required to process identity documents.');
    const govId = decodeUpload(ctx.body.gov_id_data, { label: 'Government ID' });
    const selfie = decodeUpload(ctx.body.selfie_data, { label: 'Selfie', allow: new Set(['image/jpeg', 'image/png']) });

    const fingerprint = hmac(`${legalName.toLowerCase()}|${dob}`, 'identity');
    tx(() => {
      run(
        `UPDATE profiles SET legal_name_enc = ?, dob_enc = ?, region_state = ?, identity_status = 'pending',
           identity_fingerprint = ?, identity_review_note = NULL, identity_reviewed_at = NULL WHERE user_id = ?`,
        encrypt(legalName), encrypt(dob), state, fingerprint, ctx.user.id
      );
      storeDocument({ userId: ctx.user.id, kind: 'gov_id', filename: 'government-id', upload: govId });
      storeDocument({ userId: ctx.user.id, kind: 'selfie', filename: 'selfie', upload: selfie });
    });
    audit(ctx, 'identity.submitted', 'user', ctx.user.id, { state });
    redirect(res, '/verify?notice=identity_submitted');
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const verification2 = verificationState(ctx.user, ctx.profile);
    return sendHtml(res, pages.verifyCenter(ctx, {
      profile: { ...ctx.profile, email_verified_at: ctx.user.email_verified_at },
      emailVerified: verification2.email,
      phoneVerified: verification2.phone,
      identityStatus: ctx.profile ? ctx.profile.identity_status : 'unstarted',
      pendingDocs: [],
      phonePending: false,
      blockers: verification2.blockers,
      isRecipient: true,
      error: error.message,
    }), 400);
  }
});

/* ------------------------------------------------------------------ */
/* Recipient dashboard and cases                                       */
/* ------------------------------------------------------------------ */

route('GET', '/recipient', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const verification = verificationState(ctx.user, ctx.profile);
  const cases = all(
    `SELECT c.*, COALESCE((SELECT SUM(p.amount_cents) FROM payments p WHERE p.case_id = c.id AND p.status IN ('held', 'released')), 0) AS raised_cents
     FROM cases c WHERE c.user_id = ? ORDER BY c.created_at DESC`,
    ctx.user.id
  ).map(decryptCase);
  sendHtml(res, pages.recipientDashboard(ctx, { profile: ctx.profile, cases, verification, blockers: verification.blockers }));
});

route('GET', '/recipient/cases/new', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const verification = verificationState(ctx.user, ctx.profile);
  if (verification.blockers.length) return redirect(res, '/verify');
  sendHtml(res, pages.caseForm(ctx, { mode: 'new', caseData: {}, docs: [] }));
});

route('POST', '/recipient/cases/new', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const verification = verificationState(ctx.user, ctx.profile);
  if (verification.blockers.length) return redirect(res, '/verify');
  try {
    const parsed = parseCaseForm(ctx, true);
    const activeCount = one(
      `SELECT COUNT(*) AS n FROM cases WHERE user_id = ? AND status IN ('submitted', 'under_review', 'verified', 'funded')`,
      ctx.user.id
    ).n;
    if (activeCount >= 2) throw new InputError('You can have at most two active cases. Close or complete one before posting another.');
    const duplicate = one(
      "SELECT public_code FROM cases WHERE creditor_fingerprint = ? AND status IN ('submitted', 'under_review', 'verified', 'funded') AND user_id != ? LIMIT 1",
      parsed.creditorFingerprint, ctx.user.id
    );
    const caseId = crypto.randomUUID();
    const code = uniqueCaseCode();
    const now = nowIso();
    tx(() => {
      run(
        `INSERT INTO cases
          (id, public_code, user_id, category, creditor_type, creditor_name_enc, creditor_fingerprint,
           account_last4, amount_cents, verified_amount_cents, region_state, household_size, urgency,
           payout_route, private_story_enc, public_story, status, verification_level, submitted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'submitted', 'documents_pending', ?, ?, ?)`,
        caseId, code, ctx.user.id, parsed.category, parsed.creditorType, encrypt(parsed.creditorName),
        parsed.creditorFingerprint, parsed.last4, parsed.amountCents, parsed.state, parsed.household,
        parsed.urgency, parsed.payoutRoute, encrypt(parsed.privateStory), parsed.publicStory, now, now, now
      );
      storeDocument({
        userId: ctx.user.id,
        caseId,
        kind: 'debt_statement',
        filename: 'creditor-statement',
        upload: parsed.statement,
      });
    });
    audit(ctx, 'case.created', 'case', caseId, { category: parsed.category, amount_cents: parsed.amountCents, duplicate: Boolean(duplicate) });
    redirect(res, `/recipient/cases/${code}?notice=case_submitted`);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return sendHtml(res, pages.caseForm(ctx, {
      mode: 'new',
      caseData: {},
      docs: [],
      error: error.message,
      values: ctx.body,
    }), 400);
  }
});

function parseCaseForm(ctx, requireStatement) {
  const category = String(ctx.body.category || '');
  const creditorType = String(ctx.body.creditor_type || '');
  const state = String(ctx.body.region_state || '');
  if (!C.CATEGORY_MAP[category]) throw new InputError('Choose a valid debt type.');
  if (!C.CREDITOR_MAP[creditorType]) throw new InputError('Choose a valid creditor type.');
  if (!C.STATE_MAP[state]) throw new InputError('Choose a valid state.');
  const creditorName = textField(ctx.body, 'creditor_name', { label: 'Creditor name', min: 2, max: 120 });
  const last4 = normalizeDigits(ctx.body.account_last4).trim();
  if (last4 && !/^\d{4}$/.test(last4)) throw new InputError('Account ending must be exactly four digits.');
  const amountCents = parseAmountCents(ctx.body.amount, { min: 10000, max: 2500000, label: 'Past-due balance' });
  const household = Number(normalizeDigits(ctx.body.household_size));
  if (!Number.isInteger(household) || household < 1 || household > 12) throw new InputError('Household size must be between 1 and 12.');
  const urgency = ctx.body.urgency === 'urgent' ? 'urgent' : 'standard';
  const payoutRoute = ctx.body.payout_route === 'recipient' ? 'recipient' : 'creditor';
  const privateStory = textField(ctx.body, 'private_story', { label: 'Private story', min: 20, max: 3000 });
  const publicStory = textField(ctx.body, 'public_story', { label: 'Public story', min: 80, max: 1200 });
  if (ctx.body.attest_own !== 'yes' || ctx.body.attest_truth !== 'yes' || ctx.body.attest_public !== 'yes' || ctx.body.attest_no_fee !== 'yes') {
    throw new InputError('All attestations are required.');
  }
  const pii = findPii(publicStory, ctx.profile ? ctx.profile.legal_name : null);
  if (pii) throw new InputError(`The public story appears to contain ${pii}. Remove identifying details before submitting.`);

  let statement = null;
  if (requireStatement || ctx.body.debt_statement_data) {
    statement = decodeUpload(ctx.body.debt_statement_data, { label: 'Creditor statement' });
  }

  return {
    category,
    creditorType,
    creditorName,
    creditorFingerprint: hmac(`${creditorName.toLowerCase()}|${last4}`, 'creditor'),
    last4,
    amountCents,
    state,
    household,
    urgency,
    payoutRoute,
    privateStory,
    publicStory,
    statement,
  };
}

route('GET', '/recipient/cases/:code', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const row = caseByCode(ctx.params.code);
  if (!row || row.user_id !== ctx.user.id) return renderNotFound(ctx, res);
  const c = decryptCase(row);
  sendHtml(res, pages.recipientCase(ctx, {
    c,
    raised: Number(row.raised_cents),
    docs: documentsForCase(row.id),
  }));
});

route('GET', '/recipient/cases/:code/edit', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const row = caseByCode(ctx.params.code);
  if (!row || row.user_id !== ctx.user.id) return renderNotFound(ctx, res);
  if (!['submitted', 'rejected'].includes(row.status)) {
    return redirect(res, `/recipient/cases/${row.public_code}`);
  }
  sendHtml(res, pages.caseForm(ctx, { mode: 'edit', caseData: decryptCase(row), docs: documentsForCase(row.id) }));
});

route('POST', '/recipient/cases/:code/edit', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const row = caseByCode(ctx.params.code);
  if (!row || row.user_id !== ctx.user.id) return renderNotFound(ctx, res);
  if (!['submitted', 'rejected'].includes(row.status)) {
    return redirect(res, `/recipient/cases/${row.public_code}`);
  }
  try {
    const parsed = parseCaseForm(ctx, false);
    const now = nowIso();
    tx(() => {
      run(
        `UPDATE cases SET category = ?, creditor_type = ?, creditor_name_enc = ?, creditor_fingerprint = ?,
           account_last4 = ?, amount_cents = ?, verified_amount_cents = NULL, region_state = ?, household_size = ?,
           urgency = ?, payout_route = ?, private_story_enc = ?, public_story = ?, status = 'submitted', verification_level = 'documents_pending',
           review_note = NULL, reviewed_by = NULL, reviewed_at = NULL, submitted_at = ?, updated_at = ?
         WHERE id = ?`,
        parsed.category, parsed.creditorType, encrypt(parsed.creditorName), parsed.creditorFingerprint,
        parsed.last4, parsed.amountCents, parsed.state, parsed.household, parsed.urgency, parsed.payoutRoute,
        encrypt(parsed.privateStory), parsed.publicStory, now, now, row.id
      );
      if (parsed.statement) {
        const oldDocs = all("SELECT * FROM documents WHERE case_id = ? AND kind = 'debt_statement'", row.id);
        for (const doc of oldDocs) deleteDocument(doc);
        storeDocument({
          userId: ctx.user.id,
          caseId: row.id,
          kind: 'debt_statement',
          filename: 'creditor-statement',
          upload: parsed.statement,
        });
      }
    });
    audit(ctx, 'case.updated', 'case', row.id, { amount_cents: parsed.amountCents });
    redirect(res, `/recipient/cases/${row.public_code}?notice=case_updated`);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return sendHtml(res, pages.caseForm(ctx, {
      mode: 'edit',
      caseData: decryptCase(row),
      docs: documentsForCase(row.id),
      error: error.message,
      values: ctx.body,
    }), 400);
  }
});

/* ------------------------------------------------------------------ */
/* Recipient cash-out                                                  */
/* ------------------------------------------------------------------ */

route('GET', '/recipient/cashout', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const accounts = payoutAccountsFor(ctx.user.id);
  const cashouts = cashoutsFor(ctx.user.id);
  const available = cashoutAvailableCents(ctx.user.id);
  const fundedCases = all(
    `SELECT c.public_code, c.category, c.status,
            COALESCE((SELECT SUM(p.amount_cents) FROM payments p
                      WHERE p.case_id = c.id AND p.status IN ('held', 'released')
                        AND p.release_destination = 'recipient'), 0) AS cashout_cents,
            (SELECT co.status FROM cashouts co WHERE co.case_id = c.id
             ORDER BY co.created_at DESC LIMIT 1) AS cashout_status
     FROM cases c
     WHERE c.user_id = ? AND c.payout_route = 'recipient' AND c.status IN ('funded', 'paid')
     ORDER BY c.updated_at DESC`,
    ctx.user.id
  );
  sendHtml(res, pages.cashoutDashboard(ctx, { accounts, cashouts, available, fundedCases }));
});

route('POST', '/recipient/cashout/accounts', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  try {
    const method = String(ctx.body.method || '');
    if (!C.PAYOUT_METHOD_MAP[method]) throw new InputError('Choose a valid cash-out method.');
    const accountName = textField(ctx.body, 'account_name', { label: 'Account holder name', min: 2, max: 120 });
    const rawNumber = normalizeDigits(ctx.body.account_number).replace(/[\s-]/g, '');
    if (!/^[A-Za-z0-9]{4,64}$/.test(rawNumber)) {
      throw new InputError('Enter a valid card, account, or IBAN number.');
    }
    const bankName = optionalTextField(ctx.body, 'bank_name', { label: 'Bank name', max: 120 });
    if (method === 'bank' && bankName.length < 2) throw new InputError('Enter the Iraqi bank name.');
    const branch = optionalTextField(ctx.body, 'branch', { label: 'Branch', max: 120 });
    const phone = normalizeDigits(optionalTextField(ctx.body, 'phone', { label: 'Linked phone', max: 40 }));
    if (phone && !/^[+0-9 ()-]{6,40}$/.test(phone)) throw new InputError('Enter a valid phone number.');
    const existing = one('SELECT COUNT(*) AS n FROM payout_accounts WHERE user_id = ?', ctx.user.id).n;
    const id = crypto.randomUUID();
    const now = nowIso();
    tx(() => {
      if (ctx.body.is_default === 'yes' || Number(existing) === 0) {
        run('UPDATE payout_accounts SET is_default = 0 WHERE user_id = ?', ctx.user.id);
      }
      run(
        `INSERT INTO payout_accounts
          (id, user_id, method, account_name_enc, account_number_enc, account_last4, bank_name_enc,
           branch_enc, phone_enc, status, is_default, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        id, ctx.user.id, method, encrypt(accountName), encrypt(rawNumber), rawNumber.slice(-4),
        bankName ? encrypt(bankName) : null, branch ? encrypt(branch) : null, phone ? encrypt(phone) : null,
        ctx.body.is_default === 'yes' || Number(existing) === 0 ? 1 : 0, now
      );
    });
    audit(ctx, 'payout_account.created', 'payout_account', id, { method });
    redirect(res, '/recipient/cashout?notice=payout_account_saved');
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const accounts = payoutAccountsFor(ctx.user.id);
    const cashouts = cashoutsFor(ctx.user.id);
    return sendHtml(res, pages.cashoutDashboard(ctx, {
      accounts,
      cashouts,
      available: cashoutAvailableCents(ctx.user.id),
      fundedCases: [],
      error: error.message,
    }), 400);
  }
});

route('POST', '/recipient/cashout/accounts/:id/default', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const account = one('SELECT * FROM payout_accounts WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!account) return renderNotFound(ctx, res);
  tx(() => {
    run('UPDATE payout_accounts SET is_default = 0 WHERE user_id = ?', ctx.user.id);
    run('UPDATE payout_accounts SET is_default = 1 WHERE id = ?', account.id);
  });
  redirect(res, '/recipient/cashout');
});

route('POST', '/recipient/cashout/accounts/:id/delete', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const account = one('SELECT * FROM payout_accounts WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!account) return renderNotFound(ctx, res);
  const used = one('SELECT COUNT(*) AS n FROM cashouts WHERE account_id = ?', account.id).n;
  if (Number(used) > 0) {
    return redirect(res, '/recipient/cashout?notice=review_invalid');
  }
  run('DELETE FROM payout_accounts WHERE id = ?', account.id);
  audit(ctx, 'payout_account.deleted', 'payout_account', account.id, { method: account.method });
  redirect(res, '/recipient/cashout?notice=payout_account_deleted');
});

route('POST', '/recipient/cashout', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const fail = (message) => {
    const accounts = payoutAccountsFor(ctx.user.id);
    const cashouts = cashoutsFor(ctx.user.id);
    return sendHtml(res, pages.cashoutDashboard(ctx, {
      accounts,
      cashouts,
      available: cashoutAvailableCents(ctx.user.id),
      fundedCases: [],
      error: message,
    }), 400);
  };
  try {
    if (ctx.body.confirm !== 'yes') throw new InputError('Confirm that the account details are correct.');
    const account = one(
      'SELECT * FROM payout_accounts WHERE id = ? AND user_id = ?',
      String(ctx.body.account_id || ''), ctx.user.id
    );
    if (!account) throw new InputError('Choose one of your cash-out accounts.');
    if (account.status === 'rejected') throw new InputError('That account was rejected. Add a new account or contact support.');
    const available = cashoutAvailableCents(ctx.user.id);
    if (available < 1000) throw new InputError('No cash-out balance is available yet.');
    const amountCents = parseAmountCents(ctx.body.amount, {
      min: 0,
      max: 1000000,
      label: 'Cash-out amount',
    });
    if (amountCents < 1000) throw new InputError(`Cash-out amount must be at least ${money(1000)}.`);
    if (amountCents > available) throw new InputError(`The maximum available is ${money(available)}.`);
    const note = optionalTextField(ctx.body, 'note', { label: 'Note', max: 500 });
    const id = crypto.randomUUID();
    const code = uniqueCashoutCode();
    const reference = `REF-${randomCode(8)}`;
    const now = nowIso();
    run(
      `INSERT INTO cashouts
        (id, public_code, user_id, account_id, amount_cents, status, reference, note_enc, created_at)
       VALUES (?, ?, ?, ?, ?, 'requested', ?, ?, ?)`,
      id, code, ctx.user.id, account.id, amountCents, reference, note ? encrypt(note) : null, now
    );
    audit(ctx, 'cashout.requested', 'cashout', id, { amount_cents: amountCents, method: account.method });
    redirect(res, '/recipient/cashout?notice=cashout_requested');
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return fail(error.message);
  }
});

route('POST', '/recipient/cashout/:code/cancel', (ctx, res) => {
  if (!requireRole(ctx, res, ['recipient'])) return;
  const cashout = one(
    'SELECT * FROM cashouts WHERE public_code = ? AND user_id = ?',
    ctx.params.code, ctx.user.id
  );
  if (!cashout) return renderNotFound(ctx, res);
  if (!['requested', 'approved'].includes(cashout.status)) {
    return redirect(res, '/recipient/cashout?notice=review_locked');
  }
  run("UPDATE cashouts SET status = 'cancelled' WHERE id = ?", cashout.id);
  audit(ctx, 'cashout.cancelled', 'cashout', cashout.id, {});
  redirect(res, '/recipient/cashout?notice=cashout_cancelled');
});

/* ------------------------------------------------------------------ */
/* Donor, pledges, receipts                                            */
/* ------------------------------------------------------------------ */

route('GET', '/donor', (ctx, res) => {
  if (!requireRole(ctx, res, ['donor'])) return;
  const payments = all(
    `SELECT p.*, c.public_code AS case_code, c.category, c.region_state
     FROM payments p JOIN cases c ON c.id = p.case_id
     WHERE p.donor_id = ? ORDER BY p.created_at DESC`,
    ctx.user.id
  );
  const summary = payments.reduce((acc, payment) => {
    if (['held', 'released'].includes(payment.status)) acc.total += Number(payment.amount_cents);
    if (payment.status === 'held') acc.held += Number(payment.amount_cents);
    if (payment.status === 'released') acc.released += Number(payment.amount_cents);
    return acc;
  }, { total: 0, held: 0, released: 0 });
  sendHtml(res, pages.donorDashboard(ctx, { payments, summary }));
});

route('GET', '/cases/:code/pledge', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const row = caseByCode(ctx.params.code);
  if (!row) return renderNotFound(ctx, res);
  if (row.user_id === ctx.user.id) return redirect(res, `/cases/${row.public_code}?notice=self_pledge`);
  if (row.status !== 'verified') return redirect(res, `/cases/${row.public_code}`);
  if (!ctx.user.email_verified_at) return redirect(res, '/verify?notice=verify_email_first');
  if (!ctx.profile || !ctx.profile.phone_verified_at) return redirect(res, '/verify?notice=verify_phone_first');
  const goal = Number(row.verified_amount_cents || row.amount_cents);
  if (Number(row.raised_cents) >= goal) return redirect(res, `/cases/${row.public_code}`);
  const amount = ctx.query.get('amount') || '';
  sendHtml(res, pages.pledgePage(ctx, { c: publicCase(row), raised: Number(row.raised_cents), amount }));
});

route('POST', '/cases/:code/pledge', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  if (!rateLimit(`pledge:${ctx.user.id}`, 10, 10 * 60 * 1000)) {
    return sendHtml(res, pages.errorPage(ctx), 429);
  }
  const row = caseByCode(ctx.params.code);
  if (!row) return renderNotFound(ctx, res);
  const fail = (message, status = 400) => sendHtml(res, pages.pledgePage(ctx, {
    c: publicCase(row),
    raised: Number(row.raised_cents),
    amount: ctx.body.amount,
    error: message,
  }), status);

  try {
    // Idempotency is checked before mutable case-state checks so a retried
    // submission still lands on the original receipt after a case is funded.
    const idempotencyKey = String(ctx.body.idempotency_key || '');
    if (!/^[A-Za-z0-9-]{10,80}$/.test(idempotencyKey)) throw new InputError('Invalid payment request. Refresh the page and try again.');
    const existing = one('SELECT public_code FROM payments WHERE donor_id = ? AND idempotency_key = ?', ctx.user.id, idempotencyKey);
    if (existing) return redirect(res, `/payments/${existing.public_code}`);

    if (row.user_id === ctx.user.id) throw new InputError('You cannot pledge to your own case.');
    if (row.status !== 'verified') throw new InputError('This case is not currently accepting pledges.');
    if (!ctx.user.email_verified_at) throw new InputError('Verify your email before pledging. You can do that from the verification page.');
    if (!ctx.profile || !ctx.profile.phone_verified_at) throw new InputError('Verify your phone number before pledging. You can do that from the verification page.');
    if (ctx.body.ack !== 'yes' || ctx.body.no_contact !== 'yes') throw new InputError('Please confirm both pledge acknowledgements.');

    const goal = Number(row.verified_amount_cents || row.amount_cents);
    const raised = Number(row.raised_cents);
    const remaining = Math.max(0, goal - raised);
    if (remaining <= 0) throw new InputError('This case is fully pledged and is awaiting creditor confirmation.');
    // If only a few dollars remain, allow the exact remaining balance even
    // though the normal minimum pledge is $10.
    const minimumPledge = Math.min(1000, remaining);
    const amountCents = parseAmountCents(ctx.body.amount, {
      min: minimumPledge,
      max: Math.min(remaining, 1000000),
      label: 'Pledge amount',
    });
    if (amountCents > remaining) throw new InputError(`Only ${money(remaining)} remains on this case.`);

    const daily = Number(one(
      "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payments WHERE donor_id = ? AND status IN ('held', 'released') AND created_at > ?",
      ctx.user.id, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    ).total);
    if (daily + amountCents > 1000000) throw new InputError('This pledge would exceed the $10,000 daily pledge limit. Contact support for larger gifts.');

    const brand = String(ctx.body.card_brand || '').toLowerCase();
    const last4 = String(ctx.body.card_last4 || '');
    const processorRef = String(ctx.body.processor_ref || '');
    if (!['visa', 'mastercard', 'amex', 'discover', 'demo'].includes(brand)) {
      throw new InputError('The payment method was not tokenized. Enable JavaScript and try again.');
    }
    if (!/^\d{4}$/.test(last4)) throw new InputError('The payment method was not tokenized. Enable JavaScript and try again.');
    if (!/^demo_tok_[A-Za-z0-9_-]{8,100}$/.test(processorRef)) {
      throw new InputError('The payment method was not tokenized. Enable JavaScript and try again.');
    }

    const feeCents = ctx.body.cover_fees === 'yes' ? Math.round(amountCents * 0.029) + 30 : 0;
    const paymentId = crypto.randomUUID();
    const publicCode = uniquePaymentCode('public_code', 'PM', 'payments');
    const receiptCode = uniquePaymentCode('receipt_code', 'RCPT', 'payments');
    const now = nowIso();
    const releaseDestination = row.payout_route === 'recipient' ? 'recipient' : 'creditor';
    tx(() => {
      run(
        `INSERT INTO payments
          (id, public_code, case_id, donor_id, amount_cents, fee_cents, status, processor, processor_ref,
           card_brand, card_last4, idempotency_key, receipt_code, release_destination, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'held', 'demo', ?, ?, ?, ?, ?, ?, ?)`,
        paymentId, publicCode, row.id, ctx.user.id, amountCents, feeCents, processorRef, brand, last4,
        idempotencyKey, receiptCode, releaseDestination, now
      );
      const newRaised = raised + amountCents;
      if (newRaised >= goal) {
        run("UPDATE cases SET status = 'funded', updated_at = ? WHERE id = ?", now, row.id);
      }
    });
    audit(ctx, 'payment.created', 'payment', paymentId, { case_code: row.public_code, amount_cents: amountCents, fee_cents: feeCents });
    if (raised + amountCents >= goal) audit(ctx, 'case.funded', 'case', row.id, { amount_cents: goal });
    redirect(res, `/payments/${publicCode}?notice=payment_ok`);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return fail(error.message);
  }
});

route('GET', '/payments/:code', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const payment = one(
    `SELECT p.*, c.public_code AS case_code, c.category, c.region_state, c.user_id AS case_user_id,
            c.amount_cents AS case_amount_cents, c.verified_amount_cents AS case_verified_amount_cents,
            c.public_story AS case_public_story, c.status AS case_status, c.created_at AS case_created_at,
            c.approved_at AS case_approved_at, c.urgency AS case_urgency, c.household_size AS case_household_size
     FROM payments p JOIN cases c ON c.id = p.case_id WHERE p.public_code = ?`,
    ctx.params.code
  );
  if (!payment) return renderNotFound(ctx, res);
  if (payment.donor_id !== ctx.user.id && payment.case_user_id !== ctx.user.id && !isReviewer(ctx.user)) {
    return renderNotFound(ctx, res);
  }
  const c = publicCase({
    public_code: payment.case_code,
    category: payment.category,
    region_state: payment.region_state,
    household_size: payment.case_household_size,
    urgency: payment.case_urgency,
    amount_cents: payment.case_amount_cents,
    verified_amount_cents: payment.case_verified_amount_cents,
    public_story: payment.case_public_story,
    status: payment.case_status,
    created_at: payment.case_created_at,
    approved_at: payment.case_approved_at,
    raised_cents: 0,
  });
  sendHtml(res, pages.receiptPage(ctx, { payment, c }));
});

/* ------------------------------------------------------------------ */
/* Reports                                                             */
/* ------------------------------------------------------------------ */

route('POST', '/cases/:code/report', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  if (!rateLimit(`report:${ctx.user.id}`, 10, 60 * 60 * 1000)) return redirect(res, `/cases/${ctx.params.code}`);
  const row = caseByCode(ctx.params.code);
  if (!row) return renderNotFound(ctx, res);
  const reason = C.REPORT_MAP[ctx.body.reason] ? ctx.body.reason : null;
  if (!reason) return redirect(res, `/cases/${row.public_code}?notice=report_invalid`);
  const details = optionalTextField(ctx.body, 'details', { label: 'Details', max: 1000 });
  const reportId = crypto.randomUUID();
  run(
    'INSERT INTO reports (id, case_id, reporter_id, reason, details_enc, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    reportId, row.id, ctx.user.id, reason, details ? encrypt(details) : null, 'open', nowIso()
  );
  audit(ctx, 'report.created', 'report', reportId, { reason });
  redirect(res, `/cases/${row.public_code}?notice=report_received`);
});

/* ------------------------------------------------------------------ */
/* Reviewer / admin                                                    */
/* ------------------------------------------------------------------ */

route('GET', '/review', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const pendingCases = all(
    `SELECT c.*, u.handle FROM cases c JOIN users u ON u.id = c.user_id
     WHERE c.status IN ('submitted', 'under_review') ORDER BY c.submitted_at ASC LIMIT 20`
  );
  const pendingIdentities = all(
    `SELECT p.*, u.handle, u.created_at FROM profiles p JOIN users u ON u.id = p.user_id
     WHERE p.identity_status = 'pending' ORDER BY p.identity_reviewed_at ASC LIMIT 20`
  );
  const fundedCases = all(
    `SELECT c.*, u.handle FROM cases c JOIN users u ON u.id = c.user_id
     WHERE c.status = 'funded' ORDER BY c.updated_at ASC LIMIT 20`
  );
  const reports = all(
    `SELECT r.*, c.public_code AS case_code, r.details_enc FROM reports r JOIN cases c ON c.id = r.case_id
     WHERE r.status = 'open' ORDER BY r.created_at ASC LIMIT 20`
  ).map((report) => ({ ...report, details: report.details_enc ? decrypt(report.details_enc) : null }));
  const recentAudit = all(
    `SELECT a.*, u.handle AS actor_handle FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.created_at DESC LIMIT 15`
  );
  sendHtml(res, pages.reviewIndex(ctx, {
    counts: {
      cases: Number(one("SELECT COUNT(*) AS n FROM cases WHERE status IN ('submitted', 'under_review')").n),
      identities: Number(one("SELECT COUNT(*) AS n FROM profiles WHERE identity_status = 'pending'").n),
      payouts: Number(one("SELECT COUNT(*) AS n FROM cases WHERE status = 'funded'").n),
      reports: Number(one("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'").n),
    },
    pendingCases,
    pendingIdentities,
    fundedCases,
    reports,
    recentAudit,
  }));
});

route('GET', '/review/cases/:code', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const row = caseByCode(ctx.params.code);
  if (!row) return renderNotFound(ctx, res);
  const ownerRow = one('SELECT * FROM users WHERE id = ?', row.user_id);
  const profile = loadProfile(row.user_id);
  const owner = {
    ...decorateUser(ownerRow),
    legal_name: profile ? profile.legal_name : null,
    dob: profile ? profile.dob : null,
    identity_status: profile ? profile.identity_status : 'unstarted',
  };
  const duplicate = one(
    `SELECT public_code FROM cases WHERE creditor_fingerprint = ? AND id != ? AND status IN ('submitted', 'under_review', 'verified', 'funded') LIMIT 1`,
    row.creditor_fingerprint, row.id
  );
  const reports = all("SELECT * FROM reports WHERE case_id = ? AND status = 'open'", row.id);
  audit(ctx, 'case.review_viewed', 'case', row.id);
  sendHtml(res, pages.reviewCase(ctx, {
    c: decryptCase(row),
    docs: documentsForCase(row.id),
    raised: Number(row.raised_cents),
    owner,
    duplicate,
    reports,
  }));
});

route('POST', '/review/cases/:code', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const row = caseByCode(ctx.params.code);
  if (!row) return renderNotFound(ctx, res);
  if (!['submitted', 'under_review', 'rejected'].includes(row.status)) {
    return redirect(res, `/review/cases/${row.public_code}?notice=review_locked`);
  }
  const decision = ctx.body.decision === 'approve' ? 'approve' : ctx.body.decision === 'reject' ? 'reject' : null;
  const note = optionalTextField(ctx.body, 'review_note', { label: 'Reviewer note', max: 1000 });
  if (!decision) return redirect(res, `/review/cases/${row.public_code}?notice=review_invalid`);
  try {
    if (decision === 'approve') {
      const profile = loadProfile(row.user_id);
      if (!profile || profile.identity_status !== 'verified') {
        throw new InputError('The recipient’s identity must be verified before this case can be approved.');
      }
      const amountCents = parseAmountCents(ctx.body.verified_amount, {
        min: 10000,
        max: Number(row.amount_cents),
        label: 'Verified amount',
      });
      const publicStory = textField(ctx.body, 'public_story', { label: 'Public story', min: 80, max: 1200 });
      const pii = findPii(publicStory, profile ? profile.legal_name : null);
      if (pii) throw new InputError(`The public story still appears to contain ${pii}. Edit it before approving.`);
      const doc = one("SELECT id FROM documents WHERE case_id = ? AND kind = 'debt_statement' ORDER BY created_at DESC LIMIT 1", row.id);
      if (!doc) throw new InputError('This case has no creditor statement attached.');
      tx(() => {
        run(
          `UPDATE cases SET verified_amount_cents = ?, public_story = ?, status = 'verified', verification_level = 'verified',
             review_note = ?, reviewed_by = ?, reviewed_at = ?, approved_at = ?, updated_at = ? WHERE id = ?`,
          amountCents, publicStory, note || null, ctx.user.id, nowIso(), nowIso(), nowIso(), row.id
        );
        run("UPDATE documents SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE case_id = ? AND kind = 'debt_statement'", ctx.user.id, nowIso(), row.id);
      });
      audit(ctx, 'case.approved', 'case', row.id, { verified_amount_cents: amountCents });
      redirect(res, '/review?notice=case_approved');
    } else {
      if (note.length < 5) throw new InputError('A reviewer note is required when requesting changes.');
      tx(() => {
        run(
          `UPDATE cases SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
          note, ctx.user.id, nowIso(), nowIso(), row.id
        );
        run("UPDATE documents SET status = 'rejected', reviewed_by = ?, reviewed_at = ? WHERE case_id = ? AND kind = 'debt_statement' AND status = 'pending'", ctx.user.id, nowIso(), row.id);
      });
      audit(ctx, 'case.rejected', 'case', row.id, {});
      redirect(res, '/review?notice=case_rejected');
    }
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const ownerRow = one('SELECT * FROM users WHERE id = ?', row.user_id);
    const profile = loadProfile(row.user_id);
    return sendHtml(res, pages.reviewCase(ctx, {
      c: decryptCase(row),
      docs: documentsForCase(row.id),
      raised: Number(row.raised_cents),
      owner: {
        ...decorateUser(ownerRow),
        legal_name: profile ? profile.legal_name : null,
        dob: profile ? profile.dob : null,
        identity_status: profile ? profile.identity_status : 'unstarted',
      },
      duplicate: null,
      reports: [],
      error: error.message,
    }), 400);
  }
});

route('POST', '/review/cases/:code/payout', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const row = caseByCode(ctx.params.code);
  if (!row || row.status !== 'funded') return redirect(res, '/review?notice=review_locked');
  const now = nowIso();
  tx(() => {
    run("UPDATE payments SET status = 'released', release_destination = 'creditor', released_at = ? WHERE case_id = ? AND status = 'held'", now, row.id);
    run("UPDATE cases SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ?", now, now, row.id);
  });
  audit(ctx, 'payment.released', 'case', row.id, { amount_cents: raisedFor(row.id) });
  redirect(res, '/review?notice=payout_released');
});

route('POST', '/review/cases/:code/refund', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const row = caseByCode(ctx.params.code);
  if (!row || !['funded', 'verified'].includes(row.status)) return redirect(res, '/review?notice=review_locked');
  const held = one("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payments WHERE case_id = ? AND status = 'held'", row.id).total;
  tx(() => {
    run("UPDATE payments SET status = 'refunded' WHERE case_id = ? AND status = 'held'", row.id);
    if (row.status === 'funded') {
      run("UPDATE cases SET status = 'verified', updated_at = ? WHERE id = ?", nowIso(), row.id);
    }
  });
  audit(ctx, 'payment.refunded', 'case', row.id, { amount_cents: Number(held) });
  redirect(res, '/review?notice=refunded');
});

route('GET', '/review/identity/:userId', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const userRow = one("SELECT * FROM users WHERE id = ? AND role = 'recipient'", ctx.params.userId);
  if (!userRow) return renderNotFound(ctx, res);
  const profile = loadProfile(userRow.id);
  audit(ctx, 'identity.review_viewed', 'user', userRow.id);
  sendHtml(res, pages.reviewIdentity(ctx, {
    u: decorateUser(userRow),
    profile,
    docs: documentsForUser(userRow.id, ['gov_id', 'selfie']),
  }));
});

route('POST', '/review/identity/:userId', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const userRow = one("SELECT * FROM users WHERE id = ? AND role = 'recipient'", ctx.params.userId);
  if (!userRow) return renderNotFound(ctx, res);
  const decision = ctx.body.decision === 'approve' ? 'approve' : ctx.body.decision === 'reject' ? 'reject' : null;
  const note = optionalTextField(ctx.body, 'review_note', { label: 'Reviewer note', max: 1000 });
  if (!decision) return redirect(res, `/review/identity/${userRow.id}?notice=review_invalid`);
  if (decision === 'reject' && note.length < 5) {
    return redirect(res, `/review/identity/${userRow.id}?notice=review_invalid`);
  }
  const now = nowIso();
  tx(() => {
    run(
      `UPDATE profiles SET identity_status = ?, identity_review_note = ?, identity_reviewed_at = ? WHERE user_id = ?`,
      decision === 'approve' ? 'verified' : 'rejected', note || null, now, userRow.id
    );
    run(
      "UPDATE documents SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE user_id = ? AND kind IN ('gov_id', 'selfie') AND status = 'pending'",
      decision === 'approve' ? 'approved' : 'rejected', ctx.user.id, now, userRow.id
    );
  });
  audit(ctx, decision === 'approve' ? 'identity.approved' : 'identity.rejected', 'user', userRow.id, {});
  redirect(res, `/review?notice=${decision === 'approve' ? 'identity_approved' : 'identity_rejected'}`);
});

route('POST', '/review/reports/:id/resolve', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const report = one('SELECT * FROM reports WHERE id = ?', ctx.params.id);
  if (!report) return redirect(res, '/review?notice=review_invalid');
  run("UPDATE reports SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ?", nowIso(), ctx.user.id, report.id);
  audit(ctx, 'report.resolved', 'report', report.id, {});
  redirect(res, '/review?notice=report_resolved');
});

/* ------------------------------------------------------------------ */
/* Cash-out review                                                     */
/* ------------------------------------------------------------------ */

route('GET', '/review/cashouts', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const accounts = all(
    `SELECT pa.*, u.handle FROM payout_accounts pa JOIN users u ON u.id = pa.user_id
     WHERE pa.status = 'pending' ORDER BY pa.created_at ASC LIMIT 50`
  ).map((account) => ({
    ...account,
    account_name: account.account_name_enc ? decrypt(account.account_name_enc) : null,
    account_number: account.account_number_enc ? decrypt(account.account_number_enc) : null,
    bank_name: account.bank_name_enc ? decrypt(account.bank_name_enc) : null,
    branch: account.branch_enc ? decrypt(account.branch_enc) : null,
    phone: account.phone_enc ? decrypt(account.phone_enc) : null,
  }));
  const cashouts = all(
    `SELECT co.*, u.handle, pa.method, pa.account_last4, c.public_code AS case_code
     FROM cashouts co
     JOIN users u ON u.id = co.user_id
     JOIN payout_accounts pa ON pa.id = co.account_id
     LEFT JOIN cases c ON c.id = co.case_id
     WHERE co.status IN ('requested', 'approved') ORDER BY co.created_at ASC LIMIT 50`
  );
  sendHtml(res, pages.reviewCashouts(ctx, { accounts, cashouts }));
});

route('POST', '/review/payout-accounts/:id', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const account = one('SELECT * FROM payout_accounts WHERE id = ?', ctx.params.id);
  if (!account) return redirect(res, '/review/cashouts?notice=review_invalid');
  const decision = ctx.body.decision === 'approve' ? 'verified' : ctx.body.decision === 'reject' ? 'rejected' : null;
  if (!decision) return redirect(res, '/review/cashouts?notice=review_invalid');
  const note = optionalTextField(ctx.body, 'review_note', { label: 'Reviewer note', max: 1000 });
  if (decision === 'rejected' && note.length < 5) {
    return redirect(res, '/review/cashouts?notice=review_invalid');
  }
  const now = nowIso();
  run(
    'UPDATE payout_accounts SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?',
    decision, note || null, ctx.user.id, now, account.id
  );
  audit(ctx, decision === 'verified' ? 'payout_account.verified' : 'payout_account.rejected', 'payout_account', account.id, { method: account.method });
  redirect(res, `/review/cashouts?notice=${decision === 'verified' ? 'payout_account_verified' : 'payout_account_rejected'}`);
});

route('POST', '/review/cashouts/:code', (ctx, res) => {
  if (!requireReviewer(ctx, res)) return;
  const cashout = one('SELECT * FROM cashouts WHERE public_code = ?', ctx.params.code);
  if (!cashout) return redirect(res, '/review/cashouts?notice=review_invalid');
  const action = ['approve', 'reject', 'paid'].includes(ctx.body.decision) ? ctx.body.decision : null;
  if (!action) return redirect(res, '/review/cashouts?notice=review_invalid');
  const note = optionalTextField(ctx.body, 'review_note', { label: 'Reviewer note', max: 1000 });
  if (action === 'reject' && note.length < 5) {
    return redirect(res, '/review/cashouts?notice=review_invalid');
  }
  if (action === 'paid' && cashout.status !== 'approved') {
    return redirect(res, '/review/cashouts?notice=review_locked');
  }
  if (['paid', 'cancelled', 'rejected'].includes(cashout.status)) {
    return redirect(res, '/review/cashouts?notice=review_locked');
  }
  const now = nowIso();
  const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'paid';
  tx(() => {
    run(
      `UPDATE cashouts SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?,
         paid_at = CASE WHEN ? = 'paid' THEN ? ELSE paid_at END WHERE id = ?`,
      status, note || null, ctx.user.id, now, status, now, cashout.id
    );
    if (status === 'paid' && cashoutAvailableCents(cashout.user_id) <= 0) {
      run(
        "UPDATE cases SET status = 'paid', paid_at = ?, updated_at = ? WHERE user_id = ? AND payout_route = 'recipient' AND status = 'funded'",
        now, now, cashout.user_id
      );
      run(
        `UPDATE payments SET status = 'released', released_at = ?
         WHERE status = 'held' AND release_destination = 'recipient'
           AND case_id IN (SELECT id FROM cases WHERE user_id = ? AND payout_route = 'recipient')`,
        now, cashout.user_id
      );
    }
  });
  audit(ctx, `cashout.${status}`, 'cashout', cashout.id, { amount_cents: Number(cashout.amount_cents) });
  redirect(res, `/review/cashouts?notice=${status === 'approved' ? 'cashout_approved' : status === 'rejected' ? 'cashout_rejected' : 'cashout_paid'}`);
});

/* ------------------------------------------------------------------ */
/* Documents                                                           */
/* ------------------------------------------------------------------ */

route('GET', '/documents/:id', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const doc = one('SELECT * FROM documents WHERE id = ?', ctx.params.id);
  if (!doc) return renderNotFound(ctx, res);
  if (doc.user_id !== ctx.user.id && !isReviewer(ctx.user)) return renderNotFound(ctx, res);
  let encrypted;
  try {
    encrypted = fs.readFileSync(path.join(config.UPLOAD_DIR, doc.storage_key));
  } catch {
    return renderNotFound(ctx, res);
  }
  let buffer;
  try {
    buffer = decryptBuffer(encrypted);
  } catch {
    return renderError(ctx, res, 500);
  }
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== doc.sha256) {
    return renderError(ctx, res, 500);
  }
  if (!UPLOAD_TYPES.has(doc.mime)) return renderNotFound(ctx, res);
  audit(ctx, 'document.viewed', 'document', doc.id, { kind: doc.kind, owner: doc.user_id === ctx.user.id });
  res.writeHead(200, {
    'Content-Type': doc.mime,
    'Content-Length': buffer.length,
    'Content-Disposition': `inline; filename="${doc.kind === 'debt_statement' ? 'creditor-statement' : doc.kind === 'gov_id' ? 'government-id' : 'selfie'}.${doc.mime === 'application/pdf' ? 'pdf' : doc.mime === 'image/png' ? 'png' : 'jpg'}"`,
    'Cache-Control': 'no-store, max-age=0',
    'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buffer);
});

/* ------------------------------------------------------------------ */
/* Settings and privacy                                                */
/* ------------------------------------------------------------------ */

route('GET', '/settings', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const consents = all('SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC', ctx.user.id);
  sendHtml(res, pages.settings(ctx, {
    profile: ctx.profile || { identity_status: 'unstarted' },
    email: ctx.user.email,
    consents,
    deletionRequested: ctx.user.status === 'deletion_requested',
  }));
});

route('POST', '/settings/password', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const fail = (message) => sendHtml(res, pages.settings(ctx, {
    profile: ctx.profile || { identity_status: 'unstarted' },
    email: ctx.user.email,
    consents: all('SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC', ctx.user.id),
    error: message,
  }), 400);
  try {
    const row = one('SELECT password_hash FROM users WHERE id = ?', ctx.user.id);
    if (!verifyPassword(String(ctx.body.current || ''), row.password_hash)) throw new InputError('Current password is incorrect.');
    validatePassword(ctx.body.next);
    if (ctx.body.next !== ctx.body.next2) throw new InputError('New passwords do not match.');
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(ctx.body.next), ctx.user.id);
    run('DELETE FROM sessions WHERE user_id = ? AND id != ?', ctx.user.id, ctx.session.id);
    audit(ctx, 'password.changed', 'user', ctx.user.id);
    redirect(res, '/settings?notice=password_changed');
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return fail(error.message);
  }
});

route('POST', '/settings/export', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const row = one('SELECT password_hash FROM users WHERE id = ?', ctx.user.id);
  if (!verifyPassword(String(ctx.body.password || ''), row.password_hash)) {
    return sendHtml(res, pages.settings(ctx, {
      profile: ctx.profile || { identity_status: 'unstarted' },
      email: ctx.user.email,
      consents: all('SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC', ctx.user.id),
      error: 'Password is incorrect.',
    }), 401);
  }
  const profile = ctx.profile;
  const cases = all('SELECT * FROM cases WHERE user_id = ? ORDER BY created_at DESC', ctx.user.id).map((c) => ({
    public_code: c.public_code,
    category: c.category,
    creditor_type: c.creditor_type,
    creditor_name: c.creditor_name_enc ? decrypt(c.creditor_name_enc) : null,
    account_last4: c.account_last4,
    amount_cents: c.amount_cents,
    verified_amount_cents: c.verified_amount_cents,
    region_state: c.region_state,
    household_size: c.household_size,
    urgency: c.urgency,
    status: c.status,
    private_story: c.private_story_enc ? decrypt(c.private_story_enc) : null,
    public_story: c.public_story,
    review_note: c.review_note,
    created_at: c.created_at,
  }));
  const payments = all(
    `SELECT p.public_code, p.amount_cents, p.fee_cents, p.status, p.card_brand, p.card_last4,
            p.receipt_code, p.created_at, p.released_at, c.public_code AS case_code
     FROM payments p JOIN cases c ON c.id = p.case_id WHERE p.donor_id = ? ORDER BY p.created_at DESC`,
    ctx.user.id
  );
  const documents = all(
    'SELECT kind, mime, size, status, created_at FROM documents WHERE user_id = ? ORDER BY created_at DESC',
    ctx.user.id
  );
  const consents = all('SELECT kind, version, granted_at FROM consents WHERE user_id = ? ORDER BY granted_at DESC', ctx.user.id);
  const auditRows = all(
    'SELECT action, entity_type, entity_id, created_at FROM audit_log WHERE actor_id = ? ORDER BY created_at DESC LIMIT 500',
    ctx.user.id
  );
  const payload = {
    exported_at: nowIso(),
    notice: 'This export contains sensitive personal data. Store it securely. It does not include uploaded document files.',
    account: {
      handle: ctx.user.handle,
      email: ctx.user.email,
      role: ctx.user.role,
      status: ctx.user.status,
      email_verified_at: ctx.user.email_verified_at,
      created_at: ctx.user.created_at,
      last_login_at: ctx.user.last_login_at,
    },
    profile: profile ? {
      legal_name: profile.legal_name,
      date_of_birth: profile.dob,
      state: profile.region_state,
      phone: profile.phone,
      identity_status: profile.identity_status,
      phone_verified_at: profile.phone_verified_at,
      identity_reviewed_at: profile.identity_reviewed_at,
    } : null,
    cases,
    payments,
    documents,
    consents,
    audit_events: auditRows,
  };
  audit(ctx, 'account.exported', 'user', ctx.user.id);
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': 'attachment; filename="clearpath-export.json"',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
});

route('POST', '/settings/delete', (ctx, res) => {
  if (!requireAuth(ctx, res)) return;
  const row = one('SELECT password_hash FROM users WHERE id = ?', ctx.user.id);
  const fail = (message) => sendHtml(res, pages.settings(ctx, {
    profile: ctx.profile || { identity_status: 'unstarted' },
    email: ctx.user.email,
    consents: all('SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC', ctx.user.id),
    error: message,
  }), 400);
  if (!verifyPassword(String(ctx.body.password || ''), row.password_hash)) return fail('Password is incorrect.');
  if (ctx.body.confirm !== 'DELETE') return fail('Type DELETE exactly to confirm.');
  const funded = one("SELECT COUNT(*) AS n FROM cases WHERE user_id = ? AND status = 'funded'", ctx.user.id).n;
  if (funded > 0) return fail('A case is fully pledged and awaiting payout. Contact support before deleting your account.');
  tx(() => {
    run("UPDATE cases SET status = 'closed', updated_at = ? WHERE user_id = ? AND status IN ('submitted', 'under_review', 'verified')", nowIso(), ctx.user.id);
    run("UPDATE users SET status = 'deletion_requested' WHERE id = ?", ctx.user.id);
    run('DELETE FROM sessions WHERE user_id = ?', ctx.user.id);
  });
  audit(ctx, 'account.deletion_requested', 'user', ctx.user.id);
  clearCookie(res, 'cp_session');
  redirect(res, '/?notice=deletion_requested');
});

/* ------------------------------------------------------------------ */
/* Sandbox helpers                                                     */
/* ------------------------------------------------------------------ */

route('POST', '/demo/verify-email', (ctx, res) => {
  if (!config.DEMO_MODE) return renderNotFound(ctx, res);
  if (!requireAuth(ctx, res)) return;
  run('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?', nowIso(), ctx.user.id);
  audit(ctx, 'demo.email_verified', 'user', ctx.user.id);
  redirect(res, '/verify?notice=demo_email_verified');
});

route('POST', '/demo/approve-identity', (ctx, res) => {
  if (!config.DEMO_MODE) return renderNotFound(ctx, res);
  if (!requireRole(ctx, res, ['recipient'])) return;
  tx(() => {
    run("UPDATE profiles SET identity_status = 'verified', identity_reviewed_at = ?, identity_review_note = NULL WHERE user_id = ?", nowIso(), ctx.user.id);
    run("UPDATE documents SET status = 'approved', reviewed_at = ? WHERE user_id = ? AND kind IN ('gov_id', 'selfie') AND status = 'pending'", nowIso(), ctx.user.id);
  });
  audit(ctx, 'demo.identity_approved', 'user', ctx.user.id);
  redirect(res, '/verify?notice=demo_identity_approved');
});

/* ------------------------------------------------------------------ */
/* Dispatcher                                                          */
/* ------------------------------------------------------------------ */

async function handle(req, res) {
  const pathname = (() => {
    try {
      return new URL(req.url, config.BASE_URL).pathname;
    } catch {
      return '/';
    }
  })();

  setSecurityHeaders(req, res, pathname);

  if (serveStatic(req, res, pathname)) return;

  let ctx;
  try {
    ctx = loadContext(req, res);
  } catch (error) {
    console.error('[clearpath] context error', error);
    return sendText(res, 'Server error', 500);
  }

  const matched = matchRoute(req.method, pathname);
  if (!matched) {
    if (req.method === 'GET' || req.method === 'HEAD') return renderNotFound(ctx, res);
    return sendText(res, 'Not found', 404);
  }
  ctx.params = matched.params;

  try {
    if (req.method === 'POST') {
      if (!sameOrigin(req)) return sendText(res, 'Cross-origin request blocked.', 403);
      ctx.body = await readBody(req);
      const expected = ctx.session ? ctx.session.csrf_token : ctx.csrf;
      const supplied = String(ctx.body._csrf || '');
      if (!expected || !safeEqual(supplied, expected)) {
        return sendHtml(res, html`<div class="container error-page"><p class="error-code">403</p><h1>${ctx.t('error.security', null, 'Security check failed.')}</h1><p class="lead">${ctx.t('error.securityLead', null, 'Your form session expired. Go back, refresh the page, and try again.')}</p><div class="hero-actions"><a class="button button--primary" href="/">${ctx.t('error.goHome', null, 'Go home')}</a></div></div>`, 403);
      }
    }
    await matched.handler(ctx, res);
  } catch (error) {
    if (error instanceof InputError && error.status === 413) {
      return sendText(res, 'Request is too large.', 413);
    }
    console.error(`[clearpath] ${req.method} ${pathname} failed:`, error);
    if (!res.headersSent) renderError(ctx, res, 500);
    else res.end();
  }
}

module.exports = {
  handle,
  routes,
  // exported for tests and maintenance
  _internal: {
    findPii,
    parseAmountCents,
    verificationState,
    publicCase,
  },
};
