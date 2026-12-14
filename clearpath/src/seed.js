'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./config');
const {
  encrypt,
  encryptBuffer,
  hmac,
  hashPassword,
  normalizeEmail,
  randomHex,
} = require('./crypto');

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function pdfEscape(text) {
  return String(text)
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/** Builds a small, valid one-page PDF so seeded documents can actually be opened. */
function makePdf(title, lines) {
  const content = [title, ...lines]
    .map((line, index) => {
      const size = index === 0 ? 16 : 11;
      const y = 740 - index * 24;
      return `BT /F1 ${size} Tf 72 ${y} Td (${pdfEscape(line)}) Tj ET`;
    })
    .join('\n');

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(out, 'ascii'));
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(out, 'ascii');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'ascii');
}

function daysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function runSeed({ db, one, all, run, tx, nowIso }) {
  if (one('SELECT COUNT(*) AS n FROM users').n > 0) return;

  if (!config.DEMO_MODE) {
    const email = normalizeEmail(process.env.ADMIN_EMAIL || '');
    const password = process.env.ADMIN_PASSWORD || '';
    if (!email || password.length < 12) {
      throw new Error(
        'No users exist. Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) to bootstrap the production database.'
      );
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    run(
      `INSERT INTO users (id, email_enc, email_hash, password_hash, role, handle, status, email_verified_at, created_at)
       VALUES (?, ?, ?, ?, 'admin', 'Admin-0001', 'active', ?, ?)`,
      id, encrypt(email), hmac(email, 'email'), hashPassword(password), now, now
    );
    run('INSERT INTO profiles (user_id, identity_status) VALUES (?, ?)', id, 'verified');
    console.log(`[clearpath] Bootstrapped administrator ${email}`);
    return;
  }

  const now = nowIso();

  function createUser({ email, password, role, handle, verified = true, identity = 'verified', state = 'OR', legalName = null, dob = null, phone = null }) {
    const id = crypto.randomUUID();
    run(
      `INSERT INTO users (id, email_enc, email_hash, password_hash, role, handle, status, email_verified_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      id,
      encrypt(email),
      hmac(normalizeEmail(email), 'email'),
      hashPassword(password),
      role,
      handle,
      verified ? now : null,
      now
    );
    const fingerprint = legalName && dob ? hmac(`${legalName.toLowerCase()}|${dob}`, 'identity') : null;
    run(
      `INSERT INTO profiles
        (user_id, legal_name_enc, dob_enc, region_state, identity_status, identity_fingerprint,
         identity_reviewed_at, phone_enc, phone_verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      legalName ? encrypt(legalName) : null,
      dob ? encrypt(dob) : null,
      state,
      identity,
      fingerprint,
      identity === 'verified' ? now : null,
      phone ? encrypt(phone) : null,
      phone ? now : null
    );
    for (const kind of ['terms', 'privacy']) {
      run(
        'INSERT INTO consents (id, user_id, kind, version, granted_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)',
        crypto.randomUUID(), id, kind, '2026-01', now, hmac('seed', 'ip')
      );
    }
    return id;
  }

  function addDoc({ userId, caseId = null, kind, filename, mime, bytes, status = 'pending' }) {
    const id = crypto.randomUUID();
    const storageKey = `${randomHex(24)}.enc`;
    fs.writeFileSync(path.join(config.UPLOAD_DIR, storageKey), encryptBuffer(bytes));
    run(
      `INSERT INTO documents
        (id, user_id, case_id, kind, original_name_enc, mime, size, sha256, storage_key,
         status, reviewed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      userId,
      caseId,
      kind,
      encrypt(filename),
      mime,
      bytes.length,
      crypto.createHash('sha256').update(bytes).digest('hex'),
      storageKey,
      status,
      status === 'approved' ? now : null,
      now
    );
    return id;
  }

  function addCase({
    publicCode, userId, category, creditorType, creditorName, last4, amount,
    verifiedAmount = null, state, household, urgency = 'standard', privateStory,
    publicStory = null, status, verification = 'none', approved = false, paid = false, createdDaysAgo = 10,
    payoutRoute = 'creditor',
  }) {
    const id = crypto.randomUUID();
    const createdAt = daysAgo(createdDaysAgo);
    run(
      `INSERT INTO cases
        (id, public_code, user_id, category, creditor_type, creditor_name_enc, creditor_fingerprint,
         account_last4, amount_cents, verified_amount_cents, region_state, household_size, urgency,
         private_story_enc, public_story, status, verification_level, reviewed_by, reviewed_at,
         submitted_at, approved_at, paid_at, payout_route, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      publicCode,
      userId,
      category,
      creditorType,
      encrypt(creditorName),
      hmac(`${creditorName.toLowerCase()}|${last4}`, 'creditor'),
      last4,
      amount,
      verifiedAmount,
      state,
      household,
      urgency,
      encrypt(privateStory),
      publicStory,
      status,
      verification,
      approved ? 'seed-reviewer' : null,
      approved ? createdAt : null,
      createdAt,
      approved ? createdAt : null,
      paid ? daysAgo(1) : null,
      payoutRoute,
      createdAt,
      createdAt
    );
    return id;
  }

  function addPayment({ caseId, donorId, amount, status, days = 5, brand = 'visa', last4 = '4242', releaseDestination = 'creditor' }) {
    const fee = Math.round(amount * 0.029) + 30;
    run(
      `INSERT INTO payments
        (id, public_code, case_id, donor_id, amount_cents, fee_cents, status, processor,
         processor_ref, card_brand, card_last4, idempotency_key, receipt_code, release_destination, created_at, released_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      `PM-${randomHex(4).toUpperCase()}`,
      caseId,
      donorId,
      amount,
      fee,
      status,
      `demo_tok_seed_${randomHex(8)}`,
      brand,
      last4,
      crypto.randomUUID(),
      `RCPT-${randomHex(5).toUpperCase()}`,
      releaseDestination,
      daysAgo(days),
      status === 'released' ? daysAgo(Math.max(days - 1, 0)) : null
    );
  }

  function audit(action, entityType, entityId, actorId = null) {
    run(
      'INSERT INTO audit_log (id, actor_id, action, entity_type, entity_id, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      crypto.randomUUID(), actorId, action, entityType, entityId, '{}', now
    );
  }

  tx(() => {
    const admin = createUser({
      email: 'admin@clearpath.local', password: 'AdminDemo!234', role: 'admin',
      handle: 'Admin-0001', state: 'OR', legalName: 'Avery Quinn', dob: '1985-04-12',
      phone: '+15550100001',
    });
    createUser({
      email: 'reviewer@clearpath.local', password: 'ReviewerDemo!234', role: 'reviewer',
      handle: 'Reviewer-0002', state: 'OR', legalName: 'Jordan Ellis', dob: '1989-09-03',
      phone: '+15550100002',
    });
    const donorDemo = createUser({
      email: 'donor@example.com', password: 'DonorDemo!234', role: 'donor',
      handle: 'Giver-4821', state: 'WA', legalName: 'Sam Rivera', dob: '1990-01-22',
      phone: '+15550100003',
    });
    const recipientDemo = createUser({
      email: 'recipient@example.com', password: 'RecipientDemo!234', role: 'recipient',
      handle: 'Neighbor-7K4Q', state: 'OR', legalName: 'Maya R. Chen', dob: '1991-06-18',
      phone: '+15550100004',
    });
    const rec2 = createUser({
      email: 'recipient2@example.com', password: 'RecipientDemo!234', role: 'recipient',
      handle: 'Neighbor-3B8N', state: 'OH', legalName: 'Dana Brooks', dob: '1983-11-02',
      phone: '+15550100005',
    });
    const rec3 = createUser({
      email: 'recipient3@example.com', password: 'RecipientDemo!234', role: 'recipient',
      handle: 'Neighbor-9J2V', state: 'TX', legalName: 'Luis Ortega', dob: '1987-03-27',
      phone: '+15550100006',
    });
    const rec4 = createUser({
      email: 'recipient4@example.com', password: 'RecipientDemo!234', role: 'recipient',
      handle: 'Neighbor-5H1C', state: 'NC', legalName: 'Priya Shah', dob: '1994-08-14',
      phone: '+15550100007',
    });
    createUser({
      email: 'pending@example.com', password: 'PendingDemo!234', role: 'recipient',
      handle: 'Neighbor-6R2D', verified: false, identity: 'pending', state: 'AZ',
      legalName: 'Casey Monroe', dob: '1996-02-09', phone: '+15550100008',
    });
    const donor2 = createUser({
      email: 'donor2@example.invalid', password: crypto.randomBytes(24).toString('base64url'),
      role: 'donor', handle: 'Giver-1207', state: 'CA', legalName: 'Taylor Kim',
      dob: '1988-07-30', phone: '+15550100009',
    });
    const donor3 = createUser({
      email: 'donor3@example.invalid', password: crypto.randomBytes(24).toString('base64url'),
      role: 'donor', handle: 'Giver-8842', state: 'NY', legalName: 'Morgan Blake',
      dob: '1979-12-05', phone: '+15550100010',
    });
    const donor4 = createUser({
      email: 'donor4@example.invalid', password: crypto.randomBytes(24).toString('base64url'),
      role: 'donor', handle: 'Giver-3390', state: 'IL', legalName: 'Riley Novak',
      dob: '1992-05-16', phone: '+15550100011',
    });

    const pendingUser = one("SELECT id FROM users WHERE email_hash = ?", hmac('pending@example.com', 'email')).id;

    for (const userId of [admin, donorDemo, recipientDemo, rec2, rec3, rec4, pendingUser, donor2, donor3, donor4]) {
      addDoc({
        userId,
        kind: 'gov_id',
        filename: 'demo-id.pdf',
        mime: 'application/pdf',
        bytes: makePdf('DEMO ID DOCUMENT — NOT REAL', [
          'ClearPath sandbox verification document',
          'This file contains no real personal information.',
          `Account reference: ${userId.slice(0, 8)}`,
        ]),
        status: userId === pendingUser ? 'pending' : 'approved',
      });
      addDoc({
        userId,
        kind: 'selfie',
        filename: 'demo-selfie.png',
        mime: 'image/png',
        bytes: TINY_PNG,
        status: userId === pendingUser ? 'pending' : 'approved',
      });
    }

    const case1 = addCase({
      publicCode: 'CP-4M2Q', userId: recipientDemo, category: 'medical', creditorType: 'hospital',
      creditorName: 'Riverbend Regional Health', last4: '4412', amount: 248000, verifiedAmount: 248000,
      state: 'OR', household: 3, urgency: 'urgent', status: 'verified', verification: 'verified', approved: true,
      createdDaysAgo: 18,
      privateStory:
        'Maya had an unplanned emergency department visit in March. The hospital bill was $3,180; insurance covered part, leaving $2,480. The account is now with the hospital billing office and is 60 days past due. She is asking for help with the remaining balance so it does not go to collections. No payment has been made on this case yet.',
      publicStory:
        'A three-person household is working through a $2,480 hospital balance after an emergency visit. Insurance covered part of the bill, but the remaining amount is now past due and at risk of going to collections.\n\nThe family is current on rent and utilities and has a repayment plan for other expenses. They are asking for help clearing this single medical balance so they can keep their savings focused on childcare and transportation.\n\nEvery dollar pledged goes to the verified hospital account. The recipient has asked that their name and the hospital account number stay private.',
    });
    const case2 = addCase({
      publicCode: 'CP-8J5R', userId: rec2, category: 'utility', creditorType: 'utility',
      creditorName: 'Metro Power & Light', last4: '8891', amount: 74000, verifiedAmount: 74000,
      state: 'OH', household: 2, status: 'paid', verification: 'verified', approved: true, paid: true,
      createdDaysAgo: 40,
      privateStory:
        'A winter heating balance reached $740 after a layoff. The utility agreed to hold disconnection while the account was reviewed. The full balance was verified and has now been paid directly to the utility.',
      publicStory:
        'A two-person household fell behind on winter heating after a layoff. The utility placed the account on a disconnection hold while the balance was reviewed.\n\nThe $740 balance was verified and fully pledged by supporters. ClearPath released the funds directly to the utility, and the account is now current.\n\nThis case is shown as a completed example of the payment flow.',
    });
    const case3 = addCase({
      publicCode: 'CP-2W9N', userId: rec3, category: 'rent', creditorType: 'landlord',
      creditorName: 'Cedar Grove Property Management', last4: '2204', amount: 160000, verifiedAmount: 160000,
      state: 'TX', household: 4, status: 'verified', verification: 'verified', approved: true,
      createdDaysAgo: 9,
      privateStory:
        'Luis missed two weeks of work after a workplace injury. The landlord has offered a payment plan but requires $1,600 to stop an eviction filing. The lease and ledger were reviewed. He has returned to work and can cover future rent.',
      publicStory:
        'A four-person household is one payment away from stopping an eviction filing. A workplace injury led to two missed weeks of income, and the landlord has agreed to hold the filing if the past-due balance is cleared.\n\nThe tenant has returned to work and can cover ongoing rent. The requested amount covers only the verified past-due balance, not future months.\n\nFunds are paid to the property management company after review. The family’s address and names are never shown.',
    });
    const case4 = addCase({
      publicCode: 'CP-6B3D', userId: rec4, category: 'auto', creditorType: 'lender',
      creditorName: 'Northline Auto Finance', last4: '6670', amount: 315000, verifiedAmount: 315000,
      state: 'NC', household: 3, status: 'verified', verification: 'verified', approved: true,
      createdDaysAgo: 6,
      privateStory:
        'Priya is behind on a reliable used-car loan after covering a family medical expense. The car is needed for a 45-minute commute and school drop-off. The lender provided a payoff statement showing $3,150 past due. She has asked for help with the past-due portion only.',
      publicStory:
        'A parent of two is behind on a used-car loan after covering an unexpected family medical expense. The vehicle is used for a long commute and school drop-off.\n\nThe lender provided a payoff statement for the past-due portion. The request covers only that verified amount; the recipient is current on insurance and has no other vehicle debt.\n\nThis listing was reviewed by a human before publication. The lender’s name and account details are withheld from the public page.',
    });
    const case5 = addCase({
      publicCode: 'CP-9F1H', userId: recipientDemo, category: 'credit_card', creditorType: 'lender',
      creditorName: 'Summit Card Services', last4: '1139', amount: 112000,
      state: 'OR', household: 3, status: 'submitted', verification: 'none',
      createdDaysAgo: 2,
      privateStory:
        'A past-due credit card balance from a period of reduced hours. Maya has a repayment plan for the current balance and is asking for help with the past-due portion only. Statement attached for review.',
      publicStory:
        'A three-person household is asking for help with a past-due credit card balance that grew during a period of reduced work hours.\n\nThe request covers only the verified past-due portion. The household has a plan for ongoing expenses and is not asking for help with current charges.',
    });
    const case6 = addCase({
      publicCode: 'CP-5R8T', userId: recipientDemo, category: 'utility', creditorType: 'utility',
      creditorName: 'Willamette Water District', last4: '7305', amount: 120000, verifiedAmount: 120000,
      state: 'OR', household: 3, status: 'funded', verification: 'verified', approved: true,
      payoutRoute: 'recipient', createdDaysAgo: 14,
      privateStory:
        'A water and sewer balance reached $1,200 after a household emergency. The utility confirmed the past-due amount and agreed to hold collections while the account is resolved. The recipient chose recipient cash-out so the verified balance can be withdrawn to her own account after review.',
      publicStory:
        'A three-person household is clearing a $1,200 water and sewer balance that grew after an unexpected household emergency. The utility verified the past-due amount and paused collections while the balance is resolved.\n\nThe case is fully pledged. Because the recipient selected the cash-out route, the verified balance is reviewed and paid to her verified Q Card, First Iraqi Bank, or Iraqi bank account rather than sent to the utility.\n\nThe public page shows no name, address, or account number.',
    });

    addDoc({
      userId: recipientDemo, caseId: case1, kind: 'debt_statement', filename: 'riverbend-statement.pdf',
      mime: 'application/pdf', bytes: makePdf('DEMO HOSPITAL STATEMENT', [
        'Riverbend Regional Health — billing summary',
        'Patient: redacted in demo', 'Balance due: $2,480.00', 'Account ending: 4412',
        'Status: 60 days past due', 'This is a fictional document for the ClearPath sandbox.',
      ]), status: 'approved',
    });
    addDoc({
      userId: rec2, caseId: case2, kind: 'debt_statement', filename: 'metro-power-statement.pdf',
      mime: 'application/pdf', bytes: makePdf('DEMO UTILITY STATEMENT', [
        'Metro Power & Light — final notice', 'Past-due balance: $740.00',
        'Account ending: 8891', 'This is a fictional document for the ClearPath sandbox.',
      ]), status: 'approved',
    });
    addDoc({
      userId: rec3, caseId: case3, kind: 'debt_statement', filename: 'cedar-grove-ledger.pdf',
      mime: 'application/pdf', bytes: makePdf('DEMO RENT LEDGER', [
        'Cedar Grove Property Management — ledger', 'Past-due balance: $1,600.00',
        'Unit reference ending: 2204', 'This is a fictional document for the ClearPath sandbox.',
      ]), status: 'approved',
    });
    addDoc({
      userId: rec4, caseId: case4, kind: 'debt_statement', filename: 'northline-payoff.pdf',
      mime: 'application/pdf', bytes: makePdf('DEMO AUTO LOAN STATEMENT', [
        'Northline Auto Finance — past-due notice', 'Past-due amount: $3,150.00',
        'Account ending: 6670', 'This is a fictional document for the ClearPath sandbox.',
      ]), status: 'approved',
    });
    addDoc({
      userId: recipientDemo, caseId: case5, kind: 'debt_statement', filename: 'summit-statement.pdf',
      mime: 'application/pdf', bytes: makePdf('DEMO CARD STATEMENT', [
        'Summit Card Services — past-due statement', 'Past-due balance: $1,120.00',
        'Account ending: 1139', 'This is a fictional document for the ClearPath sandbox.',
      ]), status: 'pending',
    });
    addDoc({
      userId: recipientDemo, caseId: case6, kind: 'debt_statement', filename: 'willamette-statement.pdf',
      mime: 'application/pdf', bytes: makePdf('DEMO WATER STATEMENT', [
        'Willamette Water District — past-due notice', 'Past-due balance: $1,200.00',
        'Account ending: 7305', 'This is a fictional document for the ClearPath sandbox.',
      ]), status: 'approved',
    });

    addPayment({ caseId: case1, donorId: donorDemo, amount: 50000, status: 'released', days: 12 });
    addPayment({ caseId: case1, donorId: donor2, amount: 80000, status: 'held', days: 8 });
    addPayment({ caseId: case1, donorId: donor3, amount: 31200, status: 'held', days: 4 });
    addPayment({ caseId: case2, donorId: donor4, amount: 74000, status: 'released', days: 35 });
    addPayment({ caseId: case3, donorId: donorDemo, amount: 56000, status: 'held', days: 5 });
    addPayment({ caseId: case4, donorId: donor2, amount: 47250, status: 'held', days: 3 });
    addPayment({ caseId: case6, donorId: donor2, amount: 70000, status: 'held', days: 9, releaseDestination: 'recipient' });
    addPayment({ caseId: case6, donorId: donor3, amount: 50000, status: 'held', days: 6, releaseDestination: 'recipient' });

    const qcardAccount = crypto.randomUUID();
    run(
      `INSERT INTO payout_accounts
        (id, user_id, method, account_name_enc, account_number_enc, account_last4, status, is_default, reviewed_by, reviewed_at, created_at)
       VALUES (?, ?, 'qcard', ?, ?, '4821', 'verified', 1, 'seed-reviewer', ?, ?)`,
      qcardAccount, recipientDemo, encrypt('Maya R. Chen'), encrypt('4288123456784821'), now, daysAgo(10)
    );
    run(
      `INSERT INTO payout_accounts
        (id, user_id, method, account_name_enc, account_number_enc, account_last4, bank_name_enc, branch_enc,
         status, is_default, created_at)
       VALUES (?, ?, 'bank', ?, ?, '9157', ?, ?, 'pending', 0, ?)`,
      crypto.randomUUID(), recipientDemo, encrypt('Maya R. Chen'), encrypt('IQ98FIBK0000123456789157'),
      encrypt('First Iraqi Bank'), encrypt('Karrada'), daysAgo(1)
    );

    audit('case.approved', 'case', case1, admin);
    audit('case.approved', 'case', case2, admin);
    audit('case.approved', 'case', case3, admin);
    audit('case.approved', 'case', case4, admin);
    audit('case.approved', 'case', case6, admin);
    audit('payout_account.verified', 'payout_account', qcardAccount, admin);
    audit('payment.released', 'case', case2, admin);
    audit('payment.released', 'payment', case1, admin);

    console.log('[clearpath] Seeded demo data.');
    console.log('[clearpath] Demo sign-in: donor@example.com / DonorDemo!234');
    console.log('[clearpath] Demo sign-in: recipient@example.com / RecipientDemo!234');
    console.log('[clearpath] Demo sign-in: admin@clearpath.local / AdminDemo!234');
  });
}

module.exports = { runSeed };
