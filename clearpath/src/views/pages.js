'use strict';

const crypto = require('node:crypto');
const config = require('../config');
const {
  CATEGORIES,
  CREDITOR_TYPES,
  STATES,
  REPORT_REASONS,
  CASE_STATUS,
  IDENTITY_STATUS,
  PAYOUT_METHODS,
  PAYOUT_ROUTES,
  CASHOUT_STATUS,
} = require('../constants');
const {
  html,
  raw,
  t,
  paragraphs,
  truncate,
  money,
  dateShort,
  dateTime,
  categoryLabel,
  creditorLabel,
  stateLabel,
  caseStatusLabel,
  identityLabel,
  paymentStatusLabel,
  roleLabel,
  progress,
  badge,
  verifiedBadge,
  urgencyBadge,
  layout,
  pageIntro,
  caseCard,
  emptyState,
  errorBox,
  statusPill,
  checkbox,
  csrfInput,
} = require('./base');
const { translateServer } = require('../i18n');
const demoContent = require('../demo-content');

/** Localized demo fixtures; real user content always passes through unchanged. */
function demoCase(ctx, code, field, value) {
  return demoContent.caseField(ctx.locale, code, field, value);
}

function demoHandle(ctx, value) {
  return demoContent.handle(ctx.locale, value);
}

function demoPayout(ctx, account, field, value) {
  return demoContent.payoutField(ctx.locale, account.account_last4, field, value);
}

function options(items, selected, valueKey = 'key', labelKey = 'label') {
  return items.map((item) => html`<option value="${item[valueKey]}" ${String(item[valueKey]) === String(selected) ? raw('selected') : null}>${item[labelKey]}</option>`);
}

function categoryOptions(ctx, selected) {
  return CATEGORIES.map((item) => html`<option value="${item.key}" ${item.key === selected ? raw('selected') : null}>${categoryLabel(item.key, ctx)}</option>`);
}

function creditorOptions(ctx, selected) {
  return CREDITOR_TYPES.map((item) => html`<option value="${item.key}" ${item.key === selected ? raw('selected') : null}>${creditorLabel(item.key, ctx)}</option>`);
}

function stateOptions(selected, ctx = null) {
  return STATES.map(([key, label]) => html`<option value="${key}" ${key === selected ? raw('selected') : null}>${stateLabel(key, ctx) || label}</option>`);
}

function payoutMethodLabel(method, ctx) {
  if (method === 'qcard') return t(ctx, 'cashout.dash.methodQcard', null, 'Q Card');
  if (method === 'fib') return t(ctx, 'cashout.dash.methodFib', null, 'First Iraqi Bank');
  if (method === 'bank') return t(ctx, 'cashout.dash.methodBank', null, 'Iraqi bank');
  return t(ctx, 'cashout.dash.noMethod', null, 'No payout method');
}

function payoutMethodOptions(ctx, selected) {
  return PAYOUT_METHODS.map((item) => html`<option value="${item.key}" ${item.key === selected ? raw('selected') : null}>${payoutMethodLabel(item.key, ctx)}</option>`);
}

function accountStatusBadge(status, ctx) {
  if (status === 'verified') return badge(t(ctx, 'cashout.dash.accountVerified', null, 'Verified'), 'verified');
  if (status === 'rejected') return badge(t(ctx, 'cashout.dash.accountRejected', null, 'Rejected'), 'danger');
  return badge(t(ctx, 'cashout.dash.accountPending', null, 'Account pending'), 'pending');
}

const AUDIT_ACTION_ENGLISH = {
  'account.deletion_requested': 'Account deletion requested',
  'account.exported': 'Account data exported',
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in',
  'auth.logout': 'Signed out',
  'auth.register': 'Account created',
  'case.approved': 'Case approved',
  'case.created': 'Case created',
  'case.funded': 'Case fully pledged',
  'case.rejected': 'Case changes requested',
  'case.review_viewed': 'Case review opened',
  'case.updated': 'Case updated',
  'cashout.cancelled': 'Cash-out cancelled',
  'cashout.requested': 'Cash-out requested',
  'cashout.approved': 'Cash-out approved',
  'cashout.paid': 'Cash-out marked paid',
  'cashout.rejected': 'Cash-out rejected',
  'demo.email_verified': 'Demo email verified',
  'demo.identity_approved': 'Demo identity approved',
  'document.viewed': 'Document viewed',
  'identity.approved': 'Identity approved',
  'identity.rejected': 'Identity changes requested',
  'identity.review_viewed': 'Identity review opened',
  'identity.submitted': 'Identity submitted',
  'password.changed': 'Password changed',
  'payment.created': 'Pledge created',
  'payment.refunded': 'Pledge refunded',
  'payment.released': 'Funds released',
  'payout_account.created': 'Payout account added',
  'payout_account.deleted': 'Payout account deleted',
  'payout_account.rejected': 'Payout account rejected',
  'payout_account.verified': 'Payout account verified',
  'report.created': 'Report submitted',
  'report.resolved': 'Report resolved',
  'verify.email': 'Email verified',
  'verify.phone': 'Phone verified',
  'verify.phone_sent': 'Phone code sent',
};

const AUDIT_ENTITY_ENGLISH = {
  user: 'User',
  case: 'Case',
  payment: 'Payment',
  payout_account: 'Payout account',
  cashout: 'Cash-out',
  report: 'Report',
  document: 'Document',
};

function auditActionLabel(action, ctx) {
  return t(ctx, `audit.action.${action}`, null, AUDIT_ACTION_ENGLISH[action] || action);
}

function auditEntityLabel(type, ctx) {
  if (!type) return '—';
  return t(ctx, `audit.entity.${type}`, null, AUDIT_ENTITY_ENGLISH[type] || type);
}

function fileField({ target, label, hint, ctx = null, accept = 'application/pdf,image/jpeg,image/png', required = false }) {
  const id = `file-${target}`;
  return html`<div class="field file-field">
    <label for="${id}">${label}${required ? html`<span class="req"> *</span>` : null}</label>
    <input type="file" id="${id}" accept="${accept}" data-file-input data-target="${target}" data-max-bytes="${config.MAX_FILE_BYTES}" ${required ? raw('data-required="true"') : null}>
    <input type="hidden" name="${target}" id="${target}">
    <p class="field-hint">${hint || t(ctx, 'file.hint', null, 'PDF, JPG, or PNG. Max 3 MB. Stored encrypted; never shown publicly.')}</p>
    <p class="file-status" data-file-status="${target}" aria-live="polite"></p>
  </div>`;
}

function publicCaseHeader(ctx, c, { compact = false } = {}) {
  return html`<div class="case-header ${compact ? 'case-header--compact' : ''}">
    <div class="case-header__meta">
      <span class="case-code">${c.public_code}</span>
      ${c.status === 'paid' ? badge(t(ctx, 'card.completed', null, 'Completed'), 'complete', '✓') : verifiedBadge(t(ctx, 'card.verified', null, 'Verified'))}
      ${urgencyBadge(c.urgency, ctx)}
    </div>
    <h1>${t(ctx, 'case.title', { category: categoryLabel(c.category, ctx), state: stateLabel(c.region_state, ctx) }, `${categoryLabel(c.category, ctx)} debt in ${stateLabel(c.region_state, ctx)}`)}</h1>
    <p class="case-header__sub">${c.household_size ? t(ctx, 'case.subHousehold', { count: c.household_size }, `Household of ${c.household_size}`) : t(ctx, 'case.subVerifiedHousehold', null, 'Verified household')} · ${t(ctx, 'case.posted', { date: dateShort(c.created_at, ctx) }, `Posted ${dateShort(c.created_at, ctx)}`)} · ${t(ctx, 'case.reviewed', null, 'Human-reviewed')}</p>
  </div>`;
}

function fundingPanel(ctx, c, raised, { action = null } = {}) {
  const goal = Number(c.verified_amount_cents || c.amount_cents);
  const remaining = Math.max(0, goal - raised);
  const percent = goal ? Math.min(100, Math.round((raised / goal) * 100)) : 0;
  return html`<aside class="funding-panel">
    <p class="funding-panel__eyebrow">${t(ctx, 'case.fundingVerified', null, 'Verified need')}</p>
    <p class="funding-panel__amount">${money(goal)}</p>
    <p class="muted">${t(ctx, 'case.fundingBalance', { category: categoryLabel(c.category, ctx) }, `${categoryLabel(c.category, ctx)} balance, reconciled to a creditor statement.`)}</p>
    <div class="funding-panel__progress">
      ${progress(raised, goal, 'progress--large', t(ctx, 'progress.default', null, 'Funding progress'))}
      <div class="funding-panel__row">
        <strong>${money(raised)}</strong>
        <span>${t(ctx, 'case.percentPledged', { percent }, `${percent}% pledged`)}</span>
      </div>
      <p class="muted small">${remaining > 0 ? t(ctx, 'case.stillNeeded', { amount: money(remaining) }, `${money(remaining)} still needed`) : t(ctx, 'case.fullyPledged', null, 'Fully pledged — awaiting payout')}</p>
    </div>
    ${action || null}
    <ul class="mini-list">
      <li><span aria-hidden="true">✓</span> ${t(ctx, 'case.mini1', null, 'Identity & debt verified')}</li>
      <li><span aria-hidden="true">✓</span> ${t(ctx, 'case.mini2', null, 'Funds held until review')}</li>
      <li><span aria-hidden="true">✓</span> ${t(ctx, 'case.mini3', null, 'Paid to the creditor, not in cash')}</li>
    </ul>
    <p class="funding-panel__fine">${t(ctx, 'case.fine', null, 'Pledges are held by the payment processor. ClearPath never asks a recipient for a fee or a gift card.')}</p>
  </aside>`;
}

function verificationList(ctx, c) {
  const items = [
    [t(ctx, 'case.verify1', null, 'Government ID + selfie matched'), c.approved_at ? t(ctx, 'case.verify1Meta', { date: dateShort(c.approved_at, ctx) }, `Reviewed ${dateShort(c.approved_at, ctx)}`) : t(ctx, 'case.verify1MetaFallback', null, 'Reviewed')],
    [t(ctx, 'case.verify2', null, 'Debt document reconciled'), c.verified_amount_cents ? t(ctx, 'case.verify2Meta', { amount: money(c.verified_amount_cents) }, `${money(c.verified_amount_cents)} confirmed`) : t(ctx, 'case.verify2MetaFallback', null, 'Confirmed')],
    [t(ctx, 'case.verify3', null, 'Hardship and ownership reviewed'), t(ctx, 'case.verify3Meta', null, 'Human reviewer')],
    [t(ctx, 'case.verify4', null, 'Duplicate & fraud checks run'), t(ctx, 'case.verify4Meta', null, 'Before publication')],
  ];
  return html`<ul class="verify-list">
    ${items.map(([title, meta]) => html`<li>
      <span class="verify-list__check" aria-hidden="true">✓</span>
      <span><strong>${title}</strong><span class="verify-list__meta">${meta}</span></span>
    </li>`)}
  </ul>`;
}

/* ------------------------------------------------------------------ */
/* Public pages                                                        */
/* ------------------------------------------------------------------ */

function landing(ctx, { stats, featured }) {
  const primary = ctx.user
    ? (ctx.user.role === 'recipient'
      ? { href: '/recipient', label: t(ctx, 'dash.recipient.eyebrow', null, 'Go to your dashboard') }
      : ctx.user.role === 'donor'
        ? { href: '/cases', label: t(ctx, 'landing.help.cta', null, 'Find a verified case') }
        : { href: '/review', label: t(ctx, 'nav.review', null, 'Open review queue') })
    : { href: '/register', label: t(ctx, 'nav.join', null, 'Join ClearPath') };
  const body = html`
    <section class="hero">
      <div class="container hero-grid">
        <div class="hero-copy">
          <p class="eyebrow"><span class="pulse" aria-hidden="true"></span> ${t(ctx, 'landing.eyebrow', null, 'Privacy-first debt relief')}</p>
          <h1>${t(ctx, 'landing.titleLead', null, 'Help that reaches the person —')} <em>${t(ctx, 'landing.titleEm', null, 'not their identity.')}</em></h1>
          <p class="lead">${t(ctx, 'landing.lead', null, 'ClearPath connects verified people facing consumer debt with supporters who want to help. Every listing is human-reviewed and anonymized. Every payment is held until the creditor is confirmed.')}</p>
          <div class="hero-actions">
            <a class="button button--primary" href="${primary.href}">${primary.label}</a>
            <a class="button button--ghost" href="/cases">${t(ctx, 'landing.browse', null, 'Browse verified cases')}</a>
          </div>
          <div class="hero-trust">
            <span>${verifiedBadge(t(ctx, 'landing.trust.id', null, 'ID verified'))}</span>
            <span>${verifiedBadge(t(ctx, 'landing.trust.debt', null, 'Debt verified'))}</span>
            <span>${badge(t(ctx, 'landing.trust.noNames', null, 'No public names'), 'neutral', '◎')}</span>
          </div>
        </div>
        <div class="hero-visual" aria-label="${t(ctx, 'landing.live.title', null, 'Anonymized listing example')}">
          <div class="mock-card">
            <div class="mock-card__top">
              <span class="case-code">CP-4M2Q</span>
              ${verifiedBadge(t(ctx, 'card.verified', null, 'Verified'))}
            </div>
            <p class="mock-card__label">${categoryLabel('medical', ctx)} · ${stateLabel('OR', ctx)}</p>
            <div class="redaction redaction--wide"></div>
            <div class="redaction"></div>
            <div class="redaction redaction--short"></div>
            <div class="mock-card__grid">
              <div><span class="mock-kicker">${t(ctx, 'case.fundingVerified', null, 'Verified balance')}</span><strong>$2,480</strong></div>
              <div><span class="mock-kicker">${t(ctx, 'card.household', { count: 3 }, 'Household')}</span><strong>3</strong></div>
            </div>
            ${progress(161200, 248000, 'progress--large', t(ctx, 'progress.default', null, 'Funding progress'))}
            <div class="mock-card__row"><span>$1,612 ${t(ctx, 'card.pledged', null, 'pledged')}</span><span>65%</span></div>
            <div class="mock-card__private">
              <span aria-hidden="true">⌾</span>
              <span><strong>${t(ctx, 'landing.trust.noNames', null, 'Private by design.')}</strong> ${t(ctx, 'case.never1', null, 'Name, address, documents, and creditor account are never published.')}</span>
            </div>
          </div>
          <div class="hero-stamp">${t(ctx, 'landing.heroStampTop', null, 'Human-reviewed')}<br><strong>${t(ctx, 'landing.heroStampBottom', null, 'not scraped')}</strong></div>
        </div>
      </div>
    </section>

    <section class="section section--tint" id="paths">
      <div class="container">
        <div class="section-heading">
          <p class="eyebrow">${t(ctx, 'landing.paths.eyebrow', null, 'Choose your path')}</p>
          <h2>${t(ctx, 'landing.paths.title', null, 'Two clear ways to take part.')}</h2>
          <p class="lead">${t(ctx, 'landing.paths.lead', null, 'For supporters who want to pay verified debts, and for recipients who want to cash out money that reached them.')}</p>
        </div>
        <div class="choice-grid">
          <a class="choice-card choice-card--donate" href="/cases">
            <span class="choice-card__icon" aria-hidden="true">♥</span>
            <h3>${t(ctx, 'landing.paths.donateTitle', null, 'I want to donate')}</h3>
            <p>${t(ctx, 'landing.paths.donateBody', null, 'Choose a verified case and give any amount. Funds stay in escrow until confirmation, and nobody’s identity is exposed.')}</p>
            <span class="choice-card__cta">${t(ctx, 'landing.paths.donateCta', null, 'Browse cases and donate')} <span aria-hidden="true">→</span></span>
          </a>
          <a class="choice-card choice-card--cashout" href="/cashout">
            <span class="choice-card__icon" aria-hidden="true">⇩</span>
            <h3>${t(ctx, 'landing.paths.cashoutTitle', null, 'I want to cash out')}</h3>
            <p>${t(ctx, 'landing.paths.cashoutBody', null, 'Withdraw money that reached you through Q Card, First Iraqi Bank, or any Iraqi bank.')}</p>
            <span class="choice-card__cta">${t(ctx, 'landing.paths.cashoutCta', null, 'Start a cash-out')} <span aria-hidden="true">→</span></span>
          </a>
        </div>
      </div>
    </section>

    <section class="stats-band" aria-label="${t(ctx, 'landing.stats.cases', null, 'Platform statistics')}">
      <div class="container stats-grid">
        <div><strong>${stats.cases}</strong><span>${t(ctx, 'landing.stats.cases', null, 'verified cases')}</span></div>
        <div><strong>${money(stats.committed)}</strong><span>${t(ctx, 'landing.stats.pledged', null, 'pledged by supporters')}</span></div>
        <div><strong>${money(stats.delivered)}</strong><span>${t(ctx, 'landing.stats.released', null, 'released to recipients')}</span></div>
        <div><strong>${stats.states}</strong><span>${t(ctx, 'landing.stats.states', null, 'states represented')}</span></div>
      </div>
    </section>

    <section class="section" id="how">
      <div class="container">
        <div class="section-heading">
          <p class="eyebrow">${t(ctx, 'landing.how.eyebrow', null, 'How it works')}</p>
          <h2>${t(ctx, 'landing.how.title', null, 'Two private paths, one verified handoff.')}</h2>
          <p class="lead">${t(ctx, 'landing.how.lead', null, 'Recipients prove the debt. Supporters fund the balance. ClearPath verifies both sides before money moves.')}</p>
        </div>
        <div class="path-grid">
          <article class="path-card">
            <span class="path-card__label">${t(ctx, 'landing.need.label', null, 'If you need help')}</span>
            <ol class="step-list">
              <li><span>1</span><div><strong>${t(ctx, 'landing.step1.title', null, 'Create a private account')}</strong><p>${t(ctx, 'landing.step1.need', null, 'Use an email and a pseudonym. Your legal name is only used for verification.')}</p></div></li>
              <li><span>2</span><div><strong>${t(ctx, 'landing.step2.title', null, 'Verify your identity')}</strong><p>${t(ctx, 'landing.step2.need', null, 'Government ID, a selfie, and a phone check. Documents are encrypted and reviewed by a trained reviewer.')}</p></div></li>
              <li><span>3</span><div><strong>${t(ctx, 'landing.step3.title', null, 'Post the debt privately')}</strong><p>${t(ctx, 'landing.step3.need', null, 'Upload a creditor statement. We publish an anonymized summary, never your document.')}</p></div></li>
              <li><span>4</span><div><strong>${t(ctx, 'landing.step4.title', null, 'Receive help or cash out')}</strong><p>${t(ctx, 'landing.step4.need', null, 'After review, funds can go to the verified creditor or be cashed out to you through Q Card, First Iraqi Bank, or any Iraqi bank.')}</p></div></li>
            </ol>
            <a class="text-link" href="/register?role=recipient">${t(ctx, 'landing.need.cta', null, 'Start a private application')} <span aria-hidden="true">→</span></a>
          </article>
          <article class="path-card path-card--warm">
            <span class="path-card__label">${t(ctx, 'landing.help.label', null, 'If you want to help')}</span>
            <ol class="step-list">
              <li><span>1</span><div><strong>${t(ctx, 'landing.step1.title', null, 'Create a private account')}</strong><p>${t(ctx, 'landing.step1.help', null, 'Browse verified listings. You see the debt type, verified balance, state, and anonymized story.')}</p></div></li>
              <li><span>2</span><div><strong>${t(ctx, 'landing.step2.title', null, 'Pledge any amount')}</strong><p>${t(ctx, 'landing.step2.help', null, 'Your card is tokenized by the payment processor. ClearPath never stores the full number.')}</p></div></li>
              <li><span>3</span><div><strong>${t(ctx, 'landing.step3.title', null, 'Funds wait in escrow')}</strong><p>${t(ctx, 'landing.step3.help', null, 'Pledges are held while the creditor and documents are confirmed. Nothing is released early.')}</p></div></li>
              <li><span>4</span><div><strong>${t(ctx, 'landing.step4.title', null, 'See the receipt')}</strong><p>${t(ctx, 'landing.step4.help', null, 'Once released, you get a receipt showing the case code and amount — never the recipient’s identity.')}</p></div></li>
            </ol>
            <a class="text-link" href="/cases">${t(ctx, 'landing.help.cta', null, 'Find a verified case')} <span aria-hidden="true">→</span></a>
          </article>
        </div>
      </div>
    </section>

    <section class="section section--tint">
      <div class="container">
        <div class="section-heading">
          <p class="eyebrow">${t(ctx, 'landing.privacy.eyebrow', null, 'Privacy by design')}</p>
          <h2>${t(ctx, 'landing.privacy.title', null, 'We collect less, show less, and keep less.')}</h2>
        </div>
        <div class="feature-grid">
          <article class="feature-card">
            <div class="feature-icon" aria-hidden="true">◎</div>
            <h3>${t(ctx, 'landing.feature1.title', null, 'Anonymized by default')}</h3>
            <p>${t(ctx, 'landing.feature1.body', null, 'Public listings show a case code, debt category, state, verified amount, and a reviewed story. Names, addresses, photos, and account numbers stay private.')}</p>
          </article>
          <article class="feature-card">
            <div class="feature-icon" aria-hidden="true">⌾</div>
            <h3>${t(ctx, 'landing.feature2.title', null, 'Verified on both sides')}</h3>
            <p>${t(ctx, 'landing.feature2.body', null, 'Recipients verify identity and debt ownership. Supporters use a tokenized payment method. Reviewers look for duplicates, coercion, and fraud before publication.')}</p>
          </article>
          <article class="feature-card">
            <div class="feature-icon" aria-hidden="true">⇄</div>
            <h3>${t(ctx, 'landing.feature3.title', null, 'No direct contact')}</h3>
            <p>${t(ctx, 'landing.feature3.body', null, 'There is no public messaging, no donor-to-recipient chat, and no way to find a recipient’s real identity through the platform.')}</p>
          </article>
          <article class="feature-card">
            <div class="feature-icon" aria-hidden="true">▣</div>
            <h3>${t(ctx, 'landing.feature4.title', null, 'Protected payments')}</h3>
            <p>${t(ctx, 'landing.feature4.body', null, 'Pledges are held until the case is complete. Funds go to the verified creditor or a verified cash-out account — never as untraceable cash.')}</p>
          </article>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-heading section-heading--row">
          <div>
            <p class="eyebrow">${t(ctx, 'landing.live.eyebrow', null, 'Live cases')}</p>
            <h2>${t(ctx, 'landing.live.title', null, 'Verified need, without the exposure.')}</h2>
          </div>
          <a class="button button--ghost button--small" href="/cases">${t(ctx, 'landing.live.seeAll', null, 'See all cases')}</a>
        </div>
        ${featured.length
          ? html`<div class="case-grid">${featured.map((c) => caseCard(ctx, c))}</div>`
          : emptyState({
            title: t(ctx, 'landing.live.emptyTitle', null, 'No verified cases yet'),
            body: t(ctx, 'landing.live.emptyBody', null, 'New cases appear here after human review.'),
            action: html`<a class="button button--primary button--small" href="/register?role=recipient">${t(ctx, 'landing.live.apply', null, 'Apply for help')}</a>`,
          })}
      </div>
    </section>

    <section class="section section--ink">
      <div class="container privacy-promise">
        <div>
          <p class="eyebrow">${t(ctx, 'landing.promise.eyebrow', null, 'The privacy promise')}</p>
          <h2>${t(ctx, 'landing.promise.title', null, 'What we will never publish.')}</h2>
          <p class="lead">${t(ctx, 'landing.promise.lead', null, 'A supporter should be able to trust the need without knowing the person. A recipient should be able to ask for help without being exposed.')}</p>
        </div>
        <ul class="never-list">
          <li><span aria-hidden="true">×</span> ${t(ctx, 'landing.promise.item1', null, 'Legal names or pseudonyms linked to a real identity')}</li>
          <li><span aria-hidden="true">×</span> ${t(ctx, 'landing.promise.item2', null, 'Home addresses, employer, or exact location')}</li>
          <li><span aria-hidden="true">×</span> ${t(ctx, 'landing.promise.item3', null, 'Photos, selfies, or identity documents')}</li>
          <li><span aria-hidden="true">×</span> ${t(ctx, 'landing.promise.item4', null, 'Creditor account numbers or statements')}</li>
          <li><span aria-hidden="true">×</span> ${t(ctx, 'landing.promise.item5', null, 'Direct contact details or private messages')}</li>
        </ul>
      </div>
    </section>

    <section class="section">
      <div class="container cta-band">
        <div>
          <h2>${t(ctx, 'landing.cta.title', null, 'Debt relief should not cost dignity.')}</h2>
          <p>${t(ctx, 'landing.cta.lead', null, 'Whether you need a hand or want to offer one, the first step is the same: a verified, private account.')}</p>
        </div>
        <div class="cta-band__actions">
          <a class="button button--primary" href="/register?role=recipient">${t(ctx, 'landing.cta.need', null, 'I need help')}</a>
          <a class="button button--ghost" href="/register?role=donor">${t(ctx, 'landing.cta.help', null, 'I want to help')}</a>
        </div>
      </div>
    </section>
  `;
  return layout(ctx, { title: null, body });
}

