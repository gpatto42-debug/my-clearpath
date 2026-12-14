'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const APP_SECRET = 'clearpath-test-secret-that-is-long-enough-1234567890';
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PDF_BASE64 = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
  '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n' +
  'trailer\n<< /Root 1 0 R >>\n%%EOF\n',
  'ascii'
).toString('base64');

let child;
let baseUrl;
let dataDir;
let stdout = '';
let stderr = '';

class Client {
  constructor(base) {
    this.base = base;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  storeCookies(res) {
    const headers = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const header of headers) {
      const [pair, ...attributes] = header.split(';');
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute));
      if (!name) continue;
      if (expired || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async fetch(input, init = {}) {
    const headers = new Headers(init.headers || {});
    if (this.cookies.size) headers.set('cookie', this.cookieHeader());
    const res = await fetch(new URL(input, this.base), {
      ...init,
      headers,
      redirect: 'manual',
    });
    this.storeCookies(res);
    return res;
  }

  async get(input) {
    const res = await this.fetch(input);
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      location: res.headers.get('location'),
      text,
      res,
    };
  }

  async post(input, fields, { headers = {} } = {}) {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) body.set(key, String(value));
    const res = await this.fetch(input, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body,
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      location: res.headers.get('location'),
      text,
      res,
    };
  }
}

function csrfFrom(html) {
  const match = /<input type="hidden" name="_csrf" value="([^"]+)">/.exec(html);
  assert.ok(match, 'expected a CSRF token in the page');
  return match[1];
}

function handleFrom(html) {
  const match = /<span class="user-chip"[^>]*>([^<]+)<\/span>/.exec(html);
  assert.ok(match, 'expected the signed-in handle in the page');
  return match[1];
}

async function loginAs(email, password) {
  const client = new Client(baseUrl);
  const page = await client.get('/login');
  assert.equal(page.status, 200, `login page failed for ${email}`);
  const result = await client.post('/login', {
    _csrf: csrfFrom(page.text),
    email,
    password,
  });
  assert.equal(result.status, 303, `login failed for ${email}: ${result.text.slice(0, 300)}`);
  return { client, result };
}

function readDatabase() {
  return new DatabaseSync(path.join(dataDir, 'clearpath.db'), { readOnly: true });
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clearpath-test-'));

  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      CLEARPATH_DATA_DIR: dataDir,
      APP_SECRET,
      NODE_ENV: 'test',
      DEMO_MODE: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  baseUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server did not start in time.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, 30_000);

    child.stdout.on('data', () => {
      const match = /listening on (http:\/\/\S+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });

    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
});

after(async () => {
  if (child && child.exitCode === null) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 5_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill('SIGTERM');
    });
  }

  try {
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows can briefly retain a database handle. A leftover temp directory is harmless.
  }
});

test('public pages expose only publishable data and send security headers', async () => {
  const anon = new Client(baseUrl);

  const home = await anon.get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /ClearPath/);
  assert.match(home.text, /Sandbox demo/);

  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(home.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(home.headers.get('cache-control'), 'no-store');

  const cases = await anon.get('/cases');
  assert.equal(cases.status, 200);
  assert.match(cases.text, /CP-4M2Q/);
  assert.match(cases.text, /CP-2W9N/);
  assert.doesNotMatch(cases.text, /CP-9F1H/, 'a submitted case must not be listed publicly');

  const detail = await anon.get('/cases/CP-4M2Q');
  assert.equal(detail.status, 200);
  assert.match(detail.text, /CP-4M2Q/);
  assert.match(detail.text, /Human-reviewed/);
  for (const secret of ['Maya', 'Chen', 'Riverbend Regional Health', '4412', 'maya@example.com']) {
    assert.ok(!detail.text.includes(secret), `public case leaked ${secret}`);
  }

  const hidden = await anon.get('/cases/CP-9F1H');
  assert.equal(hidden.status, 404, 'an unapproved case must not be readable by the public');

  const css = await anon.get('/assets/styles.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);

  const missing = await anon.get('/does-not-exist');
  assert.equal(missing.status, 404);
});

test('rejects missing CSRF, cross-origin posts, and bad passwords before signing in and out', async () => {
  const client = new Client(baseUrl);
  const page = await client.get('/login');
  const csrf = csrfFrom(page.text);

  const noCsrf = await client.post('/login', {
    email: 'donor@example.com',
    password: 'DonorDemo!234',
  });
  assert.equal(noCsrf.status, 403);
  assert.match(noCsrf.text, /Security check failed/);

  const crossOrigin = await client.post(
    '/login',
    { _csrf: csrf, email: 'donor@example.com', password: 'DonorDemo!234' },
    { headers: { origin: 'https://evil.example' } }
  );
  assert.equal(crossOrigin.status, 403);
  assert.match(crossOrigin.text, /Cross-origin request blocked/);

  const bad = await client.post('/login', {
    _csrf: csrf,
    email: 'donor@example.com',
    password: 'definitely-not-the-password',
  });
  assert.equal(bad.status, 401);
  assert.match(bad.text, /Email or password is incorrect/);

  const good = await client.post('/login', {
    _csrf: csrf,
    email: 'donor@example.com',
    password: 'DonorDemo!234',
  });
  assert.equal(good.status, 303);
  assert.match(good.location, /^\/donor/);

  const dashboard = await client.get('/donor');
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.text, /Supporter dashboard/);
  assert.match(dashboard.text, /Giver-4821/);

  const logout = await client.post('/logout', { _csrf: csrfFrom(dashboard.text) });
  assert.equal(logout.status, 303);
  assert.match(logout.location, /logged_out/);

  const afterLogout = await client.get('/donor');
  assert.equal(afterLogout.status, 303);
  assert.match(afterLogout.location, /^\/login/);
});

