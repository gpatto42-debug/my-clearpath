'use strict';

const config = require('../config');
const i18n = require('../i18n');
const demoContent = require('../demo-content');
const {
  CATEGORY_MAP,
  STATE_MAP,
  CASE_STATUS,
  IDENTITY_STATUS,
  PAYMENT_STATUS,
  ROLE_LABELS,
} = require('../constants');

const RAW = Symbol('clearpath.raw');

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function render(value) {
  if (value === null || value === undefined || value === false) return '';
  if (Array.isArray(value)) return value.map(render).join('');
  if (value && value[RAW] !== undefined) return value[RAW];
  return esc(value);
}

function raw(value) {
  return { [RAW]: String(value ?? '') };
}

function str(node) {
  return node && node[RAW] !== undefined ? node[RAW] : render(node);
}

/** Auto-escaping tagged template. */
function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) {
    out += render(values[i]) + strings[i + 1];
  }
  return { [RAW]: out };
}

/** Translate for a request context, falling back to English source text. */
function t(ctx, key, vars = null, fallback = null) {
  if (ctx && typeof ctx.t === 'function') return ctx.t(key, vars, fallback);
  return i18n.translate(i18n.DEFAULT_LOCALE, key, vars, fallback);
}

function localeOf(ctx) {
  if (ctx && ctx.localeInfo) return ctx.localeInfo;
  return i18n.localeInfo(ctx && ctx.locale);
}

function paragraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => html`<p>${part.split('\n').map((line, index) => (index ? [html`<br>`, line] : line))}</p>`);
}

function truncate(text, max = 170) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

function money(cents) {
  const value = Number(cents || 0) / 100;
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateShort(iso, ctx = null) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(localeOf(ctx).dateLocale, { month: 'short', day: 'numeric', year: 'numeric' });
}