function casesIndex(ctx, { cases, filters, total }) {
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'cases.eyebrow', null, 'Verified listings'),
        title: t(ctx, 'cases.title', null, 'Browse cases'),
        lead: t(ctx, 'cases.lead', null, 'Every case below has passed identity and debt-document review. Listings are anonymized; the full verification record stays private.'),
        actions: ctx.user && ctx.user.role === 'recipient'
          ? html`<a class="button button--primary button--small" href="/recipient/cases/new">${t(ctx, 'cases.postDebt', null, 'Post a debt')}</a>`
          : html`<a class="button button--ghost button--small" href="/safety">${t(ctx, 'cases.howVerify', null, 'How we verify')}</a>`,
      })}

      <form class="filter-bar" method="get" action="/cases" role="search" aria-label="${t(ctx, 'cases.filterLabel', null, 'Filter cases')}">
        <div class="field">
          <label for="category">${t(ctx, 'cases.debtType', null, 'Debt type')}</label>
          <select id="category" name="category">
            <option value="">${t(ctx, 'cases.allTypes', null, 'All types')}</option>
            ${categoryOptions(ctx, filters.category)}
          </select>
        </div>
        <div class="field">
          <label for="state">${t(ctx, 'cases.state', null, 'State')}</label>
          <select id="state" name="state">
            <option value="">${t(ctx, 'cases.allStates', null, 'All states')}</option>
            ${stateOptions(filters.state, ctx)}
          </select>
        </div>
        <div class="field">
          <label for="sort">${t(ctx, 'cases.sort', null, 'Sort')}</label>
          <select id="sort" name="sort">
            <option value="urgent" ${filters.sort === 'urgent' ? raw('selected') : null}>${t(ctx, 'cases.sortUrgent', null, 'Urgent first')}</option>
            <option value="newest" ${filters.sort === 'newest' ? raw('selected') : null}>${t(ctx, 'cases.sortNewest', null, 'Newest')}</option>
            <option value="smallest" ${filters.sort === 'smallest' ? raw('selected') : null}>${t(ctx, 'cases.sortSmallest', null, 'Smallest balance')}</option>
          </select>
        </div>
        <div class="filter-bar__actions">
          <button class="button button--primary button--small" type="submit">${t(ctx, 'cases.apply', null, 'Apply filters')}</button>
          ${filters.category || filters.state || filters.sort !== 'urgent' ? html`<a class="text-link" href="/cases">${t(ctx, 'cases.reset', null, 'Reset')}</a>` : null}
        </div>
      </form>

      <div class="results-bar">
        <p>${total === 1 ? t(ctx, 'cases.resultOne', null, '1 verified case') : t(ctx, 'cases.resultMany', { count: total }, `${total} verified cases`)}</p>
        <p class="muted small">${t(ctx, 'cases.onlyApproved', null, 'Only cases with human-approved identity and debt verification appear here.')}</p>
      </div>

      ${cases.length
        ? html`<div class="case-grid">${cases.map((c) => caseCard(ctx, c))}</div>`
        : emptyState({
          title: t(ctx, 'cases.emptyTitle', null, 'No cases match those filters'),
          body: t(ctx, 'cases.emptyBody', null, 'Try a different debt type or state. New verified cases are added as reviewers finish checks.'),
          action: html`<a class="button button--ghost button--small" href="/cases">${t(ctx, 'cases.clear', null, 'Clear filters')}</a>`,
        })}
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'cases.pageTitle', null, 'Browse verified cases'), body });
}

function caseDetail(ctx, { c, raised, isOwner, isReviewer, pledgeError = null }) {
  const goal = Number(c.verified_amount_cents || c.amount_cents);
  const remaining = Math.max(0, goal - raised);
  const canPledge = ['verified'].includes(c.status) && remaining > 0;
  const isSelf = isOwner;
  let action;
  if (isSelf) {
    action = html`<a class="button button--primary button--block" href="/recipient/cases/${c.public_code}">${t(ctx, 'case.manage', null, 'Manage your case')}</a>`;
  } else if (isReviewer) {
    action = html`<a class="button button--primary button--block" href="/review/cases/${c.public_code}">${t(ctx, 'case.openReview', null, 'Open review record')}</a>`;
  } else if (canPledge && ctx.user) {
    action = html`<a class="button button--primary button--block" href="/cases/${c.public_code}/pledge">${t(ctx, 'case.pledge', null, 'Pledge securely')}</a>`;
  } else if (canPledge && !ctx.user) {
    action = html`<a class="button button--primary button--block" href="/login?next=${encodeURIComponent(`/cases/${c.public_code}/pledge`)}">${t(ctx, 'case.loginToPledge', null, 'Log in to pledge')}</a>`;
  } else if (c.status === 'paid') {
    action = html`<div class="completed-note">${badge(t(ctx, 'card.completed', null, 'Completed'), 'complete', '✓')}<p>${t(ctx, 'case.completedBody', null, 'This balance was fully pledged and released to the verified creditor.')}</p></div>`;
  } else {
    action = html`<div class="completed-note">${badge(t(ctx, 'case.fundedBadge', null, 'Fully pledged'), 'pending', '✓')}<p>${t(ctx, 'case.fundedBody', null, 'This case is fully pledged. Funds are awaiting final confirmation.')}</p></div>`;
  }

  const body = html`
    <div class="container case-page">
      <nav class="breadcrumb" aria-label="${t(ctx, 'aria.breadcrumb', null, 'Breadcrumb')}"><a href="/cases">${t(ctx, 'case.breadcrumb', null, 'Cases')}</a><span aria-hidden="true">/</span><span>${c.public_code}</span></nav>
      ${publicCaseHeader(ctx, c)}
      <div class="case-layout">
        <div class="case-main">
          <section class="prose-card">
            <h2>${t(ctx, 'case.situation', null, 'The situation')}</h2>
            ${paragraphs(demoCase(ctx, c.public_code, 'public_story', c.public_story))}
            <p class="prose-note">${t(ctx, 'case.situationNote', null, 'This summary was written for public view and reviewed for identifying details. The recipient’s private statement is not published.')}</p>
          </section>

          <section class="prose-card">
            <h2>${t(ctx, 'case.verifiedTitle', null, 'What we verified')}</h2>
            ${verificationList(ctx, c)}
            <div class="privacy-callout">
              <span class="privacy-callout__icon" aria-hidden="true">⌾</span>
              <div>
                <strong>${t(ctx, 'case.verifyNoExposureTitle', null, 'Verification without exposure')}</strong>
                <p>${t(ctx, 'case.verifyNoExposureBody', null, 'Reviewers saw the documents so you do not have to. Names, statements, account numbers, and identity documents are encrypted and access-logged.')}</p>
              </div>
            </div>
          </section>

          <section class="prose-card">
            <h2>${t(ctx, 'case.moneyTitle', null, 'How the money moves')}</h2>
            <ol class="money-flow">
              <li><span>1</span><div><strong>${t(ctx, 'case.money1Title', null, 'You pledge')}</strong><p>${t(ctx, 'case.money1Body', null, 'Your payment method is tokenized by the processor. ClearPath stores only a reference and the last four digits.')}</p></div></li>
              <li><span>2</span><div><strong>${t(ctx, 'case.money2Title', null, 'Funds are held')}</strong><p>${t(ctx, 'case.money2Body', null, 'Pledges sit in escrow while the case reaches its verified goal and the payout route is confirmed.')}</p></div></li>
              <li><span>3</span><div><strong>${t(ctx, 'case.money3Title', null, 'We pay the creditor')}</strong><p>${t(ctx, 'case.money3Body', null, 'After review, funds are released directly to the verified creditor account. No cash is sent to the recipient.')}</p></div></li>
              <li><span>4</span><div><strong>${t(ctx, 'case.money4Title', null, 'You get a receipt')}</strong><p>${t(ctx, 'case.money4Body', null, 'The receipt shows the case code, amount, and status — never the recipient’s identity.')}</p></div></li>
            </ol>
          </section>

          <section class="prose-card prose-card--quiet">
            <h2>${t(ctx, 'case.reportTitle', null, 'Report a concern')}</h2>
            <p class="muted">${t(ctx, 'case.reportBody', null, 'If something feels off, tell a reviewer. Reports are private and reviewed by a human.')}</p>
            ${ctx.user
              ? html`<details class="disclosure">
                  <summary>${t(ctx, 'case.reportSummary', null, 'Report this listing')}</summary>
                  <form method="post" action="/cases/${c.public_code}/report" class="stack-form">
                    ${csrfInput(ctx)}
                    <div class="field">
                      <label for="reason">${t(ctx, 'case.reason', null, 'Reason')}</label>
                      <select id="reason" name="reason" required>
                        ${REPORT_REASONS.map((r) => html`<option value="${r.key}">${t(ctx, `report.${r.key}`, null, r.label)}</option>`)}
                      </select>
                    </div>
                    <div class="field">
                      <label for="details">${t(ctx, 'case.reportDetails', null, 'What should we know?')} <span class="optional">${t(ctx, 'common.optional', null, '(optional)')}</span></label>
                      <textarea id="details" name="details" rows="3" maxlength="1000"></textarea>
                    </div>
                    <button class="button button--ghost button--small" type="submit">${t(ctx, 'case.reportSend', null, 'Send private report')}</button>
                  </form>
                </details>`
              : html`<p class="small"><a class="text-link" href="/login">${t(ctx, 'common.login', null, 'Log in')}</a> ${t(ctx, 'case.reportLogin', null, 'to report a listing.')}</p>`}
          </section>
        </div>
        <div class="case-side">
          ${fundingPanel(ctx, c, raised, { action })}
          ${pledgeError ? errorBox(pledgeError, ctx) : null}
          <section class="side-card">
            <h2>${t(ctx, 'case.publicDesign', null, 'Public by design')}</h2>
            <ul class="tick-list">
              <li>${t(ctx, 'case.public1', null, 'Debt type and verified balance')}</li>
              <li>${t(ctx, 'case.public2', null, 'State and household size')}</li>
              <li>${t(ctx, 'case.public3', null, 'Reviewed, anonymized story')}</li>
              <li>${t(ctx, 'case.public4', null, 'Verification badges and progress')}</li>
            </ul>
            <h2>${t(ctx, 'case.neverPublic', null, 'Never public')}</h2>
            <ul class="cross-list">
              <li>${t(ctx, 'case.never1', null, 'Legal name or contact details')}</li>
              <li>${t(ctx, 'case.never2', null, 'Address, employer, or exact location')}</li>
              <li>${t(ctx, 'case.never3', null, 'Documents, photos, or account numbers')}</li>
            </ul>
          </section>
          <section class="side-card side-card--warm">
            <h2>${t(ctx, 'case.beforePledge', null, 'Before you pledge')}</h2>
            <p class="small">${t(ctx, 'case.beforePledgeBody', null, 'Only give what you can afford. A pledge is a commitment, not an investment. ClearPath never guarantees a particular outcome and never asks for gift cards, crypto, or off-platform transfers.')}</p>
            <a class="text-link" href="/safety">${t(ctx, 'case.readSafety', null, 'Read the safety guide')}</a>
          </section>
        </div>
      </div>
    </div>
  `;
  return layout(ctx, {
    title: t(ctx, 'case.pageTitle', { code: c.public_code, category: categoryLabel(c.category, ctx) }, `${c.public_code} · ${categoryLabel(c.category, ctx)} debt`),
    body,
    wide: true,
  });
}

/* ------------------------------------------------------------------ */
/* Authentication                                                      */
/* ------------------------------------------------------------------ */

function login(ctx, { error = null, email = '', next = '' }) {
  const body = html`<div class="container auth-layout">
    <div class="auth-copy">
      <p class="eyebrow">${t(ctx, 'auth.login.eyebrow', null, 'Welcome back')}</p>
      <h1>${t(ctx, 'auth.login.title', null, 'Sign in privately.')}</h1>
      <p class="lead">${t(ctx, 'auth.login.lead', null, 'Your handle is what other members see. Your legal identity is only used for verification and is never published.')}</p>
      <div class="auth-points">
        <div><span aria-hidden="true">⌾</span><p>${t(ctx, 'auth.login.point1', null, 'No public profile. There is no searchable directory of people asking for help.')}</p></div>
        <div><span aria-hidden="true">▣</span><p>${t(ctx, 'auth.login.point2', null, 'Tokenized payments. Full card numbers never touch ClearPath servers.')}</p></div>
        <div><span aria-hidden="true">✓</span><p>${t(ctx, 'auth.login.point3', null, 'Human review. Every listing is checked before it goes live.')}</p></div>
      </div>
      ${config.DEMO_MODE ? html`<details class="demo-box">
        <summary>${t(ctx, 'auth.demo.title', null, 'Sandbox demo accounts')}</summary>
        <p class="small">${t(ctx, 'auth.demo.note', null, 'These accounts exist only in this local demo. Never use demo credentials in production.')}</p>
        <table class="demo-table">
          <tr><td>${roleLabel('donor', ctx)}</td><td><code>donor@example.com</code></td><td><code>DonorDemo!234</code></td></tr>
          <tr><td>${roleLabel('recipient', ctx)}</td><td><code>recipient@example.com</code></td><td><code>RecipientDemo!234</code></td></tr>
          <tr><td>${roleLabel('reviewer', ctx)}</td><td><code>reviewer@clearpath.local</code></td><td><code>ReviewerDemo!234</code></td></tr>
          <tr><td>${roleLabel('admin', ctx)}</td><td><code>admin@clearpath.local</code></td><td><code>AdminDemo!234</code></td></tr>
        </table>
      </details>` : null}
    </div>
    <div class="auth-card">
      <h2>${t(ctx, 'auth.login.formTitle', null, 'Log in')}</h2>
      ${errorBox(error, ctx)}
      <form method="post" action="/login" class="stack-form">
        ${csrfInput(ctx)}
        <input type="hidden" name="next" value="${next}">
        <div class="field">
          <label for="email">${t(ctx, 'auth.login.email', null, 'Email')}</label>
          <input id="email" name="email" type="email" autocomplete="email" dir="ltr" required value="${email}">
        </div>
        <div class="field">
          <label for="password">${t(ctx, 'auth.login.password', null, 'Password')}</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required>
        </div>
        <button class="button button--primary button--block" type="submit">${t(ctx, 'auth.login.button', null, 'Log in')}</button>
      </form>
      <p class="auth-alt">${t(ctx, 'auth.login.newHere', null, 'New here?')} <a class="text-link" href="/register">${t(ctx, 'auth.login.create', null, 'Create a private account')}</a></p>
      <p class="auth-fine">${t(ctx, 'auth.login.fine', null, 'We use generic error messages and rate limiting to protect accounts. If you do not have access to your email, contact support.')}</p>
    </div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'auth.login.formTitle', null, 'Log in'), body });
}

function register(ctx, { error = null, values = {}, role = 'recipient' }) {
  const body = html`<div class="container auth-layout auth-layout--register">
    <div class="auth-copy">
      <p class="eyebrow">${t(ctx, 'auth.register.eyebrow', null, 'Join ClearPath')}</p>
      <h1>${t(ctx, 'auth.register.title', null, 'Start with a pseudonym.')}</h1>
      <p class="lead">${t(ctx, 'auth.register.lead', null, 'Choose the path that fits. You can browse verified cases as a supporter, or begin a private application for debt help.')}</p>
      <div class="privacy-mini">
        <h2>${t(ctx, 'auth.register.next', null, 'What happens next')}</h2>
        <ul class="tick-list">
          <li>${t(ctx, 'auth.register.next1', null, 'We verify your email, then your phone.')}</li>
          <li>${t(ctx, 'auth.register.next2', null, 'Recipients verify identity and debt documents before a listing can go live.')}</li>
          <li>${t(ctx, 'auth.register.next3', null, 'Supporters add a tokenized payment method only when they pledge.')}</li>
          <li>${t(ctx, 'auth.register.next4', null, 'You can export or delete your data from Settings.')}</li>
        </ul>
      </div>
      <p class="small muted">${t(ctx, 'auth.register.legal', null, 'By joining you agree to the Terms and Privacy Notice. You must be 18 or older.')} <a class="text-link" href="/legal/terms">${t(ctx, 'footer.terms', null, 'Terms')}</a> · <a class="text-link" href="/legal/privacy">${t(ctx, 'footer.privacy', null, 'Privacy Notice')}</a></p>
    </div>
    <div class="auth-card">
      <h2>${t(ctx, 'auth.register.formTitle', null, 'Create account')}</h2>
      ${errorBox(error, ctx)}
      <form method="post" action="/register" class="stack-form">
        ${csrfInput(ctx)}
        <fieldset class="role-choice">
          <legend>${t(ctx, 'auth.register.roleLegend', null, 'I am here to…')}</legend>
          <label class="role-option ${role === 'recipient' ? 'is-selected' : ''}">
            <input type="radio" name="role" value="recipient" ${role === 'recipient' ? raw('checked') : null}>
            <span><strong>${t(ctx, 'auth.register.roleRecipient', null, 'Get help with a debt')}</strong><small>${t(ctx, 'auth.register.roleRecipientSmall', null, 'Private application, identity and document verification')}</small></span>
          </label>
          <label class="role-option ${role === 'donor' ? 'is-selected' : ''}">
            <input type="radio" name="role" value="donor" ${role === 'donor' ? raw('checked') : null}>
            <span><strong>${t(ctx, 'auth.register.roleDonor', null, 'Support verified cases')}</strong><small>${t(ctx, 'auth.register.roleDonorSmall', null, 'Browse anonymized listings and pledge securely')}</small></span>
          </label>
        </fieldset>
        <div class="field">
          <label for="email">${t(ctx, 'auth.login.email', null, 'Email')}</label>
          <input id="email" name="email" type="email" autocomplete="email" dir="ltr" required value="${values.email || ''}">
          <p class="field-hint">${t(ctx, 'auth.register.emailHint', null, 'Used for sign-in and security notices. Encrypted at rest.')}</p>
        </div>
        <div class="field">
          <label for="password">${t(ctx, 'auth.login.password', null, 'Password')}</label>
          <input id="password" name="password" type="password" autocomplete="new-password" minlength="10" required>
          <p class="field-hint">${t(ctx, 'auth.register.passwordHint', null, 'At least 10 characters. A passphrase is best.')}</p>
        </div>
        <div class="field">
          <label for="password2">${t(ctx, 'auth.register.confirm', null, 'Confirm password')}</label>
          <input id="password2" name="password2" type="password" autocomplete="new-password" minlength="10" required>
        </div>
        <div class="consent-stack">
          ${checkbox('terms', 'yes', t(ctx, 'auth.register.terms', null, 'I agree to the Terms of Use.'), { required: true })}
          ${checkbox('privacy', 'yes', t(ctx, 'auth.register.privacy', null, 'I have read the Privacy Notice and consent to identity and document verification.'), { required: true })}
          ${checkbox('age', 'yes', t(ctx, 'auth.register.age', null, 'I confirm I am 18 or older.'), { required: true })}
        </div>
        <button class="button button--primary button--block" type="submit">${t(ctx, 'auth.register.create', null, 'Create private account')}</button>
      </form>
      <p class="auth-alt">${t(ctx, 'auth.register.already', null, 'Already have an account?')} <a class="text-link" href="/login">${t(ctx, 'auth.register.login', null, 'Log in')}</a></p>
    </div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'auth.register.create', null, 'Create a private account'), body });
}