test('validates registration, gates pledging on email verification, and verifies email in the sandbox', async () => {
  const client = new Client(baseUrl);
  const email = `test-donor-${Date.now()}@example.com`;
  const password = 'TestPassphrase!234';

  const page = await client.get('/register?role=donor');
  assert.equal(page.status, 200);
  const csrf = csrfFrom(page.text);

  const missingTerms = await client.post('/register', {
    _csrf: csrf,
    role: 'donor',
    email,
    password,
    password2: password,
  });
  assert.equal(missingTerms.status, 400);
  assert.match(missingTerms.text, /must accept the terms, privacy notice, and age confirmation/);

  const weak = await client.post('/register', {
    _csrf: csrf,
    role: 'donor',
    email,
    password: 'short',
    password2: 'short',
    terms: 'yes',
    privacy: 'yes',
    age: 'yes',
  });
  assert.equal(weak.status, 400);
  assert.match(weak.text, /at least 10 characters/);

  const created = await client.post('/register', {
    _csrf: csrf,
    role: 'donor',
    email,
    password,
    password2: password,
    terms: 'yes',
    privacy: 'yes',
    age: 'yes',
  });
  assert.equal(created.status, 303);
  assert.match(created.location, /^\/verify\?notice=account_created/);

  const verify = await client.get(created.location);
  assert.equal(verify.status, 200);
  assert.match(handleFrom(verify.text), /^Giver-/);

  const pledgeGate = await client.get('/cases/CP-2W9N/pledge');
  assert.equal(pledgeGate.status, 303);
  assert.match(pledgeGate.location, /^\/verify\?notice=verify_email_first/);

  const verified = await client.post('/demo/verify-email', { _csrf: csrfFrom(verify.text) });
  assert.equal(verified.status, 303);
  assert.match(verified.location, /demo_email_verified/);

  const verifyAgain = await client.get(verified.location);
  assert.equal(verifyAgain.status, 200);
  assert.match(verifyAgain.text, /Sandbox: email marked verified/);
  assert.match(verifyAgain.text, /badge--verified/);

  const phoneGate = await client.get('/cases/CP-2W9N/pledge');
  assert.equal(phoneGate.status, 303);
  assert.match(phoneGate.location, /^\/verify\?notice=verify_phone_first/);

  const phoneSent = await client.post('/verify/phone/send', {
    _csrf: csrfFrom(verifyAgain.text),
    phone: '+1 555 010 9999',
  });
  assert.equal(phoneSent.status, 303);
  const codeMatch = /demo_code=(\d{6})/.exec(phoneSent.location);
  assert.ok(codeMatch, `expected a sandbox phone code in ${phoneSent.location}`);

  const phonePage = await client.get(phoneSent.location);
  assert.equal(phonePage.status, 200);
  assert.match(phonePage.text, /Demo code/);

  const phoneConfirmed = await client.post('/verify/phone/confirm', {
    _csrf: csrfFrom(phonePage.text),
    code: codeMatch[1],
  });
  assert.equal(phoneConfirmed.status, 303);
  assert.match(phoneConfirmed.location, /phone_verified/);

  const pledgeUnlocked = await client.get('/cases/CP-2W9N/pledge');
  assert.equal(pledgeUnlocked.status, 200);
  assert.match(pledgeUnlocked.text, /Secure pledge/);
});