function dateTime(iso, ctx = null) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(localeOf(ctx).dateLocale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function categoryLabel(key, ctx = null) {
  return t(ctx, `cat.${key}`, null, CATEGORY_MAP[key]?.label || 'Debt');
}

function creditorLabel(key, ctx = null) {
  return t(ctx, `creditor.${key}`, null, key || '—');
}

function stateLabel(key, ctx = null) {
  return t(ctx, `state.${key}`, null, STATE_MAP[key] || key || '—');
}

function caseStatusLabel(status, ctx = null) {
  return t(ctx, `status.${status}`, null, CASE_STATUS[status] || status);
}

function identityLabel(status, ctx = null) {
  return t(ctx, `status.${status}`, null, IDENTITY_STATUS[status] || status);
}

function paymentStatusLabel(status, ctx = null) {
  return t(ctx, `status.${status}`, null, PAYMENT_STATUS[status] || status);
}

function roleLabel(role, ctx = null) {
  return t(ctx, `role.${role}`, null, ROLE_LABELS[role] || 'Member');
}

function progress(raised, goal, extraClass = '', label = null, ctx = null) {
  const percent = goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0;
  const text = label || t(ctx, 'progress.default', null, 'Funding progress');
  return html`<div class="progress ${extraClass}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="${text}">
    <span style="width:${percent}%"></span>
  </div>`;
}

function badge(text, tone = 'neutral', icon = null) {
  return html`<span class="badge badge--${tone}">${icon ? html`<span class="badge__icon" aria-hidden="true">${icon}</span>` : null}${text}</span>`;
}

function verifiedBadge(label = null, ctx = null) {
  return badge(label || t(ctx, 'badge.verified', null, 'Verified'), 'verified', '✓');
}

function urgencyBadge(urgency, ctx = null) {
  return urgency === 'urgent' ? badge(t(ctx, 'card.urgent', null, 'Urgent'), 'urgent', '!') : null;
}

const NOTICE_TONES = {
  account_created: 'success',
  logged_in: 'success',
  logged_out: 'info',
  email_verified: 'success',
  phone_sent: 'info',
  phone_verified: 'success',
  phone_bad: 'error',
  phone_expired: 'error',
  phone_invalid: 'error',
  phone_rate: 'error',
  verify_email_first: 'error',
  verify_phone_first: 'error',
  identity_already: 'info',
  identity_submitted: 'success',
  case_submitted: 'success',
  case_updated: 'success',
  case_approved: 'success',
  case_rejected: 'info',
  payment_ok: 'success',
  payout_released: 'success',
  refunded: 'success',
  report_received: 'success',
  report_invalid: 'error',
  report_resolved: 'success',
  self_pledge: 'error',
  review_locked: 'error',
  review_invalid: 'error',
  review_saved: 'success',
  password_changed: 'success',
  deletion_requested: 'info',
  demo_email_verified: 'info',
  demo_identity_approved: 'info',
  identity_approved: 'success',
  identity_rejected: 'info',
  cashout_requested: 'success',
  cashout_cancelled: 'info',
  cashout_approved: 'success',
  cashout_rejected: 'info',
  cashout_paid: 'success',
  payout_account_saved: 'success',
  payout_account_deleted: 'info',
  payout_account_verified: 'success',
  payout_account_rejected: 'info',
};

const NOTICE_ENGLISH = {
  account_created: 'Account created. Welcome to ClearPath.',
  logged_in: 'You are signed in.',
  logged_out: 'You have been signed out.',
  email_verified: 'Email verified.',
  phone_sent: 'Verification code sent. In the sandbox, the code is shown below.',
  phone_verified: 'Phone verified.',
  phone_bad: 'That code is not correct. Try again.',
  phone_expired: 'That code expired or had too many attempts. Request a new one.',
  phone_invalid: 'Enter a valid mobile number or a 6-digit code.',
  phone_rate: 'Too many code requests. Try again later.',
  verify_email_first: 'Verify your email address before continuing.',
  verify_phone_first: 'Verify your phone number before pledging. You can do that from the verification page.',
  identity_already: 'Your identity is already submitted or verified.',
  identity_submitted: 'Identity documents submitted for review.',
  case_submitted: 'Case submitted for review. Nothing is public until a reviewer approves it.',
  case_updated: 'Case updated and resubmitted for review.',
  case_approved: 'Case approved and published.',
  case_rejected: 'Changes requested. The recipient has been notified.',
  payment_ok: 'Pledge placed. Funds are held until the case is complete.',
  payout_released: 'Funds marked as released to the creditor.',
  refunded: 'Held pledges were refunded.',
  report_received: 'Report received. A reviewer will look into it.',
  report_invalid: 'Choose a report reason before sending.',
  report_resolved: 'Report resolved.',
  self_pledge: 'You cannot pledge to your own case.',
  review_locked: 'That review action is no longer available for this case.',
  review_invalid: 'Choose a decision and complete the required fields.',
  review_saved: 'Review saved.',
  password_changed: 'Password changed. Other sessions were signed out.',
  deletion_requested: 'Deletion request received. Your public listings are closed and your sessions are ended.',
  demo_email_verified: 'Sandbox: email marked verified.',
  demo_identity_approved: 'Sandbox: identity marked verified.',
  identity_approved: 'Identity approved.',
  identity_rejected: 'Identity changes requested.',
  cashout_requested: 'Cash-out request received. A reviewer will check the account and amount.',
  cashout_cancelled: 'Cash-out request cancelled.',
  cashout_approved: 'Cash-out approved. Payment is pending.',
  cashout_rejected: 'Cash-out request rejected.',
  cashout_paid: 'Cash-out marked as paid.',
  payout_account_saved: 'Payout account saved. A reviewer will verify it.',
  payout_account_deleted: 'Payout account removed.',
  payout_account_verified: 'Payout account verified.',
  payout_account_rejected: 'Payout account rejected.',
};

function noticeFor(ctx) {
  if (!ctx.notice || !NOTICE_TONES[ctx.notice]) return null;
  const tone = NOTICE_TONES[ctx.notice];
  const text = t(ctx, `notice.${ctx.notice}`, null, NOTICE_ENGLISH[ctx.notice]);
  const demoCode = /^\d{6}$/.test(String(ctx.demoCode || '')) ? String(ctx.demoCode) : null;
  return html`<div class="notice notice--${tone}" role="status">
    <span>${text}</span>
    ${config.DEMO_MODE && ctx.notice === 'phone_sent' && demoCode ? html`<span class="notice__code">${t(ctx, 'demo.code', null, 'Demo code')}: <strong>${demoCode}</strong></span>` : null}
  </div>`;
}

function brandMark() {
  return html`<span class="brand-mark" aria-hidden="true">
    <svg viewBox="0 0 40 40" fill="none">
      <path d="M7 27.5C7 17.8 14.2 10 24.5 10H33v8.5C33 28.2 25.8 34 15.5 34H7v-6.5Z" fill="currentColor"/>
      <path d="M12 28.5c4.4-7.3 9.7-11.4 16.8-13.4" stroke="var(--paper)" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  </span>`;
}

function navLink(ctx, href, label, activePrefix = null) {
  const active = activePrefix
    ? ctx.path === activePrefix || ctx.path.startsWith(`${activePrefix}/`)
    : ctx.path === href;
  return html`<a class="nav-link ${active ? 'is-active' : ''}" href="${href}" ${active ? raw('aria-current="page"') : null}>${label}</a>`;
}

function navFor(ctx) {
  if (!ctx.user) {
    return html`
      ${navLink(ctx, '/cases', t(ctx, 'nav.donate', null, 'Donate'))}
      ${navLink(ctx, '/cashout', t(ctx, 'nav.cashout', null, 'Cash out'))}
      ${navLink(ctx, '/#how', t(ctx, 'nav.how', null, 'How it works'))}
      ${navLink(ctx, '/safety', t(ctx, 'nav.safety', null, 'Safety'))}
    `;
  }
  if (ctx.user.role === 'recipient') {
    return html`
      ${navLink(ctx, '/recipient', t(ctx, 'nav.dashboard', null, 'Dashboard'))}
      ${navLink(ctx, '/recipient/cashout', t(ctx, 'nav.cashout', null, 'Cash out'))}
      ${navLink(ctx, '/recipient/cases/new', t(ctx, 'nav.postDebt', null, 'Post a debt'))}
      ${navLink(ctx, '/verify', t(ctx, 'nav.verification', null, 'Verification'))}
      ${navLink(ctx, '/cases', t(ctx, 'nav.browse', null, 'Browse cases'))}
    `;
  }
  if (ctx.user.role === 'donor') {
    return html`
      ${navLink(ctx, '/donor', t(ctx, 'nav.dashboard', null, 'Dashboard'))}
      ${navLink(ctx, '/cases', t(ctx, 'nav.browse', null, 'Browse cases'))}
      ${navLink(ctx, '/cashout', t(ctx, 'nav.cashout', null, 'Cash out'))}
      ${navLink(ctx, '/safety', t(ctx, 'nav.safety', null, 'Safety'))}
    `;
  }
  return html`
    ${navLink(ctx, '/review', t(ctx, 'nav.review', null, 'Review queue'))}
    ${navLink(ctx, '/review/cashouts', t(ctx, 'nav.cashouts', null, 'Cash-outs'))}
    ${navLink(ctx, '/cases', t(ctx, 'nav.browse', null, 'Browse cases'))}
    ${navLink(ctx, '/safety', t(ctx, 'nav.safety', null, 'Safety'))}
  `;
}

function returnPath(ctx) {
  const params = new URLSearchParams(ctx.url.search || '');
  params.delete('lang');
  const search = params.toString();
  return `${ctx.path}${search ? `?${search}` : ''}`;
}

function languageSwitcher(ctx) {
  const current = localeOf(ctx);
  const next = returnPath(ctx);
  return html`<nav class="lang-switch" aria-label="${t(ctx, 'lang.label', null, 'Language')}">
    ${i18n.LOCALES.map((locale) => html`<a
      class="lang-switch__link ${locale.code === current.code ? 'is-active' : ''}"
      href="/language/${locale.code}?next=${encodeURIComponent(next)}"
      hreflang="${locale.htmlLang}"
      lang="${locale.htmlLang}"
      title="${locale.label}"
      aria-label="${locale.label}"
      ${locale.code === current.code ? raw('aria-current="true"') : null}
    ><span class="lang-switch__short">${locale.short}</span><span class="lang-switch__full">${locale.label}</span></a>`)}
  </nav>`;
}

/** Client-side messages, serialized for public/app.js. English is the fallback. */
function clientMessages(ctx) {
  return JSON.stringify({
    'client.file.tooLarge': t(ctx, 'client.file.tooLarge', null, 'That file is {size} MB. The limit is {limit} MB.'),
    'client.file.type': t(ctx, 'client.file.type', null, 'Choose a PDF, JPG, or PNG file.'),
    'client.file.attached': t(ctx, 'client.file.attached', null, '{name} · {kb} KB attached. It will be encrypted before storage.'),
    'client.file.readError': t(ctx, 'client.file.readError', null, 'That file could not be read. Try another file.'),
    'client.chars': t(ctx, 'client.chars', null, '{count} / {max} characters'),
    'client.card.enterNumber': t(ctx, 'client.card.enterNumber', null, 'Enter a demo card number.'),
    'client.card.invalid': t(ctx, 'client.card.invalid', null, 'That demo card number is not valid. Use 4242 4242 4242 4242.'),
    'client.card.amex15': t(ctx, 'client.card.amex15', null, 'American Express test numbers must have 15 digits.'),
    'client.card.16': t(ctx, 'client.card.16', null, 'That card number must have 16 digits.'),
    'client.card.expiryFormat': t(ctx, 'client.card.expiryFormat', null, 'Enter the expiry as MM/YY.'),
    'client.card.expiryMonth': t(ctx, 'client.card.expiryMonth', null, 'Enter a valid expiry month.'),
    'client.card.expired': t(ctx, 'client.card.expired', null, 'That demo card is expired.'),
    'client.card.cvc': t(ctx, 'client.card.cvc', null, 'Enter a 3- or 4-digit CVC.'),
    'client.card.tokenized': t(ctx, 'client.card.tokenized', null, 'Payment method tokenized in your browser. Card details were not sent to ClearPath.'),
    'client.card.holding': t(ctx, 'client.card.holding', null, 'Holding your pledge…'),
    'client.card.digits': t(ctx, 'client.card.digits', null, '{brand} · {count} digits'),
    'client.confirmForm': t(ctx, 'client.confirmForm', null, 'This action cannot be undone. Continue?'),
    'client.pledge.enterAmount': t(ctx, 'client.pledge.enterAmount', null, 'Enter a pledge amount.'),
    'client.pledge.min': t(ctx, 'client.pledge.min', null, 'The minimum pledge is {amount}.'),
    'client.pledge.remaining': t(ctx, 'client.pledge.remaining', null, 'Only {amount} remains on this case.'),
    'client.pledge.max': t(ctx, 'client.pledge.max', null, 'A single pledge cannot exceed $10,000.'),
  });
}

function layout(ctx, { title, description = '', body, wide = false, bare = false }) {
  const locale = localeOf(ctx);
  const brandHome = t(ctx, 'brand.home', null, 'ClearPath home');
  const fullTitle = title ? `${title} · ClearPath` : t(ctx, 'layout.defaultTitle', null, 'ClearPath — Debt relief with dignity');
  const notice = noticeFor(ctx);
  const defaultDescription = t(
    ctx,
    'landing.lead',
    null,
    'ClearPath connects verified people facing consumer debt with supporters who want to help — without exposing anyone’s identity.'
  );
  return html`<!doctype html>
<html lang="${locale.htmlLang}" dir="${locale.dir}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${fullTitle}</title>
  <meta name="description" content="${description || defaultDescription}">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#f6f3ec">
  <link rel="stylesheet" href="/assets/styles.css">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <script src="/assets/app.js" defer></script>
</head>
<body class="${bare ? 'is-bare' : ''}" data-client-i18n="${clientMessages(ctx)}">
  <a class="skip-link" href="#main">${t(ctx, 'skip', null, 'Skip to content')}</a>
  ${config.DEMO_MODE ? html`<div class="demo-ribbon">
    <div class="container demo-ribbon__inner">
      <span><strong>${t(ctx, 'demo.ribbon', null, 'Sandbox demo — no real money moves and no real documents should be uploaded.')}</strong></span>
      <a href="/safety#demo">${t(ctx, 'demo.link', null, 'What this means')}</a>
    </div>
  </div>` : null}
  <header class="site-header">
    <div class="container header-inner">
      <a class="brand" href="/" aria-label="${brandHome}">
        ${brandMark()}
        <span class="brand-name">Clear<span>Path</span></span>
      </a>
      <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav" data-nav-toggle>
        <span></span><span></span><span></span>
        <span class="sr-only">${t(ctx, 'nav.menu', null, 'Menu')}</span>
      </button>
      <nav class="site-nav" id="site-nav" aria-label="${t(ctx, 'aria.primary', null, 'Primary')}">
        <div class="site-nav__links">${navFor(ctx)}</div>
        <div class="site-nav__actions">
          ${languageSwitcher(ctx)}
          ${ctx.user ? html`
            <span class="user-chip" title="${roleLabel(ctx.user.role, ctx)}">${demoContent.handle(ctx.locale, ctx.user.handle)}</span>
            <a class="nav-link" href="/settings">${t(ctx, 'nav.settings', null, 'Settings')}</a>
            <form method="post" action="/logout" class="inline-form">
              <input type="hidden" name="_csrf" value="${ctx.csrf}">
              <button type="submit" class="link-button">${t(ctx, 'nav.logout', null, 'Log out')}</button>
            </form>
          ` : html`
            <a class="nav-link" href="/login">${t(ctx, 'nav.login', null, 'Log in')}</a>
            <a class="button button--small button--primary" href="/register">${t(ctx, 'nav.join', null, 'Join ClearPath')}</a>
          `}
        </div>
      </nav>
    </div>
  </header>
  <main id="main" class="${wide ? 'main main--wide' : 'main'}">
    ${notice}
    ${body}
  </main>
  <footer class="site-footer">
    <div class="container footer-grid">
      <div class="footer-brand">
        <a class="brand" href="/" aria-label="${brandHome}">${brandMark()}<span class="brand-name">Clear<span>Path</span></span></a>
        <p>${t(ctx, 'footer.tagline', null, 'Privacy-first help with consumer debt. Verified need. Protected payments. No public identities.')}</p>
      </div>
      <div>
        <h2 class="footer-heading">${t(ctx, 'footer.platform', null, 'Platform')}</h2>
        <ul class="footer-links">
          <li><a href="/cases">${t(ctx, 'footer.browse', null, 'Browse verified cases')}</a></li>
          <li><a href="/register?role=recipient">${t(ctx, 'footer.getHelp', null, 'Get help')}</a></li>
          <li><a href="/register?role=donor">${t(ctx, 'footer.support', null, 'Support a case')}</a></li>
          <li><a href="/cashout">${t(ctx, 'footer.cashout', null, 'Cash out')}</a></li>
          <li><a href="/#how">${t(ctx, 'footer.how', null, 'How it works')}</a></li>
        </ul>
      </div>
      <div>
        <h2 class="footer-heading">${t(ctx, 'footer.trust', null, 'Trust')}</h2>
        <ul class="footer-links">
          <li><a href="/safety">${t(ctx, 'footer.safety', null, 'Safety & fraud')}</a></li>
          <li><a href="/legal/privacy">${t(ctx, 'footer.privacy', null, 'Privacy notice')}</a></li>
          <li><a href="/legal/terms">${t(ctx, 'footer.terms', null, 'Terms')}</a></li>
          <li><a href="/settings">${t(ctx, 'footer.data', null, 'Your data')}</a></li>
        </ul>
      </div>
    </div>
    <div class="container footer-bottom">
      <p>${t(ctx, 'footer.legal', { year: new Date().getFullYear() }, `© ${new Date().getFullYear()} ClearPath. A demonstration prototype — not a bank, lender, or money transmitter.`)}</p>
      <p class="footer-note">${t(ctx, 'footer.crisis', null, 'If you are in immediate danger, call 911. For crisis support in the U.S., call or text 988.')}</p>
      <nav class="footer-lang" aria-label="${t(ctx, 'lang.label', null, 'Language')}">
        <span>${t(ctx, 'lang.label', null, 'Language')}:</span>
        ${i18n.LOCALES.map((locale) => html`<a
          href="/language/${locale.code}?next=${encodeURIComponent(returnPath(ctx))}"
          hreflang="${locale.htmlLang}"
          lang="${locale.htmlLang}"
          title="${locale.label}"
          ${locale.code === localeOf(ctx).code ? raw('aria-current="true"') : null}
        >${locale.label}</a>`)}
      </nav>
    </div>
  </footer>
</body>
</html>`;
}

function pageIntro({ eyebrow = null, title, lead = null, actions = null, compact = false }) {
  return html`<header class="page-intro ${compact ? 'page-intro--compact' : ''}">
    <div>
      ${eyebrow ? html`<p class="eyebrow">${eyebrow}</p>` : null}
      <h1>${title}</h1>
      ${lead ? html`<p class="lead">${lead}</p>` : null}
    </div>
    ${actions ? html`<div class="page-intro__actions">${actions}</div>` : null}
  </header>`;
}

function caseCard(ctx, c) {
  const raised = Number(c.raised_cents || 0);
  const goal = Number(c.verified_amount_cents || c.amount_cents || 0);
  const completed = c.status === 'paid';
  return html`<article class="case-card">
    <div class="case-card__top">
      <span class="case-code">${c.public_code}</span>
      ${completed ? badge(t(ctx, 'card.completed', null, 'Completed'), 'complete', '✓') : verifiedBadge(t(ctx, 'card.verified', null, 'Verified'))}
    </div>
    <h3><a href="/cases/${c.public_code}">${t(ctx, 'card.debt', { category: categoryLabel(c.category, ctx) }, `${categoryLabel(c.category, ctx)} debt`)}</a></h3>
    <p class="case-meta">${stateLabel(c.region_state, ctx)}${c.household_size ? ` · ${t(ctx, 'card.household', { count: c.household_size }, `Household of ${c.household_size}`)}` : ''} ${urgencyBadge(c.urgency, ctx)}</p>
    <p class="case-excerpt">${truncate(demoContent.caseField(ctx.locale, c.public_code, 'public_story', c.public_story), 180)}</p>
    <div class="case-funding">
      ${progress(raised, goal, '', t(ctx, 'progress.default', null, 'Funding progress'))}
      <div class="case-funding__row">
        <span><strong>${money(raised)}</strong> ${t(ctx, 'card.pledged', null, 'pledged')}</span>
        <span>${t(ctx, 'card.of', null, 'of')} ${money(goal)}</span>
      </div>
    </div>
    <div class="case-card__footer">
      <a class="text-link" href="/cases/${c.public_code}">${t(ctx, 'card.viewCase', null, 'View case')} <span aria-hidden="true">→</span></a>
      ${completed ? html`<span class="muted small">${t(ctx, 'card.paidCreditor', null, 'Paid to creditor')}</span>` : html`<span class="muted small">${t(ctx, 'card.toGo', { percent: Math.max(0, Math.round(((goal - raised) / goal) * 100)) }, `${Math.max(0, Math.round(((goal - raised) / goal) * 100))}% to go`)}</span>`}
    </div>
  </article>`;
}

function emptyState({ title, body, action = null }) {
  return html`<div class="empty-state">
    <div class="empty-state__mark" aria-hidden="true">◌</div>
    <h3>${title}</h3>
    <p>${body}</p>
    ${action || null}
  </div>`;
}

function errorBox(message, ctx = null) {
  if (!message) return null;
  const text = ctx ? i18n.translateServer(ctx.locale, message) : message;
  return html`<div class="notice notice--error" role="alert"><span>${text}</span></div>`;
}

function statusPill(status, label = null, ctx = null) {
  const tone = ['verified', 'paid', 'released', 'approved', 'active'].includes(status)
    ? 'verified'
    : ['rejected', 'failed', 'closed', 'cancelled'].includes(status)
      ? 'danger'
      : ['funded', 'held', 'pending', 'submitted', 'under_review', 'requested'].includes(status)
        ? 'pending'
        : 'neutral';
  return badge(label || caseStatusLabel(status, ctx), tone);
}

function checkbox(name, value, label, { checked = false, required = false, hint = null } = {}) {
  return html`<label class="check">
    <input type="checkbox" name="${name}" value="${value}" ${checked ? raw('checked') : null} ${required ? raw('required') : null}>
    <span>${label}${hint ? html`<span class="check__hint">${hint}</span>` : null}</span>
  </label>`;
}

function csrfInput(ctx) {
  return html`<input type="hidden" name="_csrf" value="${ctx.csrf}">`;
}

module.exports = {
  html,
  raw,
  str,
  esc,
  render,
  t,
  localeOf,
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
  brandMark,
  ROLE_LABELS,
};
