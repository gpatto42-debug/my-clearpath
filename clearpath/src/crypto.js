'use strict';

const crypto = require('node:crypto');
const config = require('./config');

const ENVELOPE_PREFIX = 'CP1.';
const BUFFER_MAGIC = Buffer.from('CPD1');

function b64(buf) {
  return Buffer.from(buf).toString('base64url');
}

function unb64(text) {
  return Buffer.from(text, 'base64url');
}

/** Encrypt a UTF-8 string. Returns null for null/undefined. */
function encrypt(plaintext) {
  if (plaintext === null || plaintext === undefined) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.keys.encryption, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${b64(iv)}.${b64(tag)}.${b64(ciphertext)}`;
}

function decrypt(envelope) {
  if (!envelope) return null;
  const parts = String(envelope).split('.');
  if (parts.length !== 4 || `${parts[0]}.` !== ENVELOPE_PREFIX) {
    throw new Error('Invalid encrypted value');
  }
  const iv = unb64(parts[1]);
  const tag = unb64(parts[2]);
  const ciphertext = unb64(parts[3]);
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.keys.encryption, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** Encrypt arbitrary bytes for at-rest document storage. */
function encryptBuffer(buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', config.keys.encryption, iv);
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([BUFFER_MAGIC, iv, cipher.getAuthTag(), ciphertext]);
}

function decryptBuffer(envelope) {
  if (!Buffer.isBuffer(envelope) || envelope.length < 32) throw new Error('Invalid encrypted file');
  if (!envelope.subarray(0, 4).equals(BUFFER_MAGIC)) throw new Error('Invalid encrypted file header');
  const iv = envelope.subarray(4, 16);
  const tag = envelope.subarray(16, 32);
  const ciphertext = envelope.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', config.keys.encryption, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function hmac(value, purpose = 'default') {
  return crypto
    .createHmac('sha256', config.keys.hmac)
    .update(`${purpose}\u0000${value}`)
    .digest('hex');
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function randomCode(length = 6) {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return out;
}

function randomHex(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${b64(salt)}$${b64(derived)}`;
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = unb64(parts[4]);
    const expected = unb64(parts[5]);
    if (!Number.isSafeInteger(n) || n < 16384 || n > 262144) return false;
    if (!Number.isSafeInteger(r) || r < 8 || r > 16) return false;
    if (!Number.isSafeInteger(p) || p < 1 || p > 4) return false;
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: n,
      r,
      p,
      maxmem: 128 * 1024 * 1024,
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  if (!domain) return '—';
  const shown = local.slice(0, 1) || '*';
  return `${shown}${'•'.repeat(Math.min(Math.max(local.length - 1, 2), 6))}@${domain}`;
}

function ageFromDob(dob) {
  const date = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - date.getUTCFullYear();
  const m = now.getUTCMonth() - date.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < date.getUTCDate())) age -= 1;
  return age;
}

module.exports = {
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
  maskEmail,
  ageFromDob,
};