test('recipient verification, case review, and public XSS escaping work end to end', async () => {
  const { client: recipient } = await loginAs('pending@example.com', 'PendingDemo!234');

  const beforeEmail = await recipient.get('/verify');
  assert.equal(beforeEmail.status, 200);
  const recipientHandle = handleFrom(beforeEmail.text);
  assert.equal(recipientHandle, 'Neighbor-6R2D');

  const blocked = await recipient.get('/recipient/cases/new');
  assert.equal(blocked.status, 303);
  assert.match(blocked.location, /^\/verify/);

  const emailVerified = await recipient.post('/demo/verify-email', {
    _csrf: csrfFrom(beforeEmail.text),
  });
  assert.equal(emailVerified.status, 303);
  assert.match(emailVerified.location, /demo_email_verified/);

  const { client: reviewer } = await loginAs('reviewer@clearpath.local', 'ReviewerDemo!234');
  const queue = await reviewer.get('/review');
  assert.equal(queue.status, 200);

  const identityRow = new RegExp(
    `href="/review/identity/([0-9a-f-]{36})"[^>]*>\\s*<div><strong>${escapeRegExp(recipientHandle)}</strong>`
  ).exec(queue.text);
  assert.ok(identityRow, 'pending identity should appear in the review queue');
  const identityId = identityRow[1];

  const identityPage = await reviewer.get(`/review/identity/${identityId}`);
  assert.equal(identityPage.status, 200);
  assert.match(identityPage.text, /Casey Monroe/);

  const identityApproved = await reviewer.post(`/review/identity/${identityId}`, {
    _csrf: csrfFrom(identityPage.text),
    decision: 'approve',
    review_note: 'Government ID and selfie match. Date of birth confirms 18+.',
  });
  assert.equal(identityApproved.status, 303);
  assert.match(identityApproved.location, /identity_approved/);

  const unlocked = await recipient.get('/recipient/cases/new');
  assert.equal(unlocked.status, 200);
  assert.match(unlocked.text, /Submit case for review/);

  const publicStory =
    'A small household is working through a past-due medical balance after an emergency visit. ' +
    'Insurance covered part of the bill, and the remaining amount is now at risk of going to collections. ' +
    "<script>alert('xss')</script> The family is asking only for the verified past-due amount.";
  const privateStory =
    'A past-due medical bill from an emergency visit. The creditor statement is attached and the balance is verified.';
  const baseCase = {
    _csrf: csrfFrom(unlocked.text),
    category: 'medical',
    creditor_type: 'hospital',
    creditor_name: 'Test Clinic',
    account_last4: '9876',
    amount: '1500',
    household_size: '2',
    region_state: 'OR',
    urgency: 'standard',
    private_story: privateStory,
    public_story: publicStory,
    debt_statement_data: TINY_PDF_BASE64,
    attest_own: 'yes',
    attest_truth: 'yes',
    attest_public: 'yes',
    attest_no_fee: 'yes',
  };

  const piiBlocked = await recipient.post('/recipient/cases/new', {
    ...baseCase,
    public_story: `Please email maya@example.com about this bill. ${'The balance is past due. '.repeat(6)}`,
  });
  assert.equal(piiBlocked.status, 400);
  assert.match(piiBlocked.text, /appears to contain email address/);

  const submitted = await recipient.post('/recipient/cases/new', baseCase);
  assert.equal(submitted.status, 303, submitted.text.slice(0, 500));
  const caseMatch = /\/recipient\/cases\/(CP-[A-Z0-9]+)\?notice=case_submitted/.exec(submitted.location);
  assert.ok(caseMatch, `expected a new case code in ${submitted.location}`);
  const caseCode = caseMatch[1];

  const anon = new Client(baseUrl);
  const privateCase = await anon.get(`/cases/${caseCode}`);
  assert.equal(privateCase.status, 404, 'new cases must stay private until approved');

  const reviewPage = await reviewer.get(`/review/cases/${caseCode}`);
  assert.equal(reviewPage.status, 200);
  assert.match(reviewPage.text, /Casey Monroe/);
  assert.match(reviewPage.text, /Test Clinic/);
  assert.match(reviewPage.text, /9876/);
  assert.match(reviewPage.text, /Creditor statement/);

  const approved = await reviewer.post(`/review/cases/${caseCode}`, {
    _csrf: csrfFrom(reviewPage.text),
    decision: 'approve',
    verified_amount: '1500',
    public_story: publicStory,
    review_note: 'Statement matches the requested amount. Public story is anonymized.',
  });
  assert.equal(approved.status, 303);
  assert.match(approved.location, /case_approved/);

  const publicCase = await anon.get(`/cases/${caseCode}`);
  assert.equal(publicCase.status, 200);
  assert.match(publicCase.text, /&lt;script&gt;alert\(&#39;xss&#39;\)&lt;\/script&gt;/);
  assert.ok(!publicCase.text.includes("<script>alert('xss')</script>"), 'public story must be escaped');
  for (const secret of ['Casey', 'Monroe', 'Test Clinic', '9876']) {
    assert.ok(!publicCase.text.includes(secret), `public case leaked ${secret}`);
  }
});

test('pledges are idempotent and card data is never stored beyond brand and last four', async () => {
  const { client: donor } = await loginAs('donor@example.com', 'DonorDemo!234');

  const page = await donor.get('/cases/CP-2W9N/pledge');
  assert.equal(page.status, 200);
  const csrf = csrfFrom(page.text);
  const keyMatch = /name="idempotency_key" value="([^"]+)"/.exec(page.text);
  assert.ok(keyMatch, 'expected an idempotency key on the pledge form');
  const idempotencyKey = keyMatch[1];

  const fields = {
    _csrf: csrf,
    idempotency_key: idempotencyKey,
    amount: '50.00',
    card_brand: 'visa',
    card_last4: '4242',
    processor_ref: 'demo_tok_test_abc12345',
    cover_fees: 'yes',
    ack: 'yes',
    no_contact: 'yes',
  };

  const first = await donor.post('/cases/CP-2W9N/pledge', fields);
  assert.equal(first.status, 303, first.text.slice(0, 500));
  assert.match(first.location, /^\/payments\/PM-[A-Z0-9]+/);

  const receipt = await donor.get(first.location);
  assert.equal(receipt.status, 200);
  assert.match(receipt.text, /\$50/);
  assert.match(receipt.text, /Visa ending 4242/);
  assert.ok(!receipt.text.includes('4242424242424242'), 'the full card number must never be echoed');

  const replay = await donor.post('/cases/CP-2W9N/pledge', fields);
  assert.equal(replay.status, 303);
  assert.equal(
    new URL(replay.location, baseUrl).pathname,
    new URL(first.location, baseUrl).pathname,
    'replaying the same key must return the same receipt'
  );

  const db = readDatabase();
  try {
    const rows = db
      .prepare('SELECT amount_cents, processor_ref, card_brand, card_last4 FROM payments WHERE idempotency_key = ?')
      .all(idempotencyKey);
    assert.equal(rows.length, 1, 'idempotency key should create exactly one payment');
    assert.equal(rows[0].amount_cents, 5000);
    assert.equal(rows[0].processor_ref, 'demo_tok_test_abc12345');
    assert.equal(rows[0].card_brand, 'visa');
    assert.equal(rows[0].card_last4, '4242');

    const columns = db.prepare('PRAGMA table_info(payments)').all().map((column) => column.name);
    for (const forbidden of ['card_number', 'pan', 'cvc', 'cvv', 'expiry', 'exp_month', 'exp_year']) {
      assert.ok(!columns.includes(forbidden), `payments table must not store ${forbidden}`);
    }
  } finally {
    db.close();
  }
});