/* ------------------------------------------------------------------ */
/* Recipient                                                           */
/* ------------------------------------------------------------------ */

function verificationStep(ctx, status, number, title, text, action = null) {
  const state = status === 'verified' ? 'done' : status === 'pending' ? 'pending' : status === 'rejected' ? 'attention' : 'todo';
  const statusBadge = status === 'verified'
    ? badge(t(ctx, 'verify.verified', null, 'Verified'), 'verified')
    : status === 'pending'
      ? badge(t(ctx, 'verify.inReview', null, 'In review'), 'pending')
      : status === 'rejected'
        ? badge(t(ctx, 'verify.changes', null, 'Changes requested'), 'danger')
        : badge(t(ctx, 'verify.notStarted', null, 'Not started'), 'neutral');
  return html`<article class="verify-step verify-step--${state}">
    <div class="verify-step__number" aria-hidden="true">${status === 'verified' ? '✓' : number}</div>
    <div class="verify-step__body">
      <div class="verify-step__head">
        <h2>${title}</h2>
        ${statusBadge}
      </div>
      <div class="verify-step__text">${text}</div>
      ${action || null}
    </div>
  </article>`;
}

function verifyCenter(ctx, { profile, emailVerified, phoneVerified, identityStatus, pendingDocs, phonePending, blockers, isRecipient = true, error = null }) {
  const identity = identityStatus || 'unstarted';
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: isRecipient ? t(ctx, 'verify.eyebrowRecipient', null, 'Recipient verification') : t(ctx, 'verify.eyebrowAccount', null, 'Account verification'),
        title: isRecipient ? t(ctx, 'verify.titleRecipient', null, 'Prove the need, not your identity to the public.') : t(ctx, 'verify.titleDonor', null, 'Secure your account.'),
        lead: isRecipient
          ? t(ctx, 'verify.leadRecipient', null, 'These steps unlock a private debt listing. Your legal name and documents are encrypted, access-logged, and never shown on a public page.')
          : t(ctx, 'verify.leadDonor', null, 'Verify your email and phone so you can pledge securely. Supporters are never asked for identity documents.'),
        actions: html`<a class="button button--ghost button--small" href="${isRecipient ? '/recipient' : '/donor'}">${t(ctx, 'verify.back', null, 'Back to dashboard')}</a>`,
      })}
      ${error ? errorBox(error, ctx) : null}
      <div class="verify-layout">
        <div class="verify-steps">
          ${verificationStep(
            ctx,
            emailVerified ? 'verified' : 'todo', '1', t(ctx, 'verify.emailTitle', null, 'Email address'),
            html`<p>${t(ctx, 'auth.register.emailHint', null, 'We use this for sign-in and security notices. It is never shown to supporters.')}</p>${emailVerified ? html`<p class="small muted">${t(ctx, 'verify.verified', null, 'Verified')} ${profile.email_verified_at ? dateShort(profile.email_verified_at, ctx) : ''}</p>` : html`<p class="small muted">${t(ctx, 'verify.emailPending', null, 'Check your inbox for a verification link, or use the sandbox shortcut below.')}</p>`}`,
            !emailVerified && config.DEMO_MODE ? html`<form method="post" action="/demo/verify-email">${csrfInput(ctx)}<button class="button button--ghost button--small" type="submit">${t(ctx, 'notice.demo_email_verified', null, 'Sandbox: mark email verified')}</button></form>` : null,
          )}

          ${verificationStep(
            ctx,
            phoneVerified ? 'verified' : phonePending ? 'pending' : 'todo', '2', t(ctx, 'verify.phoneTitle', null, 'Phone'),
            phoneVerified
              ? html`<p>${t(ctx, 'verify.phoneDone', null, 'Your phone is verified. It stays private and is only used for account security.')}</p>`
              : html`<p>${t(ctx, 'verify.phoneBody', null, 'A code confirms you control the number. We never share it or use it for marketing.')}</p>
                ${phonePending ? html`<p class="small muted">${t(ctx, 'notice.phone_sent', null, 'Code sent. Enter the 6-digit code below.')}</p>
                  <form method="post" action="/verify/phone/confirm" class="inline-form-row">
                    ${csrfInput(ctx)}
                    <div class="field"><label for="code">${t(ctx, 'verify.codeLabel', null, '6-digit code')}</label><input id="code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" dir="ltr" required></div>
                    <button class="button button--primary button--small" type="submit">${t(ctx, 'verify.confirmCode', null, 'Confirm code')}</button>
                  </form>
                  <form method="post" action="/verify/phone/send" class="inline-form">${csrfInput(ctx)}<button class="link-button" type="submit">${t(ctx, 'verify.resend', null, 'Resend code')}</button></form>`
                : html`<form method="post" action="/verify/phone/send" class="inline-form-row">
                    ${csrfInput(ctx)}
                    <div class="field"><label for="phone">${t(ctx, 'verify.mobile', null, 'Mobile number')}</label><input id="phone" name="phone" type="tel" autocomplete="tel" dir="ltr" placeholder="+964 555 010 0000" required></div>
                    <button class="button button--primary button--small" type="submit">${t(ctx, 'verify.sendCode', null, 'Send code')}</button>
                  </form>`}`,
          )}

          ${isRecipient ? html`
            ${verificationStep(
              ctx,
              identity, '3', t(ctx, 'verify.identityTitle', null, 'Identity'),
            html`
              <p>${t(ctx, 'verify.identityBody', null, 'We match a government ID to a selfie. A human reviewer checks the match; the images are encrypted and never published.')}</p>
              ${identity === 'pending'
                ? html`<div class="inline-note">${badge(t(ctx, 'verify.inReview', null, 'In review'), 'pending')} ${t(ctx, 'verify.identityPending', null, 'Your documents are with a reviewer. You will be able to post a debt as soon as identity is approved.')}</div>
                    ${pendingDocs.length ? html`<ul class="doc-list">${pendingDocs.map((d) => html`<li><span>${d.kind === 'gov_id' ? t(ctx, 'doc.gov_id', null, 'Government ID') : t(ctx, 'doc.selfie', null, 'Selfie')}</span><span class="muted small">${dateShort(d.created_at, ctx)} · ${t(ctx, `doc.status.${d.status}`, null, d.status)}</span></li>`)}</ul>` : null}
                    ${config.DEMO_MODE ? html`<form method="post" action="/demo/approve-identity" class="demo-inline">${csrfInput(ctx)}<button class="button button--ghost button--small" type="submit">${t(ctx, 'notice.demo_identity_approved', null, 'Sandbox: approve my identity')}</button><span class="small muted">${t(ctx, 'auth.demo.note', null, 'Skips the reviewer step in this local demo.')}</span></form>` : null}`
                : html`${identity === 'rejected' && profile.identity_review_note ? html`<div class="notice notice--error"><span>${t(ctx, 'rcase.reviewerNote', null, 'Reviewer note')}: ${profile.identity_review_note}</span></div>` : null}
                  <form method="post" action="/verify/identity" class="stack-form" data-upload-form>
                    ${csrfInput(ctx)}
                    <div class="form-row">
                      <div class="field">
                        <label for="legal_name">${t(ctx, 'verify.legalName', null, 'Legal name')}</label>
                        <input id="legal_name" name="legal_name" autocomplete="name" required maxlength="120" value="${profile.legal_name_enc ? profile.legal_name : ''}">
                      </div>
                      <div class="field">
                        <label for="dob">${t(ctx, 'verify.dob', null, 'Date of birth')}</label>
                        <input id="dob" name="dob" type="date" dir="ltr" required value="${profile.dob || ''}">
                      </div>
                    </div>
                    <div class="form-row">
                      <div class="field">
                        <label for="region_state">${t(ctx, 'verify.state', null, 'State')}</label>
                        <select id="region_state" name="region_state" required>${stateOptions(profile.region_state, ctx)}</select>
                      </div>
                      <div class="field">
                        <label for="id_type">${t(ctx, 'verify.idType', null, 'ID type')}</label>
                        <select id="id_type" name="id_type"><option value="drivers_license">${t(ctx, 'idtype.drivers_license', null, 'Driver’s license')}</option><option value="state_id">${t(ctx, 'idtype.state_id', null, 'State ID')}</option><option value="passport">${t(ctx, 'idtype.passport', null, 'Passport')}</option></select>
                      </div>
                    </div>
                    ${fileField({ target: 'gov_id_data', ctx, label: t(ctx, 'verify.govIdLabel', null, 'Government ID'), hint: t(ctx, 'verify.govIdHint', null, 'A clear photo or PDF of the front of your ID. Max 3 MB.'), required: true })}
                    ${fileField({ target: 'selfie_data', ctx, label: t(ctx, 'verify.selfieLabel', null, 'Selfie for liveness check'), hint: t(ctx, 'verify.selfieHint', null, 'A recent photo of your face. Do not include other people. Max 3 MB.'), accept: 'image/jpeg,image/png', required: true })}
                    ${checkbox('identity_consent', 'yes', t(ctx, 'auth.register.privacy', null, 'I consent to ClearPath and its reviewers processing these documents for identity verification.'), { required: true })}
                    <button class="button button--primary" type="submit">${t(ctx, 'verify.submitReview', null, 'Submit for review')}</button>
                  </form>`}`,
          )}

            ${verificationStep(
              ctx,
              blockers.length ? 'todo' : 'verified', '4', t(ctx, 'verify.postTitle', null, 'Post a debt'),
              blockers.length
                ? html`<p>${t(ctx, 'verify.postBlocked', null, 'Complete the steps above to unlock private debt posting.')}</p><ul class="plain-list">${blockers.map((b) => html`<li>${translateServer(ctx.locale, b)}</li>`)}</ul>`
                : html`<p>${t(ctx, 'verify.postReady', null, 'Your identity is verified. You can create an anonymized listing and upload the creditor statement for review.')}</p><a class="button button--primary button--small" href="/recipient/cases/new">${t(ctx, 'cases.postDebt', null, 'Post a debt')}</a>`,
            )}
          ` : html`<div class="inline-note"><strong>${t(ctx, 'verify.donorReady', null, 'You’re all set. Supporters do not need identity verification. Once your email and phone are verified, you can pledge securely.')}</strong></div>`}
        </div>

        <aside class="verify-side">
          <section class="side-card">
            <h2>${t(ctx, 'verify.whoSees', null, 'Who sees what')}</h2>
            <ul class="tick-list">
              <li>${t(ctx, 'verify.whoReviewers', null, 'Reviewers: identity, documents, creditor details')}</li>
              <li>${t(ctx, 'verify.whoSupporters', null, 'Supporters: anonymized story, debt type, state, verified amount')}</li>
              <li>${t(ctx, 'verify.whoPublic', null, 'Public: the same anonymized listing — no name or documents')}</li>
            </ul>
          </section>
          <section class="side-card side-card--warm">
            <h2>${t(ctx, 'verify.securityTips', null, 'Security tips')}</h2>
            <ul class="cross-list">
              <li>${t(ctx, 'dash.recipient.safety1', null, 'Never pay a fee to receive help.')}</li>
              <li>${t(ctx, 'dash.recipient.safety2', null, 'Never share a one-time code or password.')}</li>
              <li>${t(ctx, 'dash.recipient.safety3', null, 'ClearPath will not ask for gift cards or crypto.')}</li>
              <li>${t(ctx, 'dash.recipient.safety4', null, 'Report anyone who asks to move the conversation off-platform.')}</li>
            </ul>
          </section>
          <section class="side-card">
            <h2>${t(ctx, 'verify.needChange', null, 'Need to change something?')}</h2>
            <p class="small">${t(ctx, 'verify.needChangeBody', null, 'You can resubmit identity documents if a reviewer requests changes. Contact support if your legal name changes or a document was uploaded by mistake.')}</p>
          </section>
        </aside>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'verify.pageTitle', null, 'Verification'), body, wide: true });
}

function recipientDashboard(ctx, { profile, cases, verification, blockers }) {
  const active = cases.filter((c) => !['closed', 'rejected'].includes(c.status));
  const totalRequested = active.reduce((sum, c) => sum + Number(c.verified_amount_cents || c.amount_cents), 0);
  const totalRaised = active.reduce((sum, c) => sum + Number(c.raised_cents || 0), 0);
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'dash.recipient.eyebrow', null, 'Recipient dashboard'),
        title: t(ctx, 'dash.recipient.title', { handle: demoHandle(ctx, ctx.user.handle) }, `Hello, ${ctx.user.handle}.`),
        lead: t(ctx, 'dash.recipient.lead', null, 'Your private workspace. Nothing here is visible to supporters until a reviewer approves a listing.'),
        actions: html`<a class="button button--primary button--small" href="${blockers.length ? '/verify' : '/recipient/cases/new'}">${blockers.length ? t(ctx, 'dash.recipient.finish', null, 'Finish verification') : t(ctx, 'dash.recipient.post', null, 'Post a debt')}</a>`,
      })}

      <div class="dashboard-grid">
        <section class="panel panel--verification">
          <div class="panel__head">
            <h2>${t(ctx, 'dash.recipient.verification', null, 'Verification')}</h2>
            <span>${t(ctx, 'dash.recipient.percent', { percent: verification.percent }, `${verification.percent}% complete`)}</span>
          </div>
          ${progress(verification.done, verification.total, 'progress--large', t(ctx, 'dash.recipient.verification', null, 'Verification'))}
          <ul class="check-list">
            <li class="${verification.email ? 'is-done' : ''}"><span aria-hidden="true">${verification.email ? '✓' : '○'}</span> ${t(ctx, 'dash.recipient.email', null, 'Email verified')}</li>
            <li class="${verification.phone ? 'is-done' : ''}"><span aria-hidden="true">${verification.phone ? '✓' : '○'}</span> ${t(ctx, 'dash.recipient.phone', null, 'Phone verified')}</li>
            <li class="${verification.identity ? 'is-done' : ''}"><span aria-hidden="true">${verification.identity ? '✓' : '○'}</span> ${t(ctx, 'dash.recipient.identity', null, 'Identity approved')} ${verification.identityPending ? t(ctx, 'dash.recipient.inReview', null, '· in review') : ''}</li>
            <li class="${blockers.length ? '' : 'is-done'}"><span aria-hidden="true">${blockers.length ? '○' : '✓'}</span> ${t(ctx, 'dash.recipient.ready', null, 'Ready to post')}</li>
          </ul>
          ${blockers.length ? html`<div class="inline-note">${blockers.map((b) => html`<p>${translateServer(ctx.locale, b)}</p>`)}</div>` : html`<p class="small muted">${t(ctx, 'dash.recipient.cleared', null, 'You are cleared to post a debt. Each listing is reviewed before publication.')}</p>`}
          <a class="text-link" href="/verify">${t(ctx, 'dash.recipient.openVerify', null, 'Open verification center')} <span aria-hidden="true">→</span></a>
        </section>

        <section class="panel">
          <div class="panel__head"><h2>${t(ctx, 'dash.recipient.yourCases', null, 'Your cases')}</h2><span>${t(ctx, 'dash.recipient.total', { count: cases.length }, `${cases.length} total`)}</span></div>
          ${cases.length ? html`<div class="mini-cases">
            ${cases.map((c) => {
              const goal = Number(c.verified_amount_cents || c.amount_cents);
              const raised = Number(c.raised_cents || 0);
              return html`<a class="mini-case" href="/recipient/cases/${c.public_code}">
                <div class="mini-case__top">
                  <span class="case-code">${c.public_code}</span>
                  ${statusPill(c.status, null, ctx)}
                </div>
                <strong>${categoryLabel(c.category, ctx)} · ${money(goal)}</strong>
                <span class="muted small">${stateLabel(c.region_state, ctx)} · ${dateShort(c.created_at, ctx)}</span>
                ${['verified', 'funded', 'paid'].includes(c.status) ? html`<div class="mini-case__funding">${progress(raised, goal, '', null, ctx)}<span>${money(raised)} / ${money(goal)}</span></div>` : null}
                ${c.status === 'rejected' && c.review_note ? html`<span class="mini-case__note">${t(ctx, 'rcase.reviewerNote', null, 'Reviewer')}: ${truncate(c.review_note, 90)}</span>` : null}
              </a>`;
            })}
          </div>` : emptyState({
            title: t(ctx, 'dash.recipient.noCases', null, 'No cases yet'),
            body: t(ctx, 'dash.recipient.noCasesBody', null, 'When your verification is complete, you can post a debt for human review.'),
            action: html`<a class="button button--ghost button--small" href="${blockers.length ? '/verify' : '/recipient/cases/new'}">${t(ctx, 'dash.recipient.getStarted', null, 'Get started')}</a>`,
          })}
        </section>

        <section class="panel">
          <div class="panel__head"><h2>${t(ctx, 'dash.recipient.funding', null, 'Funding snapshot')}</h2></div>
          <div class="metric-row">
            <div><span>${t(ctx, 'dash.recipient.requests', null, 'Verified requests')}</span><strong>${money(totalRequested)}</strong></div>
            <div><span>${t(ctx, 'dash.recipient.pledged', null, 'Pledged so far')}</span><strong>${money(totalRaised)}</strong></div>
          </div>
          <p class="small muted">${t(ctx, 'dash.recipient.note', null, 'Pledges are held in escrow and released to the creditor or a verified cash-out account after confirmation.')}</p>
        </section>

        <section class="panel panel--warm">
          <div class="panel__head"><h2>${t(ctx, 'dash.recipient.safety', null, 'Keep yourself safe')}</h2></div>
          <ul class="cross-list">
            <li>${t(ctx, 'dash.recipient.safety1', null, 'Never pay to receive help.')}</li>
            <li>${t(ctx, 'dash.recipient.safety2', null, 'Never share your sign-in code or password.')}</li>
            <li>${t(ctx, 'dash.recipient.safety3', null, 'ClearPath will never ask for gift cards, crypto, or a wire transfer.')}</li>
            <li>${t(ctx, 'dash.recipient.safety4', null, 'If someone contacts you off-platform claiming to be a donor, report it.')}</li>
          </ul>
          <a class="text-link" href="/safety">${t(ctx, 'dash.recipient.safetyLink', null, 'Safety guide')} <span aria-hidden="true">→</span></a>
        </section>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'dash.recipient.eyebrow', null, 'Recipient dashboard'), body, wide: true });
}

