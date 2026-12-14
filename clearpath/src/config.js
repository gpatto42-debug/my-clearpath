'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');

/**
 * Minimal .env loader. Values already present in the environment win.
 * We deliberately do not add a dependency for this.
 */
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) continue;
    const key = match[1];
    if (process.env[key] !== undefined) continue;
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnv(path.join(ROOT, '.env'));

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const BASE_URL = (process.env.BASE_URL || `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`).replace(/\/+$/, '');

const DATA_DIR = path.resolve(process.env.CLEARPATH_DATA_DIR || path.join(ROOT, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

let APP_SECRET = process.env.APP_SECRET || '';
if (!APP_SECRET) {
  if (IS_PROD) {
    throw new Error(
      'APP_SECRET is required in production. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"'
    );
  }
  const secretFile = path.join(DATA_DIR, '.app-secret');
  if (fs.existsSync(secretFile)) {
    APP_SECRET = fs.readFileSync(secretFile, 'utf8').trim();
  } else {
    APP_SECRET = crypto.randomBytes(48).toString('base64url');
    fs.writeFileSync(secretFile, `${APP_SECRET}\n`, { mode: 0o600 });
  }
}

if (APP_SECRET.length < 32) {
  throw new Error('APP_SECRET must be at least 32 characters long.');
}

function derive(purpose) {
  return crypto.scryptSync(APP_SECRET, `clearpath:${purpose}:v1`, 32);
}

const DEMO_MODE = !IS_PROD && process.env.DEMO_MODE !== 'false';

const LOCALE_COOKIE = 'cp_lang';
const DEFAULT_LOCALE = process.env.DEFAULT_LOCALE || 'en';

module.exports = {
  ROOT,
  LOCALE_COOKIE,
  DEFAULT_LOCALE,
  DATA_DIR,
  UPLOAD_DIR,
  DB_PATH: path.join(DATA_DIR, 'clearpath.db'),
  NODE_ENV,
  IS_PROD,
  DEMO_MODE,
  HOST,
  PORT,
  BASE_URL,
  SESSION_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  MAX_FILE_BYTES: 3 * 1024 * 1024,
  MAX_BODY_BYTES: 12 * 1024 * 1024,
  keys: {
    encryption: derive('encryption'),
    hmac: derive('hmac'),
    csrf: derive('csrf'),
    ip: derive('ip'),
  },
};