test('blocks self-pledges and keeps private documents away from supporters', async () => {
  const { client: recipient } = await loginAs('recipient@example.com', 'RecipientDemo!234');
  const selfPledge = await recipient.get('/cases/CP-4M2Q/pledge');
  assert.equal(selfPledge.status, 303);
  assert.match(selfPledge.location, /^\/cases\/CP-4M2Q\?notice=self_pledge/);

  const casePage = await recipient.get('/recipient/cases/CP-4M2Q');
  assert.equal(casePage.status, 200);
  const docMatch = /href="\/documents\/([0-9a-f-]{36})"/.exec(casePage.text);
  assert.ok(docMatch, 'expected the creditor statement link on the recipient case page');
  const documentId = docMatch[1];

  const { client: donor } = await loginAs('donor@example.com', 'DonorDemo!234');
  const donorReview = await donor.get('/review');
  assert.equal(donorReview.status, 403);
  const donorRecipient = await donor.get('/recipient');
  assert.equal(donorRecipient.status, 403);

  const donorDocument = await donor.get(`/documents/${documentId}`);
  assert.equal(donorDocument.status, 404, 'supporters must not read private documents');

  const { client: reviewer } = await loginAs('reviewer@clearpath.local', 'ReviewerDemo!234');
  const reviewerDocument = await reviewer.fetch(`/documents/${documentId}`);
  assert.equal(reviewerDocument.status, 200);
  assert.match(reviewerDocument.headers.get('content-type'), /application\/pdf/);
  assert.match(reviewerDocument.headers.get('content-disposition'), /inline/);
  const bytes = Buffer.from(await reviewerDocument.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-');

  const anon = new Client(baseUrl);
  const anonDocument = await anon.get(`/documents/${documentId}`);
  assert.equal(anonDocument.status, 303);
  assert.match(anonDocument.location, /^\/login/);
});

test('funding a case and releasing escrow updates the donor receipt and public status', async () => {
  const { client: donor } = await loginAs('donor@example.com', 'DonorDemo!234');

  const page = await donor.get('/cases/CP-4M2Q/pledge');
  assert.equal(page.status, 200);
  const csrf = csrfFrom(page.text);
  const keyMatch = /name="idempotency_key" value="([^"]+)"/.exec(page.text);
  assert.ok(keyMatch);

  const funded = await donor.post('/cases/CP-4M2Q/pledge', {
    _csrf: csrf,
    idempotency_key: keyMatch[1],
    amount: '868.00',
    card_brand: 'mastercard',
    card_last4: '4444',
    processor_ref: 'demo_tok_funding_abc12345',
    cover_fees: 'no',
    ack: 'yes',
    no_contact: 'yes',
  });
  assert.equal(funded.status, 303, funded.text.slice(0, 500));
  assert.match(funded.location, /^\/payments\/PM-/);

  const receipt = await donor.get(funded.location);
  assert.equal(receipt.status, 200);
  assert.match(receipt.text, /held in escrow/);

  const publicFunded = await donor.get('/cases/CP-4M2Q');
  assert.equal(publicFunded.status, 200);
  assert.match(publicFunded.text, /Fully pledged/);

  const { client: reviewer } = await loginAs('reviewer@clearpath.local', 'ReviewerDemo!234');
  const reviewPage = await reviewer.get('/review/cases/CP-4M2Q');
  assert.equal(reviewPage.status, 200);
  assert.match(reviewPage.text, /Release funds to creditor/);

  const released = await reviewer.post('/review/cases/CP-4M2Q/payout', {
    _csrf: csrfFrom(reviewPage.text),
  });
  assert.equal(released.status, 303);
  assert.match(released.location, /payout_released/);

  const releasedReceipt = await donor.get(funded.location);
  assert.equal(releasedReceipt.status, 200);
  assert.match(releasedReceipt.text, /released to the verified creditor/);
  assert.match(releasedReceipt.text, /Released to creditor/);

  const publicPaid = await donor.get('/cases/CP-4M2Q');
  assert.equal(publicPaid.status, 200);
  assert.match(publicPaid.text, /Completed/);
});