function caseForm(ctx, { mode, caseData = {}, docs = [], error = null, values = {} }) {
  const editing = mode === 'edit';
  const v = {
    category: values.category ?? caseData.category ?? 'medical',
    creditor_type: values.creditor_type ?? caseData.creditor_type ?? 'hospital',
    creditor_name: values.creditor_name ?? caseData.creditor_name ?? '',
    account_last4: values.account_last4 ?? caseData.account_last4 ?? '',
    amount: values.amount ?? (caseData.amount_cents ? (caseData.amount_cents / 100).toFixed(2) : ''),
    region_state: values.region_state ?? caseData.region_state ?? ctx.profile?.region_state ?? 'OR',
    household_size: values.household_size ?? caseData.household_size ?? '',
    urgency: values.urgency ?? caseData.urgency ?? 'standard',
    payout_route: values.payout_route ?? caseData.payout_route ?? 'creditor',
    private_story: values.private_story ?? caseData.private_story ?? '',
    public_story: values.public_story ?? caseData.public_story ?? '',
  };
  const body = html`
    <div class="container form-page">
      <nav class="breadcrumb" aria-label="${t(ctx, 'aria.breadcrumb', null, 'Breadcrumb')}"><a href="/recipient">${t(ctx, 'common.dashboard', null, 'Dashboard')}</a><span aria-hidden="true">/</span><span>${editing ? t(ctx, 'rcase.edit', null, 'Edit case') : t(ctx, 'cases.postDebt', null, 'Post a debt')}</span></nav>
      ${pageIntro({
        eyebrow: editing ? `${t(ctx, 'rcase.edit', null, 'Editing')} ${caseData.public_code}` : t(ctx, 'cases.postDebt', null, 'Private debt posting'),
        title: editing ? t(ctx, 'form.updateTitle', null, 'Update your case.') : t(ctx, 'form.newTitle', null, 'Tell us about the debt.'),
        lead: t(ctx, 'form.lead', null, 'You are writing two versions: a private record for reviewers, and an anonymized public story for supporters. A reviewer will check both before anything goes live.'),
        compact: true,
      })}
      ${error ? errorBox(error, ctx) : null}
      <form method="post" action="${editing ? `/recipient/cases/${caseData.public_code}/edit` : '/recipient/cases/new'}" class="case-form" data-upload-form>
        ${csrfInput(ctx)}
        <div class="form-layout">
          <div class="form-main">
            <section class="form-section">
              <div class="form-section__head"><span>1</span><div><h2>${t(ctx, 'form.section1Title', null, 'The debt')}</h2><p>${t(ctx, 'form.section1Lead', null, 'Private details used for verification. Never published.')}</p></div></div>
              <div class="form-row">
                <div class="field">
                  <label for="category">${t(ctx, 'cases.debtType', null, 'Debt type')}</label>
                  <select id="category" name="category" required>${categoryOptions(ctx, v.category)}</select>
                </div>
                <div class="field">
                  <label for="creditor_type">${t(ctx, 'form.creditorType', null, 'Creditor type')}</label>
                  <select id="creditor_type" name="creditor_type" required>${creditorOptions(ctx, v.creditor_type)}</select>
                </div>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="creditor_name">${t(ctx, 'form.creditorName', null, 'Creditor name')}</label>
                  <input id="creditor_name" name="creditor_name" required maxlength="120" value="${v.creditor_name}">
                  <p class="field-hint">${t(ctx, 'form.creditorNameHint', null, 'Private. Reviewers use this to match your statement.')}</p>
                </div>
                <div class="field">
                  <label for="account_last4">${t(ctx, 'rcase.accountEnding', null, 'Account ending in')}</label>
                  <input id="account_last4" name="account_last4" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" dir="ltr" placeholder="1234" value="${v.account_last4}">
                  <p class="field-hint">${t(ctx, 'form.accountHint', null, 'Last four digits only. Never publish the full number.')}</p>
                </div>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="amount">${t(ctx, 'form.amount', null, 'Past-due balance (USD)')}</label>
                  <input id="amount" name="amount" inputmode="decimal" dir="ltr" required placeholder="1,250.00" value="${v.amount}">
                  <p class="field-hint">${t(ctx, 'form.amountHint', null, 'The amount you are asking for. Minimum $100; maximum $25,000.')}</p>
                </div>
                <div class="field">
                  <label for="household_size">${t(ctx, 'form.householdSize', null, 'Household size')}</label>
                  <input id="household_size" name="household_size" type="number" min="1" max="12" dir="ltr" required value="${v.household_size}">
                </div>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="region_state">${t(ctx, 'cases.state', null, 'State')}</label>
                  <select id="region_state" name="region_state" required>${stateOptions(v.region_state, ctx)}</select>
                </div>
                <div class="field">
                  <label>${t(ctx, 'form.urgency', null, 'Urgency')}</label>
                  <div class="radio-row">
                    <label class="radio-pill"><input type="radio" name="urgency" value="standard" ${v.urgency === 'standard' ? raw('checked') : null}> ${t(ctx, 'form.urgencyStandard', null, 'Standard')}</label>
                    <label class="radio-pill"><input type="radio" name="urgency" value="urgent" ${v.urgency === 'urgent' ? raw('checked') : null}> ${t(ctx, 'form.urgencyUrgent', null, 'Urgent / deadline')}</label>
                  </div>
                </div>
              </div>
              <div class="field">
                <label for="payout_route">${t(ctx, 'form.payoutRoute', null, 'How should the money be paid?')}</label>
                <select id="payout_route" name="payout_route">${PAYOUT_ROUTES.map((item) => html`<option value="${item.key}" ${item.key === v.payout_route ? raw('selected') : null}>${t(ctx, `payout.route.${item.key}`, null, item.label)}</option>`)}</select>
                <p class="field-hint">${t(ctx, 'form.payoutRouteHint', null, 'Choose creditor payout to have ClearPath pay the verified creditor, or recipient cash-out to withdraw to Q Card, First Iraqi Bank, or any Iraqi bank after review.')}</p>
              </div>
            </section>

            <section class="form-section">
              <div class="form-section__head"><span>2</span><div><h2>${t(ctx, 'form.section2Title', null, 'Proof of debt')}</h2><p>${t(ctx, 'form.section2Lead', null, 'Encrypted, reviewer-only.')}</p></div></div>
              ${docs.length ? html`<div class="inline-note">${t(ctx, 'form.existingStatement', null, 'Existing statement:')} ${docs.map((d) => html`<a class="text-link" href="/documents/${d.id}">${d.original_name || t(ctx, 'form.viewDocument', null, 'View document')}</a>`)}. ${t(ctx, 'form.existingStatementNote', null, 'Upload a new file only if it has changed.')}</div>` : null}
              ${fileField({ target: 'debt_statement_data', ctx, label: t(ctx, 'form.statementLabel', null, 'Creditor statement or payoff notice'), hint: t(ctx, 'form.statementHint', null, 'Must show the creditor, balance, and account ending. Redact unrelated transactions if you wish. Max 3 MB.'), required: !editing })}
              <p class="small muted">${t(ctx, 'form.statementWarning', null, 'Do not upload a screenshot from a social media post, a text message, or a document that is not in your name. Reviewers may ask for a fresh statement.')}</p>
            </section>

            <section class="form-section">
              <div class="form-section__head"><span>3</span><div><h2>${t(ctx, 'form.section3Title', null, 'The private story')}</h2><p>${t(ctx, 'form.section3Lead', null, 'Seen only by reviewers. Include the context they need.')}</p></div></div>
              <div class="field">
                <label for="private_story">${t(ctx, 'form.privateStoryLabel', null, 'What happened, and what have you already tried?')}</label>
                <textarea id="private_story" name="private_story" rows="6" maxlength="3000" required placeholder="${t(ctx, 'form.privateStoryPlaceholder', null, 'For example: the bill is from an emergency visit in March. Insurance covered part. I have a payment plan for current expenses but cannot clear the past-due balance.')}">${v.private_story}</textarea>
                <p class="field-hint">${t(ctx, 'form.privateStoryHint', null, 'You may include sensitive context here. It is encrypted and only visible to reviewers.')}</p>
              </div>
            </section>

            <section class="form-section">
              <div class="form-section__head"><span>4</span><div><h2>${t(ctx, 'form.section4Title', null, 'The public story')}</h2><p>${t(ctx, 'form.section4Lead', null, 'This is what supporters will read after approval.')}</p></div></div>
              <div class="field">
                <label for="public_story">${t(ctx, 'form.publicStoryLabel', null, 'Anonymized summary')}</label>
                <textarea id="public_story" name="public_story" rows="7" maxlength="1200" required minlength="80" placeholder="${t(ctx, 'form.publicStoryPlaceholder', null, 'Describe the debt and household situation without names, addresses, employers, account numbers, or contact details.')}">${v.public_story}</textarea>
                <div class="textarea-meta"><span class="field-hint">${t(ctx, 'form.publicStoryHint', null, '80–1,200 characters. No names, addresses, phone numbers, emails, or account numbers.')}</span><span data-count-for="public_story"></span></div>
              </div>
              <div class="privacy-callout privacy-callout--warm">
                <span class="privacy-callout__icon" aria-hidden="true">!</span>
                <div><strong>${t(ctx, 'form.reviewersCanEdit', null, 'Reviewers can edit this summary.')}</strong><p>${t(ctx, 'form.reviewersCanEditBody', null, 'If it contains identifying details, publication will be paused. Write about the situation, not the person.')}</p></div>
              </div>
            </section>

            <section class="form-section">
              <div class="form-section__head"><span>5</span><div><h2>${t(ctx, 'form.section5Title', null, 'Attestations')}</h2><p>${t(ctx, 'form.section5Lead', null, 'Required before review.')}</p></div></div>
              <div class="consent-stack">
                ${checkbox('attest_own', 'yes', t(ctx, 'form.attestOwn', null, 'This is my own consumer debt, and I am not posting on behalf of someone else.'), { required: true })}
                ${checkbox('attest_truth', 'yes', t(ctx, 'form.attestTruth', null, 'The information and documents are accurate, and I have not been paid or coached to submit them.'), { required: true })}
                ${checkbox('attest_public', 'yes', t(ctx, 'form.attestPublic', null, 'The public story does not contain names, addresses, contact details, or account numbers.'), { required: true })}
                ${checkbox('attest_no_fee', 'yes', t(ctx, 'form.attestNoFee', null, 'I understand ClearPath will never ask me to pay a fee to receive help.'), { required: true })}
              </div>
              <button class="button button--primary button--large" type="submit">${editing ? t(ctx, 'form.saveResubmit', null, 'Save and resubmit for review') : t(ctx, 'form.submitCase', null, 'Submit case for review')}</button>
              <p class="small muted">${t(ctx, 'form.submitNote', null, 'Nothing becomes public until a reviewer approves the listing. You can withdraw a case before it is funded.')}</p>
            </section>
          </div>
          <aside class="form-side">
            <section class="side-card">
              <h2>${t(ctx, 'form.privacyChecklist', null, 'Privacy checklist')}</h2>
              <ul class="cross-list">
                <li>${t(ctx, 'form.checklist1', null, 'No legal name')}</li>
                <li>${t(ctx, 'form.checklist2', null, 'No street address or employer')}</li>
                <li>${t(ctx, 'form.checklist3', null, 'No phone, email, or social handle')}</li>
                <li>${t(ctx, 'form.checklist4', null, 'No creditor account number')}</li>
                <li>${t(ctx, 'form.checklist5', null, 'No photos or document images')}</li>
              </ul>
            </section>
            <section class="side-card side-card--warm">
              <h2>${t(ctx, 'form.afterSubmit', null, 'What happens after submit')}</h2>
              <ol class="step-list step-list--small">
                <li><span>1</span><div><strong>${t(ctx, 'form.after1Title', null, 'Reviewer checks the statement')}</strong><p>${t(ctx, 'form.after1Body', null, 'Amount, creditor, ownership, and duplicate risk.')}</p></div></li>
                <li><span>2</span><div><strong>${t(ctx, 'form.after2Title', null, 'Public story is checked')}</strong><p>${t(ctx, 'form.after2Body', null, 'Identifying details are removed or the case is sent back.')}</p></div></li>
                <li><span>3</span><div><strong>${t(ctx, 'form.after3Title', null, 'Listing goes live')}</strong><p>${t(ctx, 'form.after3Body', null, 'Supporters can pledge. Funds are held.')}</p></div></li>
              </ol>
            </section>
          </aside>
        </div>
      </form>
    </div>
  `;
  return layout(ctx, { title: editing ? t(ctx, 'rcase.edit', null, 'Edit case') : t(ctx, 'cases.postDebt', null, 'Post a debt'), body, wide: true });
}

function recipientCase(ctx, { c, raised, docs, error = null }) {
  const goal = Number(c.verified_amount_cents || c.amount_cents);
  const canEdit = ['submitted', 'rejected'].includes(c.status);
  const body = html`
    <div class="container">
      <nav class="breadcrumb" aria-label="${t(ctx, 'aria.breadcrumb', null, 'Breadcrumb')}"><a href="/recipient">${t(ctx, 'common.dashboard', null, 'Dashboard')}</a><span aria-hidden="true">/</span><span>${c.public_code}</span></nav>
      <div class="recipient-case-head">
        <div>
          <div class="case-header__meta"><span class="case-code">${c.public_code}</span>${statusPill(c.status, null, ctx)}${urgencyBadge(c.urgency, ctx)}</div>
          <h1>${categoryLabel(c.category, ctx)} · ${money(goal)}</h1>
          <p class="muted">${stateLabel(c.region_state, ctx)} · ${t(ctx, 'card.household', { count: c.household_size }, `Household of ${c.household_size}`)} · ${t(ctx, 'case.posted', { date: dateShort(c.submitted_at || c.created_at, ctx) }, `Submitted ${dateShort(c.submitted_at || c.created_at, ctx)}`)}</p>
        </div>
        <div class="recipient-case-head__actions">
          ${canEdit ? html`<a class="button button--ghost button--small" href="/recipient/cases/${c.public_code}/edit">${t(ctx, 'rcase.editResubmit', null, 'Edit & resubmit')}</a>` : null}
          ${['verified', 'funded', 'paid'].includes(c.status) ? html`<a class="button button--ghost button--small" href="/cases/${c.public_code}">${t(ctx, 'rcase.viewPublic', null, 'View public page')}</a>` : null}
        </div>
      </div>
      ${error ? errorBox(error, ctx) : null}

      ${c.status === 'rejected' && c.review_note ? html`<div class="notice notice--error"><span><strong>${t(ctx, 'rcase.reviewerNote', null, 'Reviewer note')}:</strong> ${c.review_note}</span></div>` : null}
      ${c.status === 'submitted' ? html`<div class="notice notice--info"><span>${t(ctx, 'rcase.inReviewNote', null, 'In review. A reviewer is checking your statement and public story. Nothing is public yet.')}</span></div>` : null}
      ${c.status === 'paid' ? html`<div class="notice notice--success"><span>${t(ctx, 'rcase.paidNote', null, 'Paid. The verified balance was released. A receipt is available to supporters.')}</span></div>` : null}

      <div class="case-layout">
        <div class="case-main">
          <section class="prose-card">
            <div class="section-heading section-heading--row"><h2>${t(ctx, 'rcase.privateRecord', null, 'Private record')}</h2>${badge(t(ctx, 'rcase.reviewerOnly', null, 'Reviewer-only'), 'neutral', '⌾')}</div>
            <dl class="data-list">
              <div><dt>${t(ctx, 'rcase.creditor', null, 'Creditor')}</dt><dd>${demoCase(ctx, c.public_code, 'creditor', c.creditor_name)}</dd></div>
              <div><dt>${t(ctx, 'rcase.accountEnding', null, 'Account ending')}</dt><dd>•••• ${c.account_last4 || '—'}</dd></div>
              <div><dt>${t(ctx, 'rcase.requested', null, 'Requested')}</dt><dd>${money(c.amount_cents)}</dd></div>
              <div><dt>${t(ctx, 'rcase.verified', null, 'Verified')}</dt><dd>${c.verified_amount_cents ? money(c.verified_amount_cents) : t(ctx, 'rcase.pendingReview', null, 'Pending review')}</dd></div>
              <div><dt>${t(ctx, 'rcase.identity', null, 'Identity')}</dt><dd>${badge(t(ctx, 'card.verified', null, 'Verified'), 'verified')}</dd></div>
            </dl>
            <h3>${t(ctx, 'rcase.privateStory', null, 'Your private story')}</h3>
            ${paragraphs(demoCase(ctx, c.public_code, 'private_story', c.private_story))}
          </section>

          <section class="prose-card">
            <h2>${t(ctx, 'rcase.publicPreview', null, 'Public preview')}</h2>
            ${c.public_story ? html`<div class="public-preview">${paragraphs(demoCase(ctx, c.public_code, 'public_story', c.public_story))}</div>` : html`<p class="muted">${t(ctx, 'rcase.publicPending', null, 'The public story will appear here after review.')}</p>`}
            <p class="prose-note">${t(ctx, 'rcase.publicNote', null, 'This is the exact text supporters will see, plus your debt type, state, household size, and verified balance. No name or documents are included.')}</p>
          </section>

          <section class="prose-card">
            <h2>${t(ctx, 'rcase.documents', null, 'Documents')}</h2>
            ${docs.length ? html`<ul class="doc-list">
              ${docs.map((d) => html`<li><span>${d.kind === 'debt_statement' ? t(ctx, 'doc.debt_statement', null, 'Creditor statement') : d.kind === 'gov_id' ? t(ctx, 'doc.gov_id', null, 'Government ID') : t(ctx, 'doc.selfie', null, 'Selfie')}</span><span class="doc-list__meta">${badge(t(ctx, `doc.status.${d.status}`, null, d.status), d.status === 'approved' ? 'verified' : d.status === 'rejected' ? 'danger' : 'pending')} <a class="text-link" href="/documents/${d.id}">${t(ctx, 'common.view', null, 'View')}</a></span></li>`)}
            </ul>` : html`<p class="muted">${t(ctx, 'rcase.noDocs', null, 'No documents attached.')}</p>`}
            <p class="small muted">${t(ctx, 'rcase.docsEncrypted', null, 'Documents are encrypted at rest. Access by reviewers is logged.')}</p>
          </section>
        </div>
        <div class="case-side">
          ${['verified', 'funded', 'paid'].includes(c.status)
            ? fundingPanel(ctx, c, raised, { action: html`<a class="button button--ghost button--block" href="/cases/${c.public_code}">${t(ctx, 'rcase.openPublic', null, 'Open public page')}</a>` })
            : html`<aside class="funding-panel">
            <p class="funding-panel__eyebrow">${t(ctx, 'rcase.reviewStatus', null, 'Review status')}</p>
            <p class="funding-panel__amount">${caseStatusLabel(c.status, ctx)}</p>
            <p class="muted">${c.status === 'rejected' ? t(ctx, 'rcase.rejectedBody', null, 'Make the requested changes and resubmit. Your case is not public.') : t(ctx, 'rcase.pendingBody', null, 'A reviewer will verify the statement and anonymize the public story. Nothing is visible to supporters yet.')}</p>
            ${canEdit ? html`<a class="button button--primary button--block" href="/recipient/cases/${c.public_code}/edit">${t(ctx, 'rcase.edit', null, 'Edit case')}</a>` : null}
          </aside>`}
          <section class="side-card">
            <h2>${t(ctx, 'rcase.support', null, 'Support')}</h2>
            <p class="small">${t(ctx, 'rcase.supportBody', null, 'Questions about review? Use the contact address in your welcome email. Never share documents over social media or with someone who contacts you directly.')}</p>
            <a class="text-link" href="/safety">${t(ctx, 'dash.recipient.safetyLink', null, 'Safety guide')}</a>
          </section>
        </div>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'rcase.pageTitle', { code: c.public_code }, c.public_code), body, wide: true });
}

/* ------------------------------------------------------------------ */
/* Donor                                                               */
/* ------------------------------------------------------------------ */

function donorDashboard(ctx, { payments, summary }) {
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'dash.donor.eyebrow', null, 'Supporter dashboard'),
        title: t(ctx, 'dash.donor.title', { handle: demoHandle(ctx, ctx.user.handle) }, `Thank you, ${ctx.user.handle}.`),
        lead: t(ctx, 'dash.donor.lead', null, 'Your pledges are held in escrow until a case is verified and complete. Receipts never include a recipient’s identity.'),
        actions: html`<a class="button button--primary button--small" href="/cases">${t(ctx, 'dash.donor.find', null, 'Find a verified case')}</a>`,
      })}
      <div class="dashboard-grid">
        <section class="panel panel--impact">
          <div class="panel__head"><h2>${t(ctx, 'dash.donor.impact', null, 'Your impact')}</h2></div>
          <div class="metric-row metric-row--three">
            <div><span>${t(ctx, 'dash.donor.total', null, 'Total pledged')}</span><strong>${money(summary.total)}</strong></div>
            <div><span>${t(ctx, 'dash.donor.held', null, 'Held in escrow')}</span><strong>${money(summary.held)}</strong></div>
            <div><span>${t(ctx, 'dash.donor.released', null, 'Released')}</span><strong>${money(summary.released)}</strong></div>
          </div>
          <p class="small muted">${t(ctx, 'dash.donor.note', null, 'Only released funds have reached a recipient. Held funds can still be refunded if a case is withdrawn or fails review.')}</p>
        </section>

        <section class="panel">
          <div class="panel__head"><h2>${t(ctx, 'dash.donor.history', null, 'Payment history')}</h2><span>${t(ctx, 'dash.donor.pledges', { count: payments.length }, `${payments.length} pledges`)}</span></div>
          ${payments.length ? html`<div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>${t(ctx, 'dash.donor.case', null, 'Case')}</th><th>${t(ctx, 'dash.donor.amount', null, 'Amount')}</th><th>${t(ctx, 'dash.donor.status', null, 'Status')}</th><th>${t(ctx, 'dash.donor.date', null, 'Date')}</th><th><span class="sr-only">${t(ctx, 'dash.donor.receipt', null, 'Receipt')}</span></th></tr></thead>
              <tbody>
                ${payments.map((p) => html`<tr>
                  <td><a class="text-link" href="/cases/${p.case_code}">${p.case_code}</a><span class="table-sub">${categoryLabel(p.category, ctx)}</span></td>
                  <td>${money(p.amount_cents)}</td>
                  <td>${statusPill(p.status, paymentStatusLabel(p.status, ctx), ctx)}</td>
                  <td>${dateShort(p.created_at, ctx)}</td>
                  <td><a class="text-link" href="/payments/${p.public_code}">${t(ctx, 'dash.donor.receipt', null, 'Receipt')}</a></td>
                </tr>`)}
              </tbody>
            </table>
          </div>` : emptyState({
            title: t(ctx, 'dash.donor.noPledges', null, 'No pledges yet'),
            body: t(ctx, 'dash.donor.noPledgesBody', null, 'Browse verified cases to see where help is needed.'),
            action: html`<a class="button button--ghost button--small" href="/cases">${t(ctx, 'dash.donor.browse', null, 'Browse cases')}</a>`,
          })}
        </section>

        <section class="panel panel--warm">
          <div class="panel__head"><h2>${t(ctx, 'dash.donor.give', null, 'Give safely')}</h2></div>
          <ul class="cross-list">
            <li>${t(ctx, 'dash.donor.give1', null, 'ClearPath will never ask you to send money off-platform.')}</li>
            <li>${t(ctx, 'dash.donor.give2', null, 'We never share a recipient’s name, address, or contact details.')}</li>
            <li>${t(ctx, 'dash.donor.give3', null, 'Do not ask a recipient to meet, call, or connect on social media.')}</li>
            <li>${t(ctx, 'dash.donor.give4', null, 'A pledge is not a charitable tax deduction unless a future receipt says so.')}</li>
          </ul>
          <a class="text-link" href="/safety">${t(ctx, 'dash.donor.safetyLink', null, 'Read the safety guide')}</a>
        </section>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'dash.donor.eyebrow', null, 'Supporter dashboard'), body, wide: true });
}

function pledgePage(ctx, { c, raised, error = null, amount = '' }) {
  const goal = Number(c.verified_amount_cents || c.amount_cents);
  const remaining = Math.max(0, goal - raised);
  const minimum = Math.min(1000, remaining);
  const suggested = amount || Math.min(5000, remaining);
  const amountHint = minimum < 1000
    ? t(ctx, 'pledge.onlyRemains', { amount: money(remaining) }, `Only ${money(remaining)} remains on this case.`)
    : `${t(ctx, 'pledge.min', null, 'Minimum $10.')} ${t(ctx, 'pledge.maxRemaining', { amount: money(remaining) }, `Maximum remaining balance ${money(remaining)}.`)} ${t(ctx, 'pledge.fullGoes', null, 'Full pledge goes to the debt; an optional processing fee is added separately.')}`;
  const body = html`
    <div class="container pledge-page">
      <nav class="breadcrumb" aria-label="${t(ctx, 'aria.breadcrumb', null, 'Breadcrumb')}"><a href="/cases">${t(ctx, 'case.breadcrumb', null, 'Cases')}</a><span aria-hidden="true">/</span><a href="/cases/${c.public_code}">${c.public_code}</a><span aria-hidden="true">/</span><span>${t(ctx, 'pledge.breadcrumb', null, 'Pledge')}</span></nav>
      ${pageIntro({
        eyebrow: t(ctx, 'pledge.eyebrow', null, 'Secure pledge'),
        title: t(ctx, 'pledge.title', null, 'Pledge with privacy.'),
        lead: t(ctx, 'pledge.lead', null, 'Your card is tokenized by the payment processor. ClearPath receives only a reference, card brand, and last four digits.'),
        compact: true,
      })}
      ${error ? errorBox(error, ctx) : null}
      <div class="pledge-layout">
        <div class="pledge-form-card">
          <form method="post" action="/cases/${c.public_code}/pledge" class="stack-form" data-payment-form data-remaining="${remaining}">
            ${csrfInput(ctx)}
            <input type="hidden" name="idempotency_key" value="${crypto.randomUUID()}">
            <input type="hidden" name="card_brand" data-payment-brand>
            <input type="hidden" name="card_last4" data-payment-last4>
            <input type="hidden" name="processor_ref" data-payment-token>
            <div class="field amount-field">
              <label for="amount">${t(ctx, 'pledge.amount', null, 'Pledge amount (USD)')}</label>
              <div class="amount-input"><span>$</span><input id="amount" name="amount" inputmode="decimal" dir="ltr" required value="${suggested}" data-payment-amount></div>
              <p class="field-hint">${amountHint}</p>
            </div>
            <label class="check">
              <input type="checkbox" name="cover_fees" value="yes" checked data-payment-fees>
              <span>${t(ctx, 'pledge.coverFees', null, 'Cover the processing fee (2.9% + 30¢) so the full pledge reaches the creditor.')}</span>
            </label>

            <fieldset class="card-fieldset">
              <legend>${t(ctx, 'pledge.demoLegend', null, 'Demo payment method')}</legend>
              <p class="field-hint">${t(ctx, 'pledge.demoHint', null, 'Sandbox only. The card number, expiry, and CVC stay in your browser and are never submitted. Use 4242 4242 4242 4242.')}</p>
              <div class="field">
                <label for="demo-card">${t(ctx, 'pledge.cardNumber', null, 'Card number')}</label>
                <input id="demo-card" inputmode="numeric" autocomplete="off" dir="ltr" placeholder="4242 4242 4242 4242" data-demo-card>
              </div>
              <div class="form-row">
                <div class="field"><label for="demo-exp">${t(ctx, 'pledge.expiry', null, 'Expiry')}</label><input id="demo-exp" autocomplete="off" dir="ltr" placeholder="12/29" data-demo-exp></div>
                <div class="field"><label for="demo-cvc">${t(ctx, 'pledge.cvc', null, 'CVC')}</label><input id="demo-cvc" inputmode="numeric" autocomplete="off" dir="ltr" placeholder="123" maxlength="4" data-demo-cvc></div>
              </div>
              <p class="card-status" data-card-status aria-live="polite"></p>
            </fieldset>

            <div class="fee-summary" data-fee-summary>
              <div><span>${t(ctx, 'pledge.toCase', null, 'Pledge to the case')}</span><strong data-fee-amount>${money(suggested * 100)}</strong></div>
              <div><span>${t(ctx, 'pledge.processingFee', null, 'Processing fee')}</span><strong data-fee-fee>—</strong></div>
              <div class="fee-summary__total"><span>${t(ctx, 'pledge.totalCharged', null, 'Total charged')}</span><strong data-fee-total>—</strong></div>
            </div>

            <div class="consent-stack">
              ${checkbox('ack', 'yes', t(ctx, 'pledge.ack', null, 'I understand this pledge is held in escrow and released to the verified creditor after review. I will not ask for a recipient’s identity.'), { required: true })}
              ${checkbox('no_contact', 'yes', t(ctx, 'pledge.noContact', null, 'I will not attempt to contact the recipient or move this transaction off-platform.'), { required: true })}
            </div>
            <button class="button button--primary button--large button--block" type="submit" data-pay-button>${t(ctx, 'pledge.submit', null, 'Hold my pledge securely')}</button>
            <p class="small muted center">${t(ctx, 'pledge.sandboxNote', null, 'In this sandbox, no charge is made. In production, this would create a payment intent with manual capture through a PCI-compliant processor.')}</p>
          </form>
        </div>
        <aside class="pledge-summary">
          <div class="pledge-case">
            <span class="case-code">${c.public_code}</span>
            <h2>${t(ctx, 'pledge.caseLine', { category: categoryLabel(c.category, ctx), state: stateLabel(c.region_state, ctx) }, `${categoryLabel(c.category, ctx)} debt · ${stateLabel(c.region_state, ctx)}`)}</h2>
            <p class="muted small">${truncate(demoCase(ctx, c.public_code, 'public_story', c.public_story), 180)}</p>
            <div class="pledge-case__funding">${progress(raised, goal, '', null, ctx)}<div><span>${money(raised)} ${t(ctx, 'card.pledged', null, 'pledged')}</span><span>${Math.min(100, Math.round((raised / goal) * 100))}%</span></div></div>
          </div>
          <ul class="mini-list">
            <li><span aria-hidden="true">✓</span> ${t(ctx, 'pledge.mini1', null, 'Identity and debt verified')}</li>
            <li><span aria-hidden="true">✓</span> ${t(ctx, 'pledge.mini2', null, 'Funds held until completion')}</li>
            <li><span aria-hidden="true">✓</span> ${t(ctx, 'pledge.mini3', null, 'Paid to the verified creditor')}</li>
            <li><span aria-hidden="true">✓</span> ${t(ctx, 'pledge.mini4', null, 'No recipient identity exposed')}</li>
          </ul>
          <p class="small muted">${t(ctx, 'pledge.questions', null, 'Questions? Read the safety guide before pledging.')}</p>
        </aside>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'pledge.pageTitle', { code: c.public_code }, `Pledge to ${c.public_code}`), body });
}

function receiptPage(ctx, { payment, c }) {
  const total = Number(payment.amount_cents) + Number(payment.fee_cents);
  const statusText = payment.status === 'released'
    ? t(ctx, 'receipt.released', null, 'This pledge has been released to the verified creditor.')
    : payment.status === 'refunded'
      ? t(ctx, 'receipt.refunded', null, 'This pledge was refunded.')
      : t(ctx, 'receipt.held', null, 'This pledge is held in escrow until the case is complete.');
  const brand = payment.card_brand ? payment.card_brand.charAt(0).toUpperCase() + payment.card_brand.slice(1) : t(ctx, 'receipt.card', null, 'Card');
  const body = html`
    <div class="container receipt-page">
      <div class="receipt-card">
        <div class="receipt-head">
          <span class="receipt-check" aria-hidden="true">✓</span>
          <p class="eyebrow">${t(ctx, 'receipt.eyebrow', null, 'Pledge received')}</p>
          <h1>${t(ctx, 'receipt.title', { amount: money(payment.amount_cents), code: c.public_code }, `${money(payment.amount_cents)} held for ${c.public_code}`)}</h1>
          <p class="lead">${statusText}</p>
        </div>
        <dl class="receipt-list">
          <div><dt>${t(ctx, 'receipt.label', null, 'Receipt')}</dt><dd><code>${payment.receipt_code}</code></dd></div>
          <div><dt>${t(ctx, 'receipt.case', null, 'Case')}</dt><dd><a class="text-link" href="/cases/${c.public_code}">${c.public_code}</a> · ${categoryLabel(c.category, ctx)} · ${stateLabel(c.region_state, ctx)}</dd></div>
          <div><dt>${t(ctx, 'receipt.pledge', null, 'Pledge')}</dt><dd>${money(payment.amount_cents)}</dd></div>
          <div><dt>${t(ctx, 'receipt.fee', null, 'Processing fee')}</dt><dd>${money(payment.fee_cents)}</dd></div>
          <div><dt>${t(ctx, 'receipt.total', null, 'Total')}</dt><dd><strong>${money(total)}</strong></dd></div>
          <div><dt>${t(ctx, 'receipt.method', null, 'Payment method')}</dt><dd>${brand} ${t(ctx, 'receipt.ending', { last4: payment.card_last4 || '••••' }, `ending ${payment.card_last4 || '••••'}`)}</dd></div>
          <div><dt>${t(ctx, 'receipt.status', null, 'Status')}</dt><dd>${statusPill(payment.status, paymentStatusLabel(payment.status, ctx), ctx)}</dd></div>
          <div><dt>${t(ctx, 'receipt.date', null, 'Date')}</dt><dd>${dateTime(payment.created_at, ctx)}</dd></div>
          ${payment.released_at ? html`<div><dt>${t(ctx, 'receipt.releasedAt', null, 'Released')}</dt><dd>${dateTime(payment.released_at, ctx)}</dd></div>` : null}
        </dl>
        <div class="receipt-note">
          <strong>${t(ctx, 'receipt.privacyTitle', null, 'Privacy note')}</strong>
          <p>${t(ctx, 'receipt.privacyBody', null, 'This receipt does not identify the recipient. ClearPath does not publish names, addresses, or documents. Keep this receipt for your records.')}</p>
        </div>
        <div class="receipt-actions">
          <a class="button button--primary" href="/donor">${t(ctx, 'receipt.back', null, 'Back to dashboard')}</a>
          <button class="button button--ghost" type="button" data-print>${t(ctx, 'receipt.print', null, 'Print receipt')}</button>
        </div>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'receipt.pageTitle', null, 'Pledge receipt'), body });
}

/* ------------------------------------------------------------------ */
/* Review / admin                                                      */
/* ------------------------------------------------------------------ */

function queueRow({ href, title, meta, status, tone = 'pending' }) {
  return html`<a class="queue-row" href="${href}">
    <div><strong>${title}</strong><span class="muted small">${meta}</span></div>
    ${badge(status, tone)}
  </a>`;
}

function reviewIndex(ctx, { counts, pendingCases, pendingIdentities, fundedCases, reports, recentAudit }) {
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'review.index.eyebrow', null, 'Trust & safety console'),
        title: t(ctx, 'nav.review', null, 'Review queue'),
        lead: t(ctx, 'review.index.lead', null, 'Sensitive records are visible only here. Every document view and decision is written to the audit log.'),
        actions: html`<a class="button button--ghost button--small" href="/cases">${t(ctx, 'nav.browse', null, 'Public site')}</a>`,
      })}
      <div class="metric-cards">
        <div class="metric-card"><span>${t(ctx, 'review.index.casesAwaiting', null, 'Cases awaiting review')}</span><strong>${counts.cases}</strong><a class="text-link" href="#cases">${t(ctx, 'review.index.openQueue', null, 'Open queue')}</a></div>
        <div class="metric-card"><span>${t(ctx, 'review.index.identityReviews', null, 'Identity reviews')}</span><strong>${counts.identities}</strong><a class="text-link" href="#identities">${t(ctx, 'review.index.openQueue', null, 'Open queue')}</a></div>
        <div class="metric-card"><span>${t(ctx, 'review.index.readyPayout', null, 'Ready for payout')}</span><strong>${counts.payouts}</strong><a class="text-link" href="#payouts">${t(ctx, 'review.index.review', null, 'Review')}</a></div>
        <div class="metric-card"><span>${t(ctx, 'review.index.openReports', null, 'Open reports')}</span><strong>${counts.reports}</strong><a class="text-link" href="#reports">${t(ctx, 'review.index.review', null, 'Review')}</a></div>
      </div>

      <div class="review-grid">
        <section class="panel" id="cases">
          <div class="panel__head"><h2>${t(ctx, 'review.index.caseReviews', null, 'Case reviews')}</h2><span>${t(ctx, 'common.shown', { count: pendingCases.length }, `${pendingCases.length} shown`)}</span></div>
          ${pendingCases.length ? html`<div class="queue-list">
            ${pendingCases.map((c) => queueRow({
              href: `/review/cases/${c.public_code}`,
              title: `${c.public_code} · ${categoryLabel(c.category, ctx)} · ${money(c.amount_cents)}`,
              meta: `${stateLabel(c.region_state, ctx)} · ${t(ctx, 'review.index.submitted', { date: dateShort(c.submitted_at || c.created_at, ctx) }, `submitted ${dateShort(c.submitted_at || c.created_at, ctx)}`)} · ${demoHandle(ctx, c.handle)}`,
              status: t(ctx, 'review.index.reviewStatus', null, 'Review'),
            }))}
          </div>` : html`<p class="muted">${t(ctx, 'review.index.noCases', null, 'No cases waiting.')}</p>`}
        </section>

        <section class="panel" id="identities">
          <div class="panel__head"><h2>${t(ctx, 'review.index.identityReviews', null, 'Identity reviews')}</h2><span>${t(ctx, 'common.shown', { count: pendingIdentities.length }, `${pendingIdentities.length} shown`)}</span></div>
          ${pendingIdentities.length ? html`<div class="queue-list">
            ${pendingIdentities.map((u) => queueRow({
              href: `/review/identity/${u.user_id}`,
              title: demoHandle(ctx, u.handle),
              meta: `${stateLabel(u.region_state, ctx)} · ${t(ctx, 'review.index.submitted', { date: dateShort(u.identity_reviewed_at || u.created_at, ctx) }, `submitted ${dateShort(u.identity_reviewed_at || u.created_at, ctx)}`)}`,
              status: t(ctx, 'review.index.reviewStatus', null, 'Review'),
            }))}
          </div>` : html`<p class="muted">${t(ctx, 'review.index.noIdentities', null, 'No identity reviews waiting.')}</p>`}
        </section>

        <section class="panel" id="payouts">
          <div class="panel__head"><h2>${t(ctx, 'review.index.readyPayout', null, 'Ready for payout')}</h2><span>${t(ctx, 'common.shown', { count: fundedCases.length }, `${fundedCases.length} shown`)}</span></div>
          ${fundedCases.length ? html`<div class="queue-list">
            ${fundedCases.map((c) => queueRow({
              href: `/review/cases/${c.public_code}`,
              title: `${c.public_code} · ${money(c.verified_amount_cents || c.amount_cents)}`,
              meta: `${demoHandle(ctx, c.handle)} · ${t(ctx, 'review.index.fullyPledged', { date: dateShort(c.updated_at, ctx) }, `fully pledged ${dateShort(c.updated_at, ctx)}`)}`,
              status: t(ctx, 'review.index.payoutStatus', null, 'Payout'),
              tone: 'pending',
            }))}
          </div>` : html`<p class="muted">${t(ctx, 'review.index.noFunded', null, 'No funded cases awaiting payout.')}</p>`}
        </section>

        <section class="panel" id="reports">
          <div class="panel__head"><h2>${t(ctx, 'review.index.reportsTitle', null, 'Open reports')}</h2><span>${t(ctx, 'common.shown', { count: reports.length }, `${reports.length} shown`)}</span></div>
          ${reports.length ? html`<div class="queue-list">
            ${reports.map((r) => html`<div class="queue-row queue-row--static">
              <div><strong>${r.case_code} · ${t(ctx, `report.${r.reason}`, null, r.reason)}</strong><span class="muted small">${truncate(r.details || t(ctx, 'review.index.noDetails', null, 'No details provided'), 100)} · ${dateShort(r.created_at, ctx)}</span></div>
              <form method="post" action="/review/reports/${r.id}/resolve">${csrfInput(ctx)}<button class="button button--ghost button--small" type="submit">${t(ctx, 'review.index.resolve', null, 'Resolve')}</button></form>
            </div>`)}
          </div>` : html`<p class="muted">${t(ctx, 'review.index.noReports', null, 'No open reports.')}</p>`}
        </section>
      </div>

      <section class="panel">
        <div class="panel__head"><h2>${t(ctx, 'review.index.auditTitle', null, 'Recent audit activity')}</h2><span>${t(ctx, 'review.index.noPii', null, 'No PII in logs')}</span></div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>${t(ctx, 'review.index.thAction', null, 'Action')}</th><th>${t(ctx, 'review.index.thEntity', null, 'Entity')}</th><th>${t(ctx, 'review.index.thActor', null, 'Actor')}</th><th>${t(ctx, 'review.index.thWhen', null, 'When')}</th></tr></thead>
            <tbody>
              ${recentAudit.map((a) => html`<tr><td><code>${auditActionLabel(a.action, ctx)}</code></td><td>${auditEntityLabel(a.entity_type, ctx)} ${a.entity_id ? `· ${String(a.entity_id).slice(0, 8)}…` : ''}</td><td>${a.actor_handle ? demoHandle(ctx, a.actor_handle) : t(ctx, 'review.index.system', null, 'system')}</td><td>${dateTime(a.created_at, ctx)}</td></tr>`)}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'nav.review', null, 'Review queue'), body, wide: true });
}

function reviewCase(ctx, { c, docs, raised, owner, duplicate, error = null, reports = [] }) {
  const goal = Number(c.verified_amount_cents || c.amount_cents);
  const body = html`
    <div class="container">
      <nav class="breadcrumb" aria-label="${t(ctx, 'aria.breadcrumb', null, 'Breadcrumb')}"><a href="/review">${t(ctx, 'nav.review', null, 'Review queue')}</a><span aria-hidden="true">/</span><span>${c.public_code}</span></nav>
      <div class="recipient-case-head">
        <div>
          <div class="case-header__meta"><span class="case-code">${c.public_code}</span>${statusPill(c.status, null, ctx)}${urgencyBadge(c.urgency, ctx)}</div>
          <h1>${categoryLabel(c.category, ctx)} · ${money(c.amount_cents)}</h1>
          <p class="muted">${stateLabel(c.region_state, ctx)} · ${t(ctx, 'card.household', { count: c.household_size }, `Household of ${c.household_size}`)} · ${t(ctx, 'case.posted', { date: dateShort(c.submitted_at || c.created_at, ctx) }, `Submitted ${dateShort(c.submitted_at || c.created_at, ctx)}`)}</p>
        </div>
        <div class="recipient-case-head__actions">
          ${['verified', 'funded', 'paid'].includes(c.status) ? html`<a class="button button--ghost button--small" href="/cases/${c.public_code}">${t(ctx, 'rcase.viewPublic', null, 'Public page')}</a>` : null}
        </div>
      </div>
      ${error ? errorBox(error, ctx) : null}
      ${duplicate ? html`<div class="notice notice--error"><span><strong>${t(ctx, 'review.case.duplicateTitle', null, 'Possible duplicate:')}</strong> ${t(ctx, 'review.case.duplicateBody', { code: duplicate.public_code }, `another active case shares the same creditor fingerprint (${duplicate.public_code}). Check before approving.`)}</span></div>` : null}
      ${reports.length ? html`<div class="notice notice--error"><span><strong>${t(ctx, 'review.case.reportsTitle', { count: reports.length }, `${reports.length} open report(s)`)}</strong> ${t(ctx, 'review.case.reportsBody', null, 'on this case. Review before approving or releasing funds.')}</span></div>` : null}

      <div class="review-case-layout">
        <div class="review-private">
          <section class="prose-card">
            <div class="section-heading section-heading--row"><h2>${t(ctx, 'review.case.privateRecord', null, 'Private verification record')}</h2>${badge(t(ctx, 'review.case.sensitive', null, 'Sensitive'), 'danger', '⌾')}</div>
            <dl class="data-list">
              <div><dt>${t(ctx, 'review.case.recipient', null, 'Recipient')}</dt><dd>${demoHandle(ctx, owner.handle)}</dd></div>
              <div><dt>${t(ctx, 'review.case.legalName', null, 'Legal name')}</dt><dd>${owner.legal_name || '—'}</dd></div>
              <div><dt>${t(ctx, 'review.case.dob', null, 'Date of birth')}</dt><dd>${owner.dob || '—'}</dd></div>
              <div><dt>${t(ctx, 'review.case.email', null, 'Email')}</dt><dd>${owner.email}</dd></div>
              <div><dt>${t(ctx, 'review.case.state', null, 'State')}</dt><dd>${stateLabel(c.region_state, ctx)}</dd></div>
              <div><dt>${t(ctx, 'review.case.identity', null, 'Identity')}</dt><dd>${badge(identityLabel(owner.identity_status, ctx), owner.identity_status === 'verified' ? 'verified' : 'pending')}</dd></div>
              <div><dt>${t(ctx, 'review.case.creditor', null, 'Creditor')}</dt><dd>${demoCase(ctx, c.public_code, 'creditor', c.creditor_name)}</dd></div>
              <div><dt>${t(ctx, 'rcase.accountEnding', null, 'Account ending')}</dt><dd>•••• ${c.account_last4 || '—'}</dd></div>
              <div><dt>${t(ctx, 'review.case.requested', null, 'Requested')}</dt><dd>${money(c.amount_cents)}</dd></div>
              <div><dt>${t(ctx, 'review.case.raised', null, 'Raised')}</dt><dd>${money(raised)}</dd></div>
              <div><dt>${t(ctx, 'review.case.payoutRoute', null, 'Payout route')}</dt><dd>${c.payout_route === 'recipient' ? t(ctx, 'review.case.routeRecipient', null, 'Recipient cash-out') : t(ctx, 'review.case.routeCreditor', null, 'Creditor direct')}</dd></div>
              <div><dt>${t(ctx, 'review.case.fingerprint', null, 'Duplicate fingerprint')}</dt><dd><code>${String(c.creditor_fingerprint).slice(0, 16)}…</code></dd></div>
            </dl>
            <h3>${t(ctx, 'review.case.privateStory', null, 'Private story')}</h3>
            ${paragraphs(demoCase(ctx, c.public_code, 'private_story', c.private_story))}
          </section>

          <section class="prose-card">
            <h2>${t(ctx, 'review.case.documents', null, 'Documents')}</h2>
            ${docs.length ? html`<ul class="doc-list">
              ${docs.map((d) => html`<li><span>${d.kind === 'debt_statement' ? t(ctx, 'doc.debt_statement', null, 'Creditor statement') : d.kind === 'gov_id' ? t(ctx, 'doc.gov_id', null, 'Government ID') : t(ctx, 'doc.selfie', null, 'Selfie')}</span><span class="doc-list__meta">${badge(t(ctx, `doc.status.${d.status}`, null, d.status), d.status === 'approved' ? 'verified' : d.status === 'rejected' ? 'danger' : 'pending')} <a class="text-link" href="/documents/${d.id}" target="_blank" rel="noopener">${t(ctx, 'review.case.open', null, 'Open')}</a></span></li>`)}
            </ul>` : html`<p class="muted">${t(ctx, 'review.case.noDocs', null, 'No documents attached.')}</p>`}
            <p class="small muted">${t(ctx, 'review.case.openLogged', null, 'Opening a document is logged with your account and the time.')}</p>
          </section>

          ${['funded', 'paid'].includes(c.status) ? html`<section class="prose-card">
            <h2>${t(ctx, 'review.case.payoutControls', null, 'Payout controls')}</h2>
            <p class="small muted">${t(ctx, 'review.case.payoutNote', null, 'Release only after the creditor and balance are confirmed. In production this triggers a processor transfer to the verified creditor account.')}</p>
            <div class="button-row">
              ${c.status === 'funded' && c.payout_route !== 'recipient' ? html`<form method="post" action="/review/cases/${c.public_code}/payout">${csrfInput(ctx)}<button class="button button--primary" type="submit" data-confirm="${t(ctx, 'review.case.releaseConfirm', { amount: money(raised) }, `Release ${money(raised)} to the verified creditor?`)}">${t(ctx, 'review.case.releaseFunds', null, 'Release funds to creditor')}</button></form>` : null}
              ${c.status === 'funded' && c.payout_route === 'recipient' ? html`<p class="small">${t(ctx, 'review.case.recipientPayoutBefore', null, 'This case pays out to the recipient. Use the')} <a class="text-link" href="/review/cashouts">${t(ctx, 'review.case.recipientPayoutLink', null, 'cash-out queue')}</a> ${t(ctx, 'review.case.recipientPayoutAfter', null, 'to verify the account and mark the transfer paid.')}</p>` : null}
              ${['funded', 'paid'].includes(c.status) ? html`<form method="post" action="/review/cases/${c.public_code}/refund">${csrfInput(ctx)}<button class="button button--ghost" type="submit" data-confirm="${t(ctx, 'review.case.refundConfirm', null, 'Refund all held pledges for this case?')}">${t(ctx, 'review.case.refund', null, 'Refund held pledges')}</button></form>` : null}
            </div>
          </section>` : null}
        </div>

        <div class="review-public">
          <section class="prose-card">
            <h2>${t(ctx, 'review.case.decision', null, 'Decision')}</h2>
            ${['submitted', 'under_review', 'rejected'].includes(c.status) ? html`<form method="post" action="/review/cases/${c.public_code}" class="stack-form">
              ${csrfInput(ctx)}
              <div class="field">
                <label for="verified_amount">${t(ctx, 'review.case.verifiedAmount', null, 'Verified amount (USD)')}</label>
                <input id="verified_amount" name="verified_amount" inputmode="decimal" dir="ltr" required value="${(c.verified_amount_cents || c.amount_cents) / 100}">
                <p class="field-hint">${t(ctx, 'review.case.verifiedAmountHint', null, 'Confirm this matches the attached statement. Must not exceed the requested amount.')}</p>
              </div>
              <div class="field">
                <label for="public_story">${t(ctx, 'review.case.approvedStory', null, 'Approved public story')}</label>
                <textarea id="public_story" name="public_story" rows="9" maxlength="1200" required>${c.public_story || ''}</textarea>
                <p class="field-hint">${t(ctx, 'review.case.storyHint', null, 'Remove names, addresses, employers, account numbers, and contact details before approving.')}</p>
              </div>
              <div class="field">
                <label for="review_note">${t(ctx, 'review.case.note', null, 'Reviewer note (private)')}</label>
                <textarea id="review_note" name="review_note" rows="3" maxlength="1000">${c.review_note || ''}</textarea>
              </div>
              <div class="radio-row">
                <label class="radio-pill"><input type="radio" name="decision" value="approve" required> ${t(ctx, 'review.case.approvePublish', null, 'Approve & publish')}</label>
                <label class="radio-pill"><input type="radio" name="decision" value="reject"> ${t(ctx, 'review.case.requestChanges', null, 'Request changes')}</label>
              </div>
              <button class="button button--primary" type="submit">${t(ctx, 'review.case.saveDecision', null, 'Save decision')}</button>
            </form>` : html`<div class="inline-note">${statusPill(c.status, null, ctx)} ${t(ctx, 'review.case.locked', null, 'This case is no longer editable in the review form.')}${c.review_note ? html`<p class="small"><strong>${t(ctx, 'review.case.lastNote', null, 'Last note:')}</strong> ${c.review_note}</p>` : null}</div>`}
          </section>

          <section class="prose-card">
            <h2>${t(ctx, 'review.case.publicPreview', null, 'Public preview')}</h2>
            ${c.public_story ? html`<div class="public-preview">${paragraphs(demoCase(ctx, c.public_code, 'public_story', c.public_story))}</div>` : html`<p class="muted">${t(ctx, 'review.case.noStory', null, 'No public story yet.')}</p>`}
            <div class="mini-case-meta">
              <span>${categoryLabel(c.category, ctx)}</span><span>${stateLabel(c.region_state, ctx)}</span><span>${money(goal)}</span><span>${t(ctx, 'card.household', { count: c.household_size }, `${c.household_size} people`)}</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'review.case.reviewTitle', { code: c.public_code }, `Review ${c.public_code}`), body, wide: true });
}