test('data export requires the password and contains only the signed-in account data', async () => {
  const { client: recipient } = await loginAs('recipient@example.com', 'RecipientDemo!234');

  const settings = await recipient.get('/settings');
  assert.equal(settings.status, 200);
  const csrf = csrfFrom(settings.text);

  const wrongPassword = await recipient.post('/settings/export', {
    _csrf: csrf,
    password: 'not-the-right-password',
  });
  assert.equal(wrongPassword.status, 401);
  assert.match(wrongPassword.text, /Password is incorrect/);

  const exported = await recipient.post('/settings/export', {
    _csrf: csrf,
    password: 'RecipientDemo!234',
  });
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type'), /application\/json/);
  assert.match(exported.headers.get('content-disposition'), /attachment/);

  const payload = JSON.parse(exported.text);
  assert.equal(payload.account.email, 'recipient@example.com');
  assert.equal(payload.profile.legal_name, 'Maya R. Chen');
  assert.ok(payload.cases.some((item) => item.public_code === 'CP-4M2Q' && item.private_story));
  assert.ok(!exported.text.includes('password_hash'));
  assert.ok(!exported.text.includes('storage_key'));
  assert.ok(!exported.text.includes('email_hash'));
  assert.ok(!exported.text.includes('recipient2@example.com'));
});