function reviewIdentity(ctx, { u, profile, docs, error = null }) {
  const body = html`
    <div class="container">
      <nav class="breadcrumb" aria-label="${t(ctx, 'aria.breadcrumb', null, 'Breadcrumb')}"><a href="/review">${t(ctx, 'nav.review', null, 'Review queue')}</a><span aria-hidden="true">/</span><span>${demoHandle(ctx, u.handle)}</span></nav>
      ${pageIntro({ eyebrow: t(ctx, 'review.identity.eyebrow', null, 'Identity review'), title: `${demoHandle(ctx, u.handle)}`, lead: t(ctx, 'review.identity.lead', null, 'Confirm the ID and selfie match, the person is 18+, and the legal name is consistent. Never copy document images out of this system.'), compact: true })}
      ${error ? errorBox(error, ctx) : null}
      <div class="review-case-layout">
        <div class="review-private">
          <section class="prose-card">
            <div class="section-heading section-heading--row"><h2>${t(ctx, 'review.identity.record', null, 'Identity record')}</h2>${badge(t(ctx, 'review.identity.sensitive', null, 'Sensitive'), 'danger', '⌾')}</div>
            <dl class="data-list">
              <div><dt>${t(ctx, 'review.identity.handle', null, 'Handle')}</dt><dd>${demoHandle(ctx, u.handle)}</dd></div>
              <div><dt>${t(ctx, 'review.identity.legalName', null, 'Legal name')}</dt><dd>${profile.legal_name || '—'}</dd></div>
              <div><dt>${t(ctx, 'review.identity.dob', null, 'Date of birth')}</dt><dd>${profile.dob || '—'}</dd></div>
              <div><dt>${t(ctx, 'review.identity.state', null, 'State')}</dt><dd>${stateLabel(profile.region_state, ctx)}</dd></div>
              <div><dt>${t(ctx, 'review.identity.email', null, 'Email')}</dt><dd>${u.email}</dd></div>
              <div><dt>${t(ctx, 'review.identity.phone', null, 'Phone')}</dt><dd>${profile.phone || '—'}</dd></div>
              <div><dt>${t(ctx, 'review.identity.status', null, 'Status')}</dt><dd>${badge(identityLabel(profile.identity_status, ctx), profile.identity_status === 'verified' ? 'verified' : 'pending')}</dd></div>
              <div><dt>${t(ctx, 'review.identity.fingerprint', null, 'Fingerprint')}</dt><dd><code>${profile.identity_fingerprint ? `${profile.identity_fingerprint.slice(0, 16)}…` : '—'}</code></dd></div>
            </dl>
          </section>
          <section class="prose-card">
            <h2>${t(ctx, 'review.identity.documents', null, 'Documents')}</h2>
            ${docs.length ? html`<ul class="doc-list">${docs.map((d) => html`<li><span>${d.kind === 'gov_id' ? t(ctx, 'doc.gov_id', null, 'Government ID') : t(ctx, 'doc.selfie', null, 'Selfie')}</span><span class="doc-list__meta">${badge(t(ctx, `doc.status.${d.status}`, null, d.status), d.status === 'approved' ? 'verified' : d.status === 'rejected' ? 'danger' : 'pending')} <a class="text-link" href="/documents/${d.id}" target="_blank" rel="noopener">${t(ctx, 'review.identity.open', null, 'Open')}</a></span></li>`)}</ul>` : html`<p class="muted">${t(ctx, 'review.identity.noDocs', null, 'No documents.')}</p>`}
          </section>
        </div>
        <div class="review-public">
          <section class="prose-card">
            <h2>${t(ctx, 'review.identity.decision', null, 'Decision')}</h2>
            <form method="post" action="/review/identity/${u.id}" class="stack-form">
              ${csrfInput(ctx)}
              <div class="field">
                <label for="review_note">${t(ctx, 'review.identity.note', null, 'Reviewer note')}</label>
                <textarea id="review_note" name="review_note" rows="4" maxlength="1000" placeholder="${t(ctx, 'review.identity.notePlaceholder', null, 'Required if requesting changes.')}">${profile.identity_review_note || ''}</textarea>
              </div>
              <div class="radio-row">
                <label class="radio-pill"><input type="radio" name="decision" value="approve" required> ${t(ctx, 'review.identity.approve', null, 'Approve identity')}</label>
                <label class="radio-pill"><input type="radio" name="decision" value="reject"> ${t(ctx, 'review.identity.requestChanges', null, 'Request changes')}</label>
              </div>
              <button class="button button--primary" type="submit">${t(ctx, 'review.identity.save', null, 'Save decision')}</button>
            </form>
            <p class="small muted">${t(ctx, 'review.identity.approvalNote', null, 'Approval unlocks debt posting. It does not publish any identity data.')}</p>
          </section>
          <section class="prose-card">
            <h2>${t(ctx, 'review.identity.account', null, 'Account')}</h2>
            <dl class="data-list">
              <div><dt>${t(ctx, 'review.identity.created', null, 'Created')}</dt><dd>${dateShort(u.created_at, ctx)}</dd></div>
              <div><dt>${t(ctx, 'review.identity.emailVerified', null, 'Email verified')}</dt><dd>${u.email_verified_at ? dateShort(u.email_verified_at, ctx) : t(ctx, 'review.identity.no', null, 'No')}</dd></div>
              <div><dt>${t(ctx, 'review.identity.phoneVerified', null, 'Phone verified')}</dt><dd>${profile.phone_verified_at ? dateShort(profile.phone_verified_at, ctx) : t(ctx, 'review.identity.no', null, 'No')}</dd></div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'review.identity.reviewTitle', { handle: demoHandle(ctx, u.handle) }, `Review ${u.handle}`), body, wide: true });
}

/* ------------------------------------------------------------------ */
/* Settings, legal, errors                                             */
/* ------------------------------------------------------------------ */

function settings(ctx, { profile, email, consents, error = null, deletionRequested = false }) {
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'settings.eyebrow', null, 'Your account'),
        title: t(ctx, 'settings.title', null, 'Settings & data'),
        lead: t(ctx, 'settings.lead', null, 'Control your sign-in, see what we store, and exercise your privacy rights.'),
        compact: true,
      })}
      ${error ? errorBox(error, ctx) : null}
      ${deletionRequested ? html`<div class="notice notice--info"><span><strong>${t(ctx, 'settings.deletionRequestedTitle', null, 'Deletion requested.')}</strong> ${t(ctx, 'settings.deletionRequestedBody', null, 'Your listings are closed and sessions ended. Identity data is purged after the retention window described in the Privacy Notice.')}</span></div>` : null}
      <div class="settings-grid">
        <section class="panel">
          <div class="panel__head"><h2>${t(ctx, 'settings.account', null, 'Account')}</h2></div>
          <dl class="data-list">
            <div><dt>${t(ctx, 'settings.handle', null, 'Handle')}</dt><dd>${demoHandle(ctx, ctx.user.handle)}</dd></div>
            <div><dt>${t(ctx, 'settings.email', null, 'Email')}</dt><dd>${email}</dd></div>
            <div><dt>${t(ctx, 'settings.role', null, 'Role')}</dt><dd>${roleLabel(ctx.user.role, ctx)}</dd></div>
            <div><dt>${t(ctx, 'settings.emailVerified', null, 'Email verified')}</dt><dd>${ctx.user.email_verified_at ? badge(t(ctx, 'settings.verified', null, 'Verified'), 'verified') : badge(t(ctx, 'settings.notVerified', null, 'Not verified'), 'pending')}</dd></div>
            <div><dt>${t(ctx, 'settings.memberSince', null, 'Member since')}</dt><dd>${dateShort(ctx.user.created_at, ctx)}</dd></div>
            <div><dt>${t(ctx, 'settings.accountStatus', null, 'Account status')}</dt><dd>${ctx.user.status === 'active' ? t(ctx, 'common.active', null, 'Active') : ctx.user.status}</dd></div>
          </dl>
          ${ctx.user.role === 'recipient' ? html`<p class="small muted">${t(ctx, 'settings.identity', null, 'Identity')}: ${badge(identityLabel(profile.identity_status, ctx), profile.identity_status === 'verified' ? 'verified' : 'pending')} <a class="text-link" href="/verify">${t(ctx, 'settings.manageVerification', null, 'Manage verification')}</a></p>` : null}
        </section>

        <section class="panel">
          <div class="panel__head"><h2>${t(ctx, 'settings.changePassword', null, 'Change password')}</h2></div>
          <form method="post" action="/settings/password" class="stack-form">
            ${csrfInput(ctx)}
            <div class="field"><label for="current">${t(ctx, 'settings.current', null, 'Current password')}</label><input id="current" name="current" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="next">${t(ctx, 'settings.new', null, 'New password')}</label><input id="next" name="next" type="password" autocomplete="new-password" minlength="10" required><p class="field-hint">${t(ctx, 'auth.register.passwordHint', null, 'At least 10 characters. Changing your password signs out other sessions.')}</p></div>
            <div class="field"><label for="next2">${t(ctx, 'settings.confirmNew', null, 'Confirm new password')}</label><input id="next2" name="next2" type="password" autocomplete="new-password" minlength="10" required></div>
            <button class="button button--primary button--small" type="submit">${t(ctx, 'settings.update', null, 'Update password')}</button>
          </form>
        </section>

        <section class="panel">
          <div class="panel__head"><h2>${t(ctx, 'settings.yourData', null, 'Your data')}</h2></div>
          <p class="small muted">${t(ctx, 'settings.dataBody', null, 'Download a JSON copy of your account, verification status, cases, pledges, and consent history. The export contains sensitive personal data; store it securely.')}</p>
          <form method="post" action="/settings/export" class="stack-form">
            ${csrfInput(ctx)}
            <div class="field"><label for="export_password">${t(ctx, 'settings.confirmExport', null, 'Confirm password to export')}</label><input id="export_password" name="password" type="password" autocomplete="current-password" required></div>
            <button class="button button--ghost button--small" type="submit">${t(ctx, 'settings.download', null, 'Download my data')}</button>
          </form>
          <hr class="divider">
          <h3>${t(ctx, 'settings.consentHistory', null, 'Consent history')}</h3>
          <ul class="consent-list">
            ${consents.length ? consents.map((c) => html`<li><span>${c.kind === 'terms' ? t(ctx, 'settings.consentTerms', null, 'Terms of Use') : t(ctx, 'settings.consentPrivacy', null, 'Privacy Notice')} v${c.version}</span><span class="muted small">${dateShort(c.granted_at, ctx)}</span></li>`) : html`<li class="muted">${t(ctx, 'settings.noConsent', null, 'No consent records.')}</li>`}
          </ul>
        </section>

        <section class="panel panel--danger">
          <div class="panel__head"><h2>${t(ctx, 'settings.deleteTitle', null, 'Delete account')}</h2></div>
          <p class="small">${t(ctx, 'settings.deleteBody', null, 'This closes any public listings and ends all sessions. We retain minimal financial and audit records where required by law; identity documents are purged after the retention period. This cannot be undone.')}</p>
          <form method="post" action="/settings/delete" class="stack-form" data-confirm-form>
            ${csrfInput(ctx)}
            <div class="field"><label for="delete_password">${t(ctx, 'settings.password', null, 'Password')}</label><input id="delete_password" name="password" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="confirm_delete">${t(ctx, 'settings.typeDelete', null, 'Type DELETE to confirm')}</label><input id="confirm_delete" name="confirm" dir="ltr" pattern="DELETE" required></div>
            <button class="button button--danger button--small" type="submit">${t(ctx, 'settings.deleteButton', null, 'Request account deletion')}</button>
          </form>
        </section>
      </div>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'settings.pageTitle', null, 'Settings'), body, wide: true });
}

function privacyPage(ctx) {
  const body = html`<div class="container legal-page">
    <p class="eyebrow">${t(ctx, 'legal.privacy.eyebrow', null, 'Privacy notice')}</p>
    <h1>${t(ctx, 'legal.privacy.title', null, 'Your identity is not the product.')}</h1>
    <p class="lead">${t(ctx, 'legal.privacy.lead', null, 'This notice explains what ClearPath collects, why, who can see it, and how to exercise your rights. It describes the prototype in this repository and the controls it implements.')}</p>
    <p class="legal-meta">${t(ctx, 'legal.privacy.meta', null, 'Version 2026-01 · Applies to the ClearPath demonstration app')}</p>

    <h2>${t(ctx, 'legal.privacy.h1', null, '1. What we collect')}</h2>
    <ul>
      <li><strong>${t(ctx, 'legal.privacy.c1Label', null, 'Account data:')}</strong> ${t(ctx, 'legal.privacy.c1Body', null, 'email address, password hash, pseudonymous handle, role, and consent records.')}</li>
      <li><strong>${t(ctx, 'legal.privacy.c2Label', null, 'Verification data (recipients):')}</strong> ${t(ctx, 'legal.privacy.c2Body', null, 'legal name, date of birth, state, phone number, government ID image, selfie, and identity-review outcome.')}</li>
      <li><strong>${t(ctx, 'legal.privacy.c3Label', null, 'Debt data (recipients):')}</strong> ${t(ctx, 'legal.privacy.c3Body', null, 'creditor name, account last four digits, balance, category, creditor statement, household size, urgency, private story, and proposed public story.')}</li>
      <li><strong>${t(ctx, 'legal.privacy.c4Label', null, 'Payout data (recipients):')}</strong> ${t(ctx, 'legal.privacy.c4Body', null, 'cash-out method, account holder name, card or account number (encrypted), bank and branch, and review status.')}</li>
      <li><strong>${t(ctx, 'legal.privacy.c5Label', null, 'Payment data (supporters):')}</strong> ${t(ctx, 'legal.privacy.c5Body', null, 'a processor token, card brand, last four digits, pledge amount, fee, status, and receipt code. We never receive or store full card numbers, expiry dates, or CVCs.')}</li>
      <li><strong>${t(ctx, 'legal.privacy.c6Label', null, 'Technical data:')}</strong> ${t(ctx, 'legal.privacy.c6Body', null, 'hashed IP address, user agent, session metadata, and security audit events.')}</li>
    </ul>

    <h2>${t(ctx, 'legal.privacy.h2', null, '2. What we publish')}</h2>
    <p>${t(ctx, 'legal.privacy.p2', null, 'Public listings contain only a random case code, debt category, state, household size, verified amount, funding progress, verification badges, and a human-reviewed anonymized story. We do not publish legal names, pseudonymous handles linked to identity, addresses, employers, photos, documents, creditor names, account numbers, or contact details.')}</p>

    <h2>${t(ctx, 'legal.privacy.h3', null, '3. How we use data')}</h2>
    <ul>
      <li>${t(ctx, 'legal.privacy.u1', null, 'Verify identity, debt ownership, and the amount requested.')}</li>
      <li>${t(ctx, 'legal.privacy.u2', null, 'Detect duplicate, fraudulent, coerced, or already-paid listings.')}</li>
      <li>${t(ctx, 'legal.privacy.u3', null, 'Hold and release pledges to verified creditors or verified recipient cash-out accounts.')}</li>
      <li>${t(ctx, 'legal.privacy.u4', null, 'Protect accounts, prevent abuse, and maintain audit records.')}</li>
      <li>${t(ctx, 'legal.privacy.u5', null, 'Meet legal, tax, and financial-record obligations where applicable.')}</li>
    </ul>

    <h2>${t(ctx, 'legal.privacy.h4', null, '4. Who can see sensitive data')}</h2>
    <p>${t(ctx, 'legal.privacy.p4', null, 'Identity documents, legal names, contact details, creditor details, payout account numbers, and private stories are available only to authenticated reviewers and administrators with a need to know. Document and payout-account views and review decisions are logged. We do not sell personal data, use it for advertising, or share it with donors.')}</p>

    <h2>${t(ctx, 'legal.privacy.h5', null, '5. Security')}</h2>
    <ul>
      <li>${t(ctx, 'legal.privacy.s1', null, 'Passwords are salted and hashed with scrypt; sessions use random, HttpOnly cookies and CSRF tokens.')}</li>
      <li>${t(ctx, 'legal.privacy.s2', null, 'Names, dates of birth, phone numbers, emails, creditor names, private stories, payout account numbers, and uploaded files are encrypted at rest with AES-256-GCM.')}</li>
      <li>${t(ctx, 'legal.privacy.s3', null, 'Uploaded documents are validated, size-limited, stored outside the web root, and served only through authenticated, no-store routes.')}</li>
      <li>${t(ctx, 'legal.privacy.s4', null, 'Public and private views are separate code paths; database queries for public pages select only publishable fields.')}</li>
      <li>${t(ctx, 'legal.privacy.s5', null, 'Rate limits, origin checks, a restrictive Content Security Policy, and audit logging reduce abuse.')}</li>
    </ul>

    <h2>${t(ctx, 'legal.privacy.h6', null, '6. Retention and deletion')}</h2>
    <p>${t(ctx, 'legal.privacy.p6', null, 'Identity documents are retained only as long as needed for verification and dispute resolution, then purged. Financial and audit records may be retained where law requires. When you request deletion, we close public listings, revoke sessions, and schedule personal data for purging. Some records may remain in encrypted backups until they age out.')}</p>

    <h2>${t(ctx, 'legal.privacy.h7', null, '7. Your rights')}</h2>
    <p>${t(ctx, 'legal.privacy.p7', null, 'You can export your data from Settings, correct verification details by resubmitting them, withdraw consent (which may prevent us from providing the service), and request deletion. Depending on your location, you may also have rights to access, correct, delete, restrict, or object to processing, and to lodge a complaint with a regulator.')}</p>

    <h2>${t(ctx, 'legal.privacy.h8', null, '8. Processors and transfers')}</h2>
    <p>${t(ctx, 'legal.privacy.p8', null, 'A production deployment would use a regulated payment processor, a payout provider for Q Card, First Iraqi Bank, or other Iraqi banks, and an identity-verification provider under written agreements. This prototype simulates all of them. No real card data, payout account details, or identity documents should be entered into the sandbox.')}</p>

    <h2>${t(ctx, 'legal.privacy.h9', null, '9. Contact')}</h2>
    <p>${t(ctx, 'legal.privacy.p9', null, 'For privacy requests or questions, contact the operator of this deployment. Do not send identity documents by email.')}</p>

    <div class="legal-callout"><strong>${t(ctx, 'legal.privacy.calloutTitle', null, 'Prototype notice.')}</strong> ${t(ctx, 'legal.privacy.calloutBody', null, 'ClearPath is a demonstration application, not a licensed financial, debt-relief, money-transmission, or identity-verification service. Do not use it to process real debts, payments, cash-outs, or identity documents.')}</div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'footer.privacy', null, 'Privacy notice'), body });
}