test('language switching sets a locale cookie and renders RTL Arabic and Kurdish pages', async () => {
  const client = new Client(baseUrl);

  const arabic = await client.get('/language/ar?next=%2Fcases');
  assert.equal(arabic.status, 303);
  assert.equal(arabic.location, '/cases');
  assert.match(arabic.headers.get('set-cookie') || '', /cp_lang=ar/);
  assert.match(arabic.headers.get('set-cookie') || '', /HttpOnly/i);

  const casesAr = await client.get('/cases');
  assert.equal(casesAr.status, 200);
  assert.match(casesAr.text, /<html lang="ar" dir="rtl">/);
  assert.match(casesAr.text, /تصفح الحالات/);
  assert.match(casesAr.text, /class="lang-switch__link is-active"/);
  assert.match(casesAr.text, /href="\/language\/en\?next=/);
  assert.match(casesAr.text, /data-client-i18n="[^"]*client\.file\.type/);
  assert.match(casesAr.text, /data-client-i18n="[^"]*اختر ملف PDF/);

  const homeAr = await client.get('/');
  assert.equal(homeAr.status, 200);
  assert.match(homeAr.text, /إغاثة ديون تحفظ الخصوصية/);
  assert.match(homeAr.text, /أنا أريد سحب الأموال/);
  assert.match(homeAr.text, /أنا أريد التبرع/);

  const cashoutAr = await client.get('/cashout');
  assert.equal(cashoutAr.status, 200);
  assert.match(cashoutAr.text, /سحب الأموال/);
  assert.match(cashoutAr.text, /Q Card/);

  const kurdish = await client.get('/language/ckb?next=%2F');
  assert.equal(kurdish.status, 303);
  assert.match(kurdish.headers.get('set-cookie') || '', /cp_lang=ckb/);

  const homeCkb = await client.get('/');
  assert.equal(homeCkb.status, 200);
  assert.match(homeCkb.text, /<html lang="ckb" dir="rtl">/);
  assert.match(homeCkb.text, /class="lang-switch__link is-active"[\s\S]*?hreflang="ckb"/);
  assert.match(homeCkb.text, /چیرۆکی/);
  assert.match(homeCkb.text, /data-client-i18n="[^"]*فایلێکی PDF/);

  const english = await client.get('/language/en?next=%2F');
  assert.equal(english.status, 303);
  assert.match(english.headers.get('set-cookie') || '', /cp_lang=en/);

  const homeEn = await client.get('/');
  assert.equal(homeEn.status, 200);
  assert.match(homeEn.text, /<html lang="en" dir="ltr">/);
  assert.match(homeEn.text, /Privacy-first debt relief/);
  assert.match(homeEn.text, /data-client-i18n="[^"]*Choose a PDF/);

  const invalid = await client.get('/language/xx?next=%2F');
  assert.equal(invalid.status, 404);

  const aliasAr = await client.get('/ar?next=%2Fcases');
  assert.equal(aliasAr.status, 303);
  assert.equal(aliasAr.location, '/cases');
  assert.match(aliasAr.headers.get('set-cookie') || '', /cp_lang=ar/);

  const aliasKu = await client.get('/ku');
  assert.equal(aliasKu.status, 303);
  assert.match(aliasKu.headers.get('set-cookie') || '', /cp_lang=ckb/);

  const queryAr = await client.get('/?lang=ar');
  assert.equal(queryAr.status, 200);
  assert.match(queryAr.headers.get('set-cookie') || '', /cp_lang=ar/);
  assert.match(queryAr.text, /<html lang="ar" dir="rtl">/);
  assert.match(queryAr.text, /أنا أريد التبرع/);

  const queryCkb = await client.get('/?lang=ku');
  assert.equal(queryCkb.status, 200);
  assert.match(queryCkb.text, /<html lang="ckb" dir="rtl">/);
  assert.match(queryCkb.headers.get('set-cookie') || '', /cp_lang=ckb/);

  const overrideSwitch = await client.get('/language/en?next=%2F%3Flang%3Dar');
  assert.equal(overrideSwitch.status, 303);
  assert.equal(overrideSwitch.location, '/');
  assert.match(overrideSwitch.headers.get('set-cookie') || '', /cp_lang=en/);

  const footerLanguage = await client.get('/');
  assert.match(footerLanguage.text, /class="footer-lang"/);
  assert.match(footerLanguage.text, /العربية/);
  assert.match(footerLanguage.text, /کوردی/);

  // Seeded demo stories, creditors, and handles are shown in the page language.
  const demoAr = await client.get('/cases/CP-4M2Q?lang=ar');
  assert.equal(demoAr.status, 200);
  assert.match(demoAr.text, /أسرة من ثلاثة أفراد تعمل على سداد رصيد مستشفى/);
  assert.doesNotMatch(demoAr.text, /three-person household/);

  const demoCkb = await client.get('/cases/CP-4M2Q?lang=ckb');
  assert.equal(demoCkb.status, 200);
  assert.match(demoCkb.text, /خێزانێکی سێ کەسی/);
  assert.doesNotMatch(demoCkb.text, /three-person household/);

  const { client: reviewerAr } = await loginAs('reviewer@clearpath.local', 'ReviewerDemo!234');
  const reviewAr = await reviewerAr.get('/review/cases/CP-5R8T?lang=ar');
  assert.equal(reviewAr.status, 200);
  assert.match(reviewAr.text, /منطقة ويلاميت للمياه/);
  assert.match(reviewAr.text, /جار-7K4Q/);
  assert.doesNotMatch(reviewAr.text, /Willamette Water District/);
  assert.doesNotMatch(reviewAr.text, /Neighbor-7K4Q/);
});

test('landing page shows two clear paths and the cash-out page explains all three methods', async () => {
  const anon = new Client(baseUrl);

  const home = await anon.get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /I want to donate/);
  assert.match(home.text, /I want to cash out/);
  assert.match(home.text, /class="choice-card choice-card--donate" href="\/cases"/);
  assert.match(home.text, /class="choice-card choice-card--cashout" href="\/cashout"/);

  const cashout = await anon.get('/cashout');
  assert.equal(cashout.status, 200);
  assert.match(cashout.text, /Receive your help, your way/);
  assert.match(cashout.text, /Q Card/);
  assert.match(cashout.text, /First Iraqi Bank/);
  assert.match(cashout.text, /Any Iraqi bank/);
  assert.match(cashout.text, /No real money moves/);
  assert.match(cashout.text, /Create a recipient account/);
  assert.match(cashout.text, /Log in to cash out/);
});

test('cash-out access is limited to recipients and validates amount and confirmation', async () => {
  const anon = new Client(baseUrl);
  const anonPage = await anon.get('/recipient/cashout');
  assert.equal(anonPage.status, 303);
  assert.match(anonPage.location, /^\/login/);

  const { client: donor } = await loginAs('donor@example.com', 'DonorDemo!234');
  const donorPage = await donor.get('/recipient/cashout');
  assert.equal(donorPage.status, 403);

  const donorQueue = await donor.get('/review/cashouts');
  assert.equal(donorQueue.status, 403);

  const { client: recipient } = await loginAs('recipient@example.com', 'RecipientDemo!234');
  const page = await recipient.get('/recipient/cashout');
  assert.equal(page.status, 200);
  assert.match(page.text, /Cash out the money that reached you/);
  assert.match(page.text, /\$1,200/);
  assert.match(page.text, /Q Card/);
  assert.match(page.text, /ending in 4821/);
  assert.match(page.text, /CP-5R8T/);

  const accountIdMatch = /<select id="account_id" name="account_id" required>\s*<option value="([^"]+)"/.exec(page.text);
  assert.ok(accountIdMatch, 'expected a cash-out account in the request form');
  const accountId = accountIdMatch[1];
  const csrf = csrfFrom(page.text);

  const noConfirm = await recipient.post('/recipient/cashout', {
    _csrf: csrf,
    account_id: accountId,
    amount: '1200.00',
  });
  assert.equal(noConfirm.status, 400);
  assert.match(noConfirm.text, /Confirm that the account details are correct/);

  const tooSmall = await recipient.post('/recipient/cashout', {
    _csrf: csrf,
    account_id: accountId,
    amount: '5.00',
    confirm: 'yes',
  });
  assert.equal(tooSmall.status, 400);
  assert.match(tooSmall.text, /at least \$10\./);

  const arabicDigits = await recipient.post('/recipient/cashout', {
    _csrf: csrf,
    account_id: accountId,
    amount: '٥.٠٠',
    confirm: 'yes',
  });
  assert.equal(arabicDigits.status, 400);
  assert.match(arabicDigits.text, /at least \$10\./);

  const tooLarge = await recipient.post('/recipient/cashout', {
    _csrf: csrf,
    account_id: accountId,
    amount: '9999.00',
    confirm: 'yes',
  });
  assert.equal(tooLarge.status, 400);
  assert.match(tooLarge.text, /maximum/i);

  const created = await recipient.post('/recipient/cashout', {
    _csrf: csrf,
    account_id: accountId,
    amount: '1200.00',
    note: 'Please send to my Q Card.',
    confirm: 'yes',
  });
  assert.equal(created.status, 303, created.text.slice(0, 500));
  assert.match(created.location, /notice=cashout_requested/);

  const afterRequest = await recipient.get(created.location);
  assert.equal(afterRequest.status, 200);
  assert.match(afterRequest.text, /Cash-out request received/);
  assert.match(afterRequest.text, /\$0\b/);
  assert.match(afterRequest.text, /In review/);
  assert.match(afterRequest.text, /CO-[A-Z0-9]+/);

  const db = readDatabase();
  try {
    const row = db.prepare('SELECT status, amount_cents, reference FROM cashouts ORDER BY created_at DESC LIMIT 1').get();
    assert.equal(row.status, 'requested');
    assert.equal(row.amount_cents, 120000);
    assert.match(row.reference, /^REF-/);
  } finally {
    db.close();
  }
});