function termsPage(ctx) {
  const body = html`<div class="container legal-page">
    <p class="eyebrow">${t(ctx, 'legal.terms.eyebrow', null, 'Terms of use')}</p>
    <h1>${t(ctx, 'legal.terms.title', null, 'Clear rules for a sensitive exchange.')}</h1>
    <p class="lead">${t(ctx, 'legal.terms.lead', null, 'These terms govern use of the ClearPath prototype. They are written to make the safety model explicit.')}</p>
    <p class="legal-meta">${t(ctx, 'legal.terms.meta', null, 'Version 2026-01')}</p>

    <h2>${t(ctx, 'legal.terms.h1', null, '1. What ClearPath is')}</h2>
    <p>${t(ctx, 'legal.terms.p1', null, 'ClearPath is a software platform that helps verified recipients present anonymized consumer-debt listings and helps supporters pledge funds toward those debts. Recipients may choose a direct creditor payout or a recipient cash-out to Q Card, First Iraqi Bank, or another Iraqi bank. ClearPath is not a lender, debt collector, credit counselor, bank, escrow agent, or money transmitter. It does not provide legal, tax, or financial advice.')}</p>

    <h2>${t(ctx, 'legal.terms.h2', null, '2. Eligibility and accounts')}</h2>
    <ul>
      <li>${t(ctx, 'legal.terms.e1', null, 'You must be at least 18 and legally able to enter a contract.')}</li>
      <li>${t(ctx, 'legal.terms.e2', null, 'Provide accurate information and keep your credentials secure.')}</li>
      <li>${t(ctx, 'legal.terms.e3', null, 'One person may not operate multiple accounts to evade limits or verification.')}</li>
      <li>${t(ctx, 'legal.terms.e4', null, 'Recipients must verify identity and prove the debt is their own consumer debt.')}</li>
      <li>${t(ctx, 'legal.terms.e5', null, 'Cash-out accounts must belong to the recipient and pass reviewer verification.')}</li>
    </ul>

    <h2>${t(ctx, 'legal.terms.h3', null, '3. Prohibited conduct')}</h2>
    <ul>
      <li>${t(ctx, 'legal.terms.x1', null, 'Posting someone else’s debt, a debt you do not owe, or an already-paid debt.')}</li>
      <li>${t(ctx, 'legal.terms.x2', null, 'Publishing names, addresses, contact details, account numbers, or document images.')}</li>
      <li>${t(ctx, 'legal.terms.x3', null, 'Coercing, coaching, or paying someone to submit a false listing.')}</li>
      <li>${t(ctx, 'legal.terms.x4', null, 'Offering or requesting cash, gift cards, crypto, or off-platform transfers.')}</li>
      <li>${t(ctx, 'legal.terms.x5', null, 'Submitting a payout account that belongs to someone else.')}</li>
      <li>${t(ctx, 'legal.terms.x6', null, 'Harassing, identifying, or attempting to contact a recipient or supporter.')}</li>
      <li>${t(ctx, 'legal.terms.x7', null, 'Using the platform for money laundering, fraud, or any illegal purpose.')}</li>
    </ul>

    <h2>${t(ctx, 'legal.terms.h4', null, '4. Verification and publication')}</h2>
    <p>${t(ctx, 'legal.terms.p4', null, 'We may request identity documents, creditor statements, payout account details, and other evidence. We may reject, edit, pause, or remove a listing at our discretion. Verification is not a guarantee that every fact is true; it is a good-faith review. Supporters should give only what they can afford.')}</p>

    <h2>${t(ctx, 'legal.terms.h5', null, '5. Pledges and payments')}</h2>
    <ul>
      <li>${t(ctx, 'legal.terms.p5a', null, 'A pledge authorizes a charge but funds are held until the case is complete and the payout destination is confirmed.')}</li>
      <li>${t(ctx, 'legal.terms.p5b', null, 'Funds are released to the verified creditor, or to a verified recipient cash-out account where the recipient selected that route.')}</li>
      <li>${t(ctx, 'legal.terms.p5c', null, 'If a case is withdrawn, rejected, or found fraudulent, held pledges are refunded.')}</li>
      <li>${t(ctx, 'legal.terms.p5d', null, 'Processing fees are disclosed before confirmation and are non-refundable once charged.')}</li>
      <li>${t(ctx, 'legal.terms.p5e', null, 'Pledges are generally not tax-deductible; a receipt is not a charitable tax acknowledgment.')}</li>
    </ul>

    <h2>${t(ctx, 'legal.terms.h6', null, '6. Privacy')}</h2>
    <p>${raw(t(ctx, 'legal.terms.p6', null, 'Our <a class="text-link" href="/legal/privacy">Privacy Notice</a> explains what we collect and publish. Do not attempt to re-identify any person. Do not scrape, screenshot, or republish listings.'))}</p>

    <h2>${t(ctx, 'legal.terms.h7', null, '7. Disclaimers and limitation')}</h2>
    <p>${t(ctx, 'legal.terms.p7', null, 'The service is provided “as is” for demonstration purposes. To the maximum extent permitted by law, ClearPath disclaims warranties and is not liable for indirect, incidental, or consequential damages. Nothing here limits rights that cannot be limited by law.')}</p>

    <h2>${t(ctx, 'legal.terms.h8', null, '8. Suspension and termination')}</h2>
    <p>${t(ctx, 'legal.terms.p8', null, 'We may suspend or terminate accounts that violate these terms, create fraud risk, or harm other users. You may stop using the service and request deletion at any time.')}</p>

    <div class="legal-callout"><strong>${t(ctx, 'legal.terms.calloutTitle', null, 'Prototype notice.')}</strong> ${t(ctx, 'legal.terms.calloutBody', null, 'This is not a production financial service. No real money, payout accounts, or identity documents should be processed.')}</div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'footer.terms', null, 'Terms of use'), body });
}

function safetyPage(ctx) {
  const body = html`<div class="container safety-page">
    <p class="eyebrow">${t(ctx, 'legal.safety.eyebrow', null, 'Trust & safety')}</p>
    <h1>${t(ctx, 'legal.safety.title', null, 'Privacy is a safety feature.')}</h1>
    <p class="lead">${t(ctx, 'legal.safety.lead', null, 'ClearPath is built so that helping does not require knowing someone’s identity — and asking for help does not require exposing it.')}</p>

    <div class="safety-grid">
      <section class="safety-card">
        <h2>${t(ctx, 'legal.safety.howTitle', null, 'How verification works')}</h2>
        <ol class="step-list step-list--small">
          <li><span>1</span><div><strong>${t(ctx, 'legal.safety.s1Title', null, 'Email and phone')}</strong><p>${t(ctx, 'legal.safety.s1Body', null, 'Confirms control of contact channels without publishing them.')}</p></div></li>
          <li><span>2</span><div><strong>${t(ctx, 'legal.safety.s2Title', null, 'Government ID + selfie')}</strong><p>${t(ctx, 'legal.safety.s2Body', null, 'A reviewer checks the match and that the applicant is an adult.')}</p></div></li>
          <li><span>3</span><div><strong>${t(ctx, 'legal.safety.s3Title', null, 'Debt document')}</strong><p>${t(ctx, 'legal.safety.s3Body', null, 'Reviewer reconciles the creditor, account ending, and balance.')}</p></div></li>
          <li><span>4</span><div><strong>${t(ctx, 'legal.safety.s4Title', null, 'Fraud checks')}</strong><p>${t(ctx, 'legal.safety.s4Body', null, 'Duplicate fingerprints, already-paid signals, and public-story PII review.')}</p></div></li>
        </ol>
      </section>
      <section class="safety-card safety-card--warm">
        <h2>${t(ctx, 'legal.safety.warnTitle', null, 'Warning signs')}</h2>
        <ul class="cross-list">
          <li>${t(ctx, 'legal.safety.w1', null, 'Anyone asks you to pay a fee, buy a gift card, or send crypto to receive help.')}</li>
          <li>${t(ctx, 'legal.safety.w2', null, 'Someone asks for your password, one-time code, or full card number.')}</li>
          <li>${t(ctx, 'legal.safety.w3', null, 'A “donor” wants to move the conversation to social media, a dating app, or a wire transfer.')}</li>
          <li>${t(ctx, 'legal.safety.w4', null, 'A listing asks for money to be sent directly to an individual.')}</li>
          <li>${t(ctx, 'legal.safety.w5', null, 'Someone pressures you to share documents, identity details, or payout account numbers publicly.')}</li>
        </ul>
      </section>
      <section class="safety-card">
        <h2>${t(ctx, 'legal.safety.supportersTitle', null, 'For supporters')}</h2>
        <ul class="tick-list">
          <li>${t(ctx, 'legal.safety.sup1', null, 'Pledge only through the ClearPath payment page.')}</li>
          <li>${t(ctx, 'legal.safety.sup2', null, 'Never ask for a recipient’s name, address, or contact details.')}</li>
          <li>${t(ctx, 'legal.safety.sup3', null, 'Do not offer loans, investments, or “rewards” in exchange for a pledge.')}</li>
          <li>${t(ctx, 'legal.safety.sup4', null, 'Report listings that feel coerced or implausible.')}</li>
        </ul>
      </section>
      <section class="safety-card">
        <h2>${t(ctx, 'legal.safety.recipientsTitle', null, 'For recipients')}</h2>
        <ul class="tick-list">
          <li>${t(ctx, 'legal.safety.rec1', null, 'Use the platform’s review process; never pay for verification.')}</li>
          <li>${t(ctx, 'legal.safety.rec2', null, 'Redact unrelated transactions before uploading a statement.')}</li>
          <li>${t(ctx, 'legal.safety.rec3', null, 'Keep your public story about the situation, not your identity.')}</li>
          <li>${t(ctx, 'legal.safety.rec4', null, 'Only add payout accounts in your own name. ClearPath will never ask for your password or one-time code.')}</li>
          <li>${t(ctx, 'legal.safety.rec5', null, 'Tell a reviewer if anyone pressures you or offers off-platform help.')}</li>
        </ul>
      </section>
    </div>

    <section class="safety-callout" id="demo">
      <h2>${t(ctx, 'legal.safety.sandboxTitle', null, 'About the sandbox')}</h2>
      <p>${t(ctx, 'legal.safety.sandboxBody1', null, 'This deployment is a demonstration. It uses fictional cases, a simulated payment processor, a simulated cash-out provider, and a simulated identity-review queue. No real money moves. Do not upload real government IDs, statements, selfies, card numbers, or payout account numbers.')}</p>
      <p>${t(ctx, 'legal.safety.sandboxBody2', null, 'In production, ClearPath would need regulated payment processing and payouts, a KYC/AML vendor, licensing review for money transmission and charitable solicitation, document malware scanning, independent security testing, and a data-protection program appropriate to each jurisdiction.')}</p>
    </section>

    <section class="safety-callout safety-callout--urgent">
      <h2>${t(ctx, 'legal.safety.crisisTitle', null, 'If you are in crisis or immediate danger')}</h2>
      <p>${t(ctx, 'legal.safety.crisisBody', null, 'Call 911 in the U.S. For mental-health crisis support, call or text 988. For local financial assistance, dial 211. ClearPath is not an emergency service and cannot provide crisis counseling.')}</p>
    </section>
  </div>`;
  return layout(ctx, { title: t(ctx, 'footer.safety', null, 'Safety & fraud'), body });
}

function notFound(ctx) {
  const body = html`<div class="container error-page">
    <p class="error-code">404</p>
    <h1>${t(ctx, 'error.notFoundTitle', null, 'That page is not here.')}</h1>
    <p class="lead">${t(ctx, 'error.notFoundLead', null, 'The link may be old, or the case may have been closed for privacy reasons.')}</p>
    <div class="hero-actions"><a class="button button--primary" href="/">${t(ctx, 'error.goHome', null, 'Go home')}</a><a class="button button--ghost" href="/cases">${t(ctx, 'common.browseCases', null, 'Browse cases')}</a></div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'error.pageNotFound', null, 'Page not found'), body });
}

function errorPage(ctx) {
  const body = html`<div class="container error-page">
    <p class="error-code">${t(ctx, 'error.errorCode', null, 'Something went wrong')}</p>
    <h1>${t(ctx, 'error.errorTitle', null, 'We could not complete that request.')}</h1>
    <p class="lead">${t(ctx, 'error.errorLead', null, 'The error was logged without sensitive data. Try again, or return to your dashboard.')}</p>
    <div class="hero-actions"><a class="button button--primary" href="/">${t(ctx, 'error.goHome', null, 'Go home')}</a><a class="button button--ghost" href="/settings">${t(ctx, 'error.settings', null, 'Settings')}</a></div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'error.error', null, 'Error'), body });
}

function forbidden(ctx) {
  const body = html`<div class="container error-page">
    <p class="error-code">403</p>
    <h1>${t(ctx, 'error.forbiddenTitle', null, 'You do not have access to that.')}</h1>
    <p class="lead">${t(ctx, 'error.forbiddenLead', null, 'If you think this is a mistake, sign in with the right account or contact the operator.')}</p>
    <div class="hero-actions"><a class="button button--primary" href="/">${t(ctx, 'error.goHome', null, 'Go home')}</a><a class="button button--ghost" href="/login">${t(ctx, 'error.login', null, 'Log in')}</a></div>
  </div>`;
  return layout(ctx, { title: t(ctx, 'error.accessDenied', null, 'Access denied'), body });
}

/* ------------------------------------------------------------------ */
/* Cash-out                                                            */
/* ------------------------------------------------------------------ */

const CASHOUT_STATUS_ENGLISH = {
  requested: 'In review',
  approved: 'Approved',
  rejected: 'Rejected',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

function cashoutStatusLabel(status, ctx) {
  return t(ctx, `cashout.status.${status}`, null, CASHOUT_STATUS_ENGLISH[status] || CASHOUT_STATUS[status] || status);
}

function cashoutStatusPill(status, ctx) {
  return statusPill(status, cashoutStatusLabel(status, ctx), ctx);
}

function cashoutPublic(ctx) {
  const cta = ctx.user
    ? (ctx.user.role === 'recipient'
      ? html`<a class="button button--primary" href="/recipient/cashout">${t(ctx, 'cashout.public.ctaRecipient', null, 'Open your cash-out wallet')}</a>`
      : html`<a class="button button--primary" href="/cases">${t(ctx, 'landing.donate', null, 'Donate to a verified family')}</a>`)
    : html`<a class="button button--primary" href="/register?role=recipient">${t(ctx, 'cashout.public.ctaRegister', null, 'Create a recipient account')}</a>
        <a class="button button--ghost" href="/login?next=${encodeURIComponent('/recipient/cashout')}">${t(ctx, 'cashout.public.ctaLogin', null, 'Log in to cash out')}</a>`;

  const methods = [
    {
      icon: '▣',
      title: t(ctx, 'cashout.public.qcardTitle', null, 'Q Card'),
      body: t(ctx, 'cashout.public.qcardBody', null, 'Send the balance to a prepaid Q Card. Enter the cardholder name and card number; we keep the number encrypted and show only the last four digits.'),
    },
    {
      icon: '⌾',
      title: t(ctx, 'cashout.public.fibTitle', null, 'First Iraqi Bank'),
      body: t(ctx, 'cashout.public.fibBody', null, 'Transfer the balance to your First Iraqi Bank account. Enter the account name and account number or IBAN.'),
    },
    {
      icon: '⇄',
      title: t(ctx, 'cashout.public.bankTitle', null, 'Any Iraqi bank'),
      body: t(ctx, 'cashout.public.bankBody', null, 'Choose an Iraqi bank and enter the account name, account number or IBAN, and the bank and branch if you have them.'),
    },
  ];

  const steps = [
    [t(ctx, 'cashout.public.step1', null, 'Add a cash-out account'), t(ctx, 'cashout.public.step1Body', null, 'Choose Q Card, First Iraqi Bank, or any Iraqi bank and enter the account details. Details are encrypted.')],
    [t(ctx, 'cashout.public.step2', null, 'Request the cash-out'), t(ctx, 'cashout.public.step2Body', null, 'Choose the available amount and submit the request. Trust & safety reviews the account and the balance.')],
    [t(ctx, 'cashout.public.step3', null, 'Receive the money'), t(ctx, 'cashout.public.step3Body', null, 'After approval, the transfer is marked paid in this prototype. In production a payout provider performs it.')],
  ];

  const body = html`
    <section class="hero hero--compact">
      <div class="container hero-grid">
        <div class="hero-copy">
          <p class="eyebrow"><span class="pulse" aria-hidden="true"></span> ${t(ctx, 'cashout.public.eyebrow', null, 'Cash out')}</p>
          <h1>${t(ctx, 'cashout.public.title', null, 'Receive your help, your way.')}</h1>
          <p class="lead">${t(ctx, 'cashout.public.lead', null, 'Verified recipients can cash out money raised for them through Q Card, First Iraqi Bank, or any Iraqi bank. Every request is reviewed by a human before payout.')}</p>
          <div class="hero-actions">${cta}</div>
          <div class="hero-trust">
            <span>${verifiedBadge(t(ctx, 'landing.trust.id', null, 'ID verified'))}</span>
            <span>${badge(t(ctx, 'cashout.dash.accountVerified', null, 'Verified account'), 'verified', '✓')}</span>
            <span>${badge(t(ctx, 'landing.trust.noNames', null, 'No public names'), 'neutral', '◎')}</span>
          </div>
        </div>
        <div class="hero-visual">
          <div class="mock-card">
            <div class="mock-card__top">
              <span class="case-code">CO-7Q2M</span>
              ${badge(t(ctx, 'cashout.dash.pending', null, 'In review'), 'pending')}
            </div>
            <p class="mock-card__label">${t(ctx, 'cashout.dash.methodQcard', null, 'Q Card')} · ${t(ctx, 'cashout.dash.masked', { last4: '4821' }, 'ending in 4821')}</p>
            <p class="funding-panel__amount">${money(240000)}</p>
            <div class="redaction redaction--wide"></div>
            <div class="redaction"></div>
            <div class="redaction redaction--short"></div>
            <div class="mock-card__private">
              <span aria-hidden="true">⌾</span>
              <span><strong>${t(ctx, 'landing.feature1.title', null, 'Anonymized by default.')}</strong> ${t(ctx, 'cashout.dash.security', null, 'Never share your password or one-time code. ClearPath will never ask you to pay a fee to cash out.')}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section section--tint">
      <div class="container">
        <div class="section-heading">
          <p class="eyebrow">${t(ctx, 'cashout.dash.method', null, 'Cash-out method')}</p>
          <h2>${t(ctx, 'cashout.public.methodsTitle', null, 'Three ways to cash out')}</h2>
        </div>
        <div class="feature-grid feature-grid--three">
          ${methods.map((m) => html`<article class="feature-card">
            <div class="feature-icon" aria-hidden="true">${m.icon}</div>
            <h3>${m.title}</h3>
            <p>${m.body}</p>
          </article>`)}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-heading">
          <p class="eyebrow">${t(ctx, 'landing.how.eyebrow', null, 'How it works')}</p>
          <h2>${t(ctx, 'cashout.public.title', null, 'Receive your help, your way.')}</h2>
        </div>
        <ol class="step-list step-list--wide">
          ${steps.map(([title, text], index) => html`<li><span>${index + 1}</span><div><strong>${title}</strong><p>${text}</p></div></li>`)}
        </ol>
        <div class="privacy-callout privacy-callout--warm">
          <span class="privacy-callout__icon" aria-hidden="true">!</span>
          <div>
            <strong>${t(ctx, 'landing.promise.eyebrow', null, 'The privacy promise')}</strong>
            <p>${t(ctx, 'cashout.public.note', null, 'This is a prototype. No real money moves. In production, payouts require agreements with payment providers and compliance with local law.')}</p>
          </div>
        </div>
      </div>
    </section>
  `;
  return layout(ctx, { title: t(ctx, 'cashout.public.eyebrow', null, 'Cash out'), body });
}

function cashoutDashboard(ctx, { accounts, cashouts, available, fundedCases = [], error = null }) {
  const usableAccounts = accounts.filter((account) => account.status !== 'rejected');
  const canRequest = available >= 1000 && usableAccounts.length > 0;
  const defaultAccount = usableAccounts.find((account) => account.is_default) || usableAccounts[0] || null;
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'cashout.dash.eyebrow', null, 'Recipient wallet'),
        title: t(ctx, 'cashout.dash.title', null, 'Cash out the money that reached you.'),
        lead: t(ctx, 'cashout.dash.lead', null, 'Add a verified cash-out account and request the available balance. Our team reviews every request before payout.'),
        actions: html`<a class="button button--ghost button--small" href="/recipient">${t(ctx, 'common.dashboard', null, 'Dashboard')}</a>`,
      })}
      ${error ? errorBox(error, ctx) : null}

      <div class="cashout-layout">
        <div class="cashout-main">
          <section class="panel panel--impact">
            <div class="panel__head"><h2>${t(ctx, 'cashout.dash.available', null, 'Available to cash out')}</h2></div>
            <p class="funding-panel__amount">${money(available)}</p>
            <p class="small muted">${t(ctx, 'cashout.dash.min', { min: money(1000) }, 'The minimum cash-out is $10.00.')} ${t(ctx, 'cashout.dash.security', null, 'Never share your password or one-time code. ClearPath will never ask you to pay a fee to cash out.')}</p>
            ${fundedCases.length ? html`<ul class="plain-list">
              ${fundedCases.map((c) => html`<li><a class="text-link" href="/cases/${c.public_code}">${c.public_code}</a> · ${categoryLabel(c.category, ctx)} · <strong>${money(c.cashout_cents)}</strong> ${c.cashout_status ? cashoutStatusPill(c.cashout_status, ctx) : statusPill(c.status, null, ctx)}</li>`)}
            </ul>` : html`<p class="small muted">${t(ctx, 'cashout.dash.noneAvailable', null, 'No cash-out balance is available yet. It appears after a case is fully funded.')}</p>`}
          </section>

          <section class="panel" id="accounts">
            <div class="panel__head"><h2>${t(ctx, 'cashout.dash.accountsTitle', null, 'Cash-out accounts')}</h2><span>${accounts.length}</span></div>
            ${accounts.length ? html`<div class="account-list">
              ${accounts.map((account) => html`<article class="account-card ${account.is_default ? 'is-default' : ''}">
                <div class="account-card__head">
                  <div>
                    <strong>${payoutMethodLabel(account.method, ctx)}</strong>
                    <span class="muted small">${t(ctx, 'cashout.dash.masked', { last4: account.account_last4 }, `ending in ${account.account_last4}`)}</span>
                  </div>
                  <div class="account-card__badges">
                    ${accountStatusBadge(account.status, ctx)}
                    ${account.is_default ? badge(t(ctx, 'cashout.dash.accountDefault', null, 'Default'), 'neutral', '★') : null}
                  </div>
                </div>
                <dl class="data-list data-list--compact">
                  <div><dt>${t(ctx, 'cashout.dash.accountName', null, 'Account holder name')}</dt><dd>${account.account_name || '—'}</dd></div>
                  ${account.bank_name ? html`<div><dt>${t(ctx, 'cashout.dash.bankName', null, 'Bank name')}</dt><dd>${demoPayout(ctx, account, 'bank_name', account.bank_name)}</dd></div>` : null}
                  ${account.branch ? html`<div><dt>${t(ctx, 'cashout.dash.branch', null, 'Branch')}</dt><dd>${demoPayout(ctx, account, 'branch', account.branch)}</dd></div>` : null}
                  <div><dt>${t(ctx, 'cashout.dash.date', null, 'Date')}</dt><dd>${dateShort(account.created_at, ctx)}</dd></div>
                </dl>
                ${account.status === 'rejected' && account.review_note ? html`<p class="small account-card__note">${t(ctx, 'cashout.dash.reviewNote', null, 'Reviewer note')}: ${account.review_note}</p>` : null}
                <div class="button-row">
                  ${!account.is_default && account.status !== 'rejected' ? html`<form method="post" action="/recipient/cashout/accounts/${account.id}/default">${csrfInput(ctx)}<button class="button button--ghost button--small" type="submit">${t(ctx, 'cashout.dash.default', null, 'Make this the default account')}</button></form>` : null}
                  <form method="post" action="/recipient/cashout/accounts/${account.id}/delete">${csrfInput(ctx)}<button class="button button--ghost button--small" type="submit" data-confirm="${t(ctx, 'cashout.dash.deleteConfirm', null, 'Delete this cash-out account?')}">${t(ctx, 'cashout.dash.deleteAccount', null, 'Delete account')}</button></form>
                </div>
              </article>`)}
            </div>` : emptyState({
              title: t(ctx, 'cashout.dash.noAccounts', null, 'No cash-out account yet.'),
              body: t(ctx, 'cashout.dash.addFirst', null, 'Add a cash-out account first.'),
            })}
          </section>

          <section class="panel">
            <div class="panel__head"><h2>${t(ctx, 'cashout.dash.addAccount', null, 'Add a cash-out account')}</h2></div>
            <form method="post" action="/recipient/cashout/accounts" class="stack-form">
              ${csrfInput(ctx)}
              <div class="field">
                <label for="method">${t(ctx, 'cashout.dash.method', null, 'Cash-out method')}</label>
                <select id="method" name="method" required>${payoutMethodOptions(ctx, 'qcard')}</select>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="account_name">${t(ctx, 'cashout.dash.accountName', null, 'Account holder name')}</label>
                  <input id="account_name" name="account_name" autocomplete="name" maxlength="120" required>
                </div>
                <div class="field">
                  <label for="account_number">${t(ctx, 'cashout.dash.accountNumber', null, 'Card or account number')}</label>
                  <input id="account_number" name="account_number" inputmode="numeric" autocomplete="off" dir="ltr" maxlength="64" required>
                  <p class="field-hint">${t(ctx, 'cashout.dash.security', null, 'Encrypted at rest. Only the last four digits are displayed.')}</p>
                </div>
              </div>
              <div class="form-row">
                <div class="field">
                  <label for="bank_name">${t(ctx, 'cashout.dash.bankName', null, 'Bank name')}</label>
                  <input id="bank_name" name="bank_name" maxlength="120" placeholder="${t(ctx, 'cashout.public.bankTitle', null, 'Any Iraqi bank')}">
                </div>
                <div class="field">
                  <label for="branch">${t(ctx, 'cashout.dash.branch', null, 'Branch (optional)')}</label>
                  <input id="branch" name="branch" maxlength="120">
                </div>
              </div>
              <div class="field">
                <label for="phone">${t(ctx, 'cashout.dash.phone', null, 'Linked phone (optional)')}</label>
                <input id="phone" name="phone" type="tel" autocomplete="tel" dir="ltr" maxlength="40" placeholder="+964 555 010 0000">
              </div>
              ${checkbox('is_default', 'yes', t(ctx, 'cashout.dash.default', null, 'Make this the default account'), { checked: accounts.length === 0 })}
              <button class="button button--primary" type="submit">${t(ctx, 'cashout.dash.saveAccount', null, 'Save cash-out account')}</button>
            </form>
          </section>
        </div>

        <aside class="cashout-side">
          <section class="panel panel--warm">
            <div class="panel__head"><h2>${t(ctx, 'cashout.dash.requestTitle', null, 'Request a cash-out')}</h2></div>
            ${canRequest ? html`<form method="post" action="/recipient/cashout" class="stack-form">
              ${csrfInput(ctx)}
              <div class="field">
                <label for="account_id">${t(ctx, 'cashout.dash.selectAccount', null, 'Choose a cash-out account')}</label>
                <select id="account_id" name="account_id" required>
                  ${usableAccounts.map((account) => html`<option value="${account.id}" ${defaultAccount && account.id === defaultAccount.id ? raw('selected') : null}>${payoutMethodLabel(account.method, ctx)} · ${t(ctx, 'cashout.dash.masked', { last4: account.account_last4 }, `ending in ${account.account_last4}`)}</option>`)}
                </select>
              </div>
              <div class="field amount-field">
                <label for="amount">${t(ctx, 'cashout.dash.amount', null, 'Amount (USD)')}</label>
                <div class="amount-input"><span>$</span><input id="amount" name="amount" inputmode="decimal" dir="ltr" required value="${(available / 100).toFixed(2)}"></div>
                <p class="field-hint">${t(ctx, 'cashout.dash.max', { amount: money(available) }, `Maximum ${money(available)}`)}</p>
              </div>
              <div class="field">
                <label for="note">${t(ctx, 'cashout.dash.note', null, 'Note (optional)')}</label>
                <textarea id="note" name="note" rows="3" maxlength="500"></textarea>
              </div>
              ${checkbox('confirm', 'yes', t(ctx, 'cashout.dash.confirm', null, 'I confirm the account details are correct and that I own this account.'), { required: true })}
              <button class="button button--primary button--block" type="submit">${t(ctx, 'cashout.dash.request', null, 'Request cash-out')}</button>
            </form>` : html`<p class="small">${usableAccounts.length === 0
              ? t(ctx, 'cashout.dash.addFirst', null, 'Add a cash-out account first.')
              : t(ctx, 'cashout.dash.noneAvailable', null, 'No cash-out balance is available yet.')}</p>
              ${available > 0 && available < 1000 ? html`<p class="small muted">${t(ctx, 'cashout.dash.min', { min: money(1000) }, 'The minimum cash-out is $10.00.')}</p>` : null}`}
          </section>

          <section class="panel">
            <div class="panel__head"><h2>${t(ctx, 'cashout.dash.security', null, 'Keep it safe')}</h2></div>
            <ul class="cross-list">
              <li>${t(ctx, 'dash.recipient.safety1', null, 'Never pay a fee to receive help.')}</li>
              <li>${t(ctx, 'dash.recipient.safety2', null, 'Never share a one-time code or password.')}</li>
              <li>${t(ctx, 'dash.recipient.safety3', null, 'ClearPath will not ask for gift cards or crypto.')}</li>
              <li>${t(ctx, 'dash.recipient.safety4', null, 'Report anyone who asks to move the conversation off-platform.')}</li>
            </ul>
            <a class="text-link" href="/safety">${t(ctx, 'dash.recipient.safetyLink', null, 'Safety guide')}</a>
          </section>
        </aside>
      </div>

      <section class="panel">
        <div class="panel__head"><h2>${t(ctx, 'cashout.dash.history', null, 'Cash-out history')}</h2><span>${cashouts.length}</span></div>
        ${cashouts.length ? html`<div class="table-wrap">
          <table class="data-table">
            <thead><tr>
              <th>${t(ctx, 'cashout.dash.cashoutCode', null, 'Cash-out code')}</th>
              <th>${t(ctx, 'cashout.dash.methodCol', null, 'Method')}</th>
              <th>${t(ctx, 'cashout.dash.amountCol', null, 'Amount')}</th>
              <th>${t(ctx, 'cashout.dash.status', null, 'Status')}</th>
              <th>${t(ctx, 'cashout.dash.date', null, 'Date')}</th>
              <th>${t(ctx, 'cashout.dash.reference', null, 'Reference')}</th>
              <th><span class="sr-only">${t(ctx, 'cashout.dash.cancel', null, 'Cancel request')}</span></th>
            </tr></thead>
            <tbody>
              ${cashouts.map((co) => html`<tr>
                <td><code>${co.public_code}</code>${co.case_code ? html`<span class="table-sub">${co.case_code}</span>` : null}</td>
                <td>${payoutMethodLabel(co.method, ctx)}<span class="table-sub">${t(ctx, 'cashout.dash.masked', { last4: co.account_last4 }, `ending in ${co.account_last4}`)}</span></td>
                <td>${money(co.amount_cents)}</td>
                <td>${cashoutStatusPill(co.status, ctx)}${co.review_note ? html`<span class="table-sub">${co.review_note}</span>` : null}</td>
                <td>${dateShort(co.created_at, ctx)}</td>
                <td><code>${co.reference || '—'}</code></td>
                <td>${['requested', 'approved'].includes(co.status) ? html`<form method="post" action="/recipient/cashout/${co.public_code}/cancel">${csrfInput(ctx)}<button class="button button--ghost button--small" type="submit">${t(ctx, 'cashout.dash.cancel', null, 'Cancel request')}</button></form>` : null}</td>
              </tr>`)}
            </tbody>
          </table>
        </div>` : emptyState({
          title: t(ctx, 'cashout.dash.noHistory', null, 'No cash-outs yet.'),
          body: t(ctx, 'cashout.dash.noHistoryBody', null, 'Cash-out requests will appear here after you send one.'),
        })}
      </section>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'cashout.dash.eyebrow', null, 'Cash out'), body, wide: true });
}

function reviewCashouts(ctx, { accounts, cashouts }) {
  const body = html`
    <div class="container">
      ${pageIntro({
        eyebrow: t(ctx, 'review.cashout.eyebrow', null, 'Trust & safety console'),
        title: t(ctx, 'review.cashout.title', null, 'Cash-out review'),
        lead: t(ctx, 'review.cashout.lead', null, 'Verify payout accounts before approving transfers. Account numbers are shown only here and every decision is written to the audit log.'),
        actions: html`<a class="button button--ghost button--small" href="/review">${t(ctx, 'review.cashout.back', null, 'Back to review queue')}</a>`,
      })}

      <section class="panel" id="accounts">
        <div class="panel__head"><h2>${t(ctx, 'review.cashout.accountsTitle', null, 'Payout accounts awaiting verification')}</h2><span>${t(ctx, 'common.shown', { count: accounts.length }, `${accounts.length} shown`)}</span></div>
        ${accounts.length ? html`<div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>${t(ctx, 'review.cashout.thRecipient', null, 'Recipient')}</th><th>${t(ctx, 'review.cashout.thMethod', null, 'Method')}</th><th>${t(ctx, 'review.cashout.thAccount', null, 'Account')}</th><th>${t(ctx, 'review.cashout.thBank', null, 'Bank')}</th><th>${t(ctx, 'review.cashout.thSubmitted', null, 'Submitted')}</th><th>${t(ctx, 'review.cashout.thDecision', null, 'Decision')}</th></tr></thead>
            <tbody>
              ${accounts.map((account) => html`<tr>
                <td>${demoHandle(ctx, account.handle)}</td>
                <td>${payoutMethodLabel(account.method, ctx)}</td>
                <td>${account.account_name || '—'}<span class="table-sub"><code>${account.account_number || '—'}</code></span>${account.phone ? html`<span class="table-sub">${account.phone}</span>` : null}</td>
                <td>${account.bank_name ? demoPayout(ctx, account, 'bank_name', account.bank_name) : '—'}${account.branch ? html`<span class="table-sub">${demoPayout(ctx, account, 'branch', account.branch)}</span>` : null}</td>
                <td>${dateShort(account.created_at, ctx)}</td>
                <td>
                  <form method="post" action="/review/payout-accounts/${account.id}" class="stack-form stack-form--tight">
                    ${csrfInput(ctx)}
                    <div class="field"><label class="sr-only" for="note-${account.id}">${t(ctx, 'review.cashout.note', null, 'Reviewer note')}</label><input id="note-${account.id}" name="review_note" maxlength="1000" placeholder="${t(ctx, 'review.cashout.notePlaceholder', null, 'Note (required to reject)')}"></div>
                    <div class="button-row">
                      <button class="button button--primary button--small" type="submit" name="decision" value="approve">${t(ctx, 'review.cashout.verify', null, 'Verify')}</button>
                      <button class="button button--ghost button--small" type="submit" name="decision" value="reject">${t(ctx, 'review.cashout.reject', null, 'Reject')}</button>
                    </div>
                  </form>
                </td>
              </tr>`)}
            </tbody>
          </table>
        </div>` : html`<p class="muted">${t(ctx, 'review.cashout.noAccounts', null, 'No payout accounts awaiting verification.')}</p>`}
      </section>

      <section class="panel" id="cashouts">
        <div class="panel__head"><h2>${t(ctx, 'review.cashout.requestsTitle', null, 'Cash-out requests')}</h2><span>${t(ctx, 'common.shown', { count: cashouts.length }, `${cashouts.length} shown`)}</span></div>
        ${cashouts.length ? html`<div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>${t(ctx, 'review.cashout.thCode', null, 'Code')}</th><th>${t(ctx, 'review.cashout.thRecipient', null, 'Recipient')}</th><th>${t(ctx, 'review.cashout.thCase', null, 'Case')}</th><th>${t(ctx, 'review.cashout.thMethod', null, 'Method')}</th><th>${t(ctx, 'review.cashout.thAmount', null, 'Amount')}</th><th>${t(ctx, 'review.cashout.thStatus', null, 'Status')}</th><th>${t(ctx, 'review.cashout.thSubmitted', null, 'Submitted')}</th><th>${t(ctx, 'review.cashout.thDecision', null, 'Decision')}</th></tr></thead>
            <tbody>
              ${cashouts.map((co) => html`<tr>
                <td><code>${co.public_code}</code><span class="table-sub">${co.reference || '—'}</span></td>
                <td>${demoHandle(ctx, co.handle)}</td>
                <td>${co.case_code || '—'}</td>
                <td>${payoutMethodLabel(co.method, ctx)}<span class="table-sub">${t(ctx, 'cashout.dash.masked', { last4: co.account_last4 }, `ending in ${co.account_last4}`)}</span></td>
                <td>${money(co.amount_cents)}</td>
                <td>${cashoutStatusPill(co.status, ctx)}${co.review_note ? html`<span class="table-sub">${co.review_note}</span>` : null}</td>
                <td>${dateShort(co.created_at, ctx)}</td>
                <td>
                  <form method="post" action="/review/cashouts/${co.public_code}" class="stack-form stack-form--tight">
                    ${csrfInput(ctx)}
                    <div class="field"><label class="sr-only" for="conote-${co.public_code}">${t(ctx, 'review.cashout.note', null, 'Reviewer note')}</label><input id="conote-${co.public_code}" name="review_note" maxlength="1000" placeholder="${t(ctx, 'review.cashout.notePlaceholder', null, 'Note (required to reject)')}"></div>
                    <div class="button-row">
                      ${co.status === 'requested' ? html`<button class="button button--primary button--small" type="submit" name="decision" value="approve">${t(ctx, 'review.cashout.approve', null, 'Approve')}</button>` : null}
                      ${co.status === 'approved' ? html`<button class="button button--primary button--small" type="submit" name="decision" value="paid" data-confirm="${t(ctx, 'review.cashout.markPaidConfirm', null, 'Mark this cash-out as paid? This releases held pledges for the recipient.')}">${t(ctx, 'review.cashout.markPaid', null, 'Mark paid')}</button>` : null}
                      <button class="button button--ghost button--small" type="submit" name="decision" value="reject">${t(ctx, 'review.cashout.reject', null, 'Reject')}</button>
                    </div>
                  </form>
                </td>
              </tr>`)}
            </tbody>
          </table>
        </div>` : html`<p class="muted">${t(ctx, 'review.cashout.noRequests', null, 'No cash-out requests waiting.')}</p>`}
        <p class="small muted">${t(ctx, 'review.cashout.prototypeNote', null, 'Marking a request paid in this prototype only changes database status. It does not move real money. Production requires a contracted payout provider for Q Card, First Iraqi Bank, or other Iraqi banks.')}</p>
      </section>
    </div>
  `;
  return layout(ctx, { title: t(ctx, 'review.cashout.title', null, 'Cash-out review'), body, wide: true });
}

module.exports = {
  landing,
  casesIndex,
  caseDetail,
  login,
  register,
  verifyCenter,
  recipientDashboard,
  caseForm,
  recipientCase,
  donorDashboard,
  pledgePage,
  receiptPage,
  reviewIndex,
  reviewCase,
  reviewIdentity,
  cashoutPublic,
  cashoutDashboard,
  reviewCashouts,
  settings,
  privacyPage,
  termsPage,
  safetyPage,
  notFound,
  errorPage,
  forbidden,
};