test('reviewer verifies a payout account and pays a cash-out, releasing held pledges', async () => {
  const { client: reviewer } = await loginAs('reviewer@clearpath.local', 'ReviewerDemo!234');

  const queue = await reviewer.get('/review/cashouts');
  assert.equal(queue.status, 200);
  assert.match(queue.text, /Cash-out review/);
  assert.match(queue.text, /Neighbor-7K4Q/);
  assert.match(queue.text, /First Iraqi Bank/);
  assert.match(queue.text, /IQ98FIBK0000123456789157/);
  assert.match(queue.text, /CO-[A-Z0-9]+/);

  const accountIdMatch = /action="\/review\/payout-accounts\/([0-9a-f-]{36})"/.exec(queue.text);
  assert.ok(accountIdMatch, 'expected a pending payout account');
  const accountId = accountIdMatch[1];

  const verifiedAccount = await reviewer.post(`/review/payout-accounts/${accountId}`, {
    _csrf: csrfFrom(queue.text),
    decision: 'approve',
    review_note: 'Account name matches the verified identity.',
  });
  assert.equal(verifiedAccount.status, 303);
  assert.match(verifiedAccount.location, /payout_account_verified/);

  const queueAfterAccount = await reviewer.get('/review/cashouts');
  assert.equal(queueAfterAccount.status, 200);
  const codeMatch = /action="\/review\/cashouts\/(CO-[A-Z0-9]+)"/.exec(queueAfterAccount.text);
  assert.ok(codeMatch, 'expected a cash-out request in the queue');
  const cashoutCode = codeMatch[1];

  const approved = await reviewer.post(`/review/cashouts/${cashoutCode}`, {
    _csrf: csrfFrom(queueAfterAccount.text),
    decision: 'approve',
    review_note: 'Amount matches the funded recipient-route case.',
  });
  assert.equal(approved.status, 303);
  assert.match(approved.location, /cashout_approved/);

  const approvedQueue = await reviewer.get('/review/cashouts');
  assert.match(approvedQueue.text, /Mark paid/);

  const paid = await reviewer.post(`/review/cashouts/${cashoutCode}`, {
    _csrf: csrfFrom(approvedQueue.text),
    decision: 'paid',
  });
  assert.equal(paid.status, 303);
  assert.match(paid.location, /cashout_paid/);

  const db = readDatabase();
  try {
    const cashout = db.prepare('SELECT status, paid_at FROM cashouts WHERE public_code = ?').get(cashoutCode);
    assert.equal(cashout.status, 'paid');
    assert.ok(cashout.paid_at);

    const account = db.prepare('SELECT status FROM payout_accounts WHERE id = ?').get(accountId);
    assert.equal(account.status, 'verified');

    const caseRow = db.prepare("SELECT status FROM cases WHERE public_code = 'CP-5R8T'").get();
    assert.equal(caseRow.status, 'paid');

    const held = db.prepare(
      `SELECT COUNT(*) AS n FROM payments p JOIN cases c ON c.id = p.case_id
       WHERE c.public_code = 'CP-5R8T' AND p.status = 'held'`
    ).get();
    assert.equal(held.n, 0, 'held recipient-route pledges should be released when the cash-out is paid');

    const released = db.prepare(
      `SELECT COUNT(*) AS n FROM payments p JOIN cases c ON c.id = p.case_id
       WHERE c.public_code = 'CP-5R8T' AND p.status = 'released' AND p.release_destination = 'recipient'`
    ).get();
    assert.equal(released.n, 2);
  } finally {
    db.close();
  }

  const { client: recipient } = await loginAs('recipient@example.com', 'RecipientDemo!234');
  const wallet = await recipient.get('/recipient/cashout');
  assert.equal(wallet.status, 200);
  assert.match(wallet.text, /\$0\b/);
  assert.match(wallet.text, /Paid/);
});

