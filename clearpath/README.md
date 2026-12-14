# ClearPath

ClearPath is a privacy-first prototype for connecting verified people who are behind on consumer debt with supporters who want to pay that debt down directly. It includes registration, recipient identity and debt verification, human-reviewed anonymized listings, tokenized pledge payments held in simulated escrow, and reviewer-controlled release either to a verified creditor or, when the recipient chooses, to the recipient through a simulated cash-out.

The interface is available in English, Arabic, and Sorani Kurdish, with right-to-left layout for Arabic and Kurdish. The app is intentionally dependency-free. It runs on Node.js built-ins (`node:http`, `node:sqlite`, `node:crypto`) and server-rendered HTML.

> **This is a demonstration prototype, not a financial product.** No real money moves, no real identity checks are performed, and no real documents should be uploaded. See [Known limitations](#known-limitations) before considering any production use.

## Requirements

- Node.js **24 or newer** is recommended (the app is tested on Node 24 and uses `node:sqlite`)
- No `npm install` step and no third-party packages

If you are on Node 22.5–23.3, `node:sqlite` may require the `--experimental-sqlite` flag; Node 24 does not.

## Quick start

```bash
cd clearpath
npm start
```

Open <http://127.0.0.1:3000>.

To open the demo from a phone or another device on the same network, bind to all interfaces and use the computer's LAN address. Only do this on a trusted network; the sandbox does not provide TLS.

```bash
HOST=0.0.0.0 node server.js
# then open http://<computer-LAN-IP>:3000
```

The first run creates `data/clearpath.db`, encrypted document storage under `data/uploads/`, and a development-only `.app-secret`. Demo fixtures are seeded automatically when the database is empty.

To run the test suite:

```bash
npm test
```

The tests spawn the server on an ephemeral port with a temporary data directory, so they do not touch your local demo database.

## Demo accounts

These accounts exist only in the seeded sandbox. Never reuse these credentials anywhere else.

| Role | Email | Password |
| --- | --- | --- |
| Supporter | `donor@example.com` | `DonorDemo!234` |
| Recipient | `recipient@example.com` | `RecipientDemo!234` |
| Reviewer | `reviewer@clearpath.local` | `ReviewerDemo!234` |
| Administrator | `admin@clearpath.local` | `AdminDemo!234` |

Additional seeded recipient accounts use the same recipient password:

- `recipient2@example.com`
- `recipient3@example.com`
- `recipient4@example.com`

A recipient with a pending identity review is available at `pending@example.com` / `PendingDemo!234`.

### Suggested walkthrough

1. Sign in as `recipient@example.com` and open **Dashboard** to see private case status and verification state.
2. Sign in as `reviewer@clearpath.local` and open **Review queue** to inspect identity records, private documents, pending cases, reports, and payout controls.
3. Sign in as `donor@example.com`, browse **Cases**, open a verified case, and make a sandbox pledge. Use card number `4242 4242 4242 4242`, any future expiry, and any CVC; the client-side demo tokenizer never submits those values.
4. Return to the reviewer account and release held funds from a fully pledged case.
5. Sign in as `recipient@example.com` and open **Cash out** to add or choose a Q Card, First Iraqi Bank, or other Iraqi bank account and request the available balance. The seeded `CP-5R8T` case is fully funded on the recipient route and has $1,200 available. A reviewer must verify the payout account and approve the request before marking it paid.
6. Use the language switcher in the header to view the site in Arabic (`ar`) or Sorani Kurdish (`ckb`); both render right-to-left.
7. Sign in as `recipient@example.com` and use **Settings & data** to export or request deletion of account data.

## How the flow works

### Recipient

1. Registers with an email and password.
2. Verifies email, then phone. The sandbox shows the phone code in the page notice; production would send it by SMS.
3. Submits legal name, date of birth, state, government ID, and a selfie. These are encrypted and reviewer-only.
4. A reviewer approves the identity match.
5. Posts a debt with private creditor details, a private story for reviewers, and an anonymized public story.
6. Uploads a creditor statement or payoff notice.
7. A reviewer reconciles the statement, sets the verified amount, edits or approves the public story, and publishes the case.
8. When the case is fully pledged, a reviewer releases the held funds to the verified creditor and marks the case paid.

### Supporter

1. Registers and verifies email and phone. Supporters are not asked for identity documents.
2. Browses only verified, human-reviewed listings. Public pages show a case code, debt category, state, household size, verified amount, funding progress, badges, and the approved anonymized story.
3. Pledges through a tokenized payment form. The server receives only a processor reference, card brand, and last four digits.
4. Funds are marked **held** until a reviewer releases them to the creditor. Receipts never identify the recipient.

### Reviewer / administrator

- Reviews pending identities and cases.
- Can view decrypted identity and creditor data and open encrypted documents; every view is audit-logged.
- Approves or rejects identity checks.
- Sets the verified debt amount and publishes the public story.
- Releases held pledges to the creditor or refunds them.
- Verifies recipient payout accounts and approves, rejects, or marks cash-outs paid.
- Resolves reports.
- Administrators use the same reviewer console in this prototype.

### Recipient cash-out (prototype)

A recipient can choose `payout_route = 'recipient'` when posting a debt instead of paying the creditor directly. Once a recipient-route case is fully funded, the recipient can:

1. Add a cash-out account: **Q Card**, **First Iraqi Bank**, or **any Iraqi bank**.
2. Enter the account holder name, card/account number or IBAN, and optional bank, branch, and linked phone. Account details are encrypted at rest and only the last four digits are shown in the UI.
3. Request an amount from the available balance. The minimum is $10 and the maximum is the remaining funded balance.
4. Wait for a reviewer to verify the payout account and approve the request.
5. Receive a simulated payout. Marking the cash-out paid releases the matching held pledges and sets a fully cashed-out case to `paid`.

Cash-out availability is calculated from held or released payments on the recipient's funded/paid cases where `release_destination = 'recipient'`, minus cash-outs already requested, approved, or paid. The existing creditor-direct route remains the default (`payout_route = 'creditor'`) and is unchanged.

**All Q Card, First Iraqi Bank, and Iraqi bank actions are simulated.** No provider API is called and no real money moves. A production launch requires contracts, credentials, compliance review, sanctions screening, and local legal advice.

### Languages and right-to-left layout

The UI ships with English (`en`), Arabic (`ar`), and Sorani Kurdish (`ckb`). English is the source and fallback language. The header and footer language switchers call `/language/:locale?next=...`, store the choice in the `cp_lang` cookie, and render `<html lang="..." dir="rtl">` for Arabic and Kurdish. The stylesheet includes RTL overrides for navigation, forms, tables, progress bars, and directional icons.

Language can also be selected without the switcher:

- `GET /ar`, `/arabic`, `/ku`, `/kurdish`, `/ckb`, or `/en` sets the cookie and redirects home (or to `?next=`).
- Add `?lang=ar` or `?lang=ckb` to any page to render it in that language and remember the choice.

Arabic-Indic (`٠-٩`) and Persian-Indic (`۰-۹`) digits are accepted in amounts, dates, phone numbers, verification codes, household size, account numbers, and payment-card fields, so users can type numbers on an Arabic keyboard.

If Arabic does not appear:

1. Confirm the server is running the current code (`node server.js` after pulling changes) and open <http://127.0.0.1:3000/ar> directly.
2. Use `/?lang=ar` to force Arabic for a single request and refresh the cookie.
3. Clear the `cp_lang` cookie for the site, then choose Arabic again from the header or footer switcher.
4. Cookies must be enabled. The language choice is stored in `cp_lang`; private/incognito windows and strict cookie blockers can drop it between pages.

Translations live in `src/i18n.js` and `src/i18n-extra.js`. The landing page, authentication, dashboards, recipient and reviewer screens, cash-out flows, legal pages (privacy, terms, safety), validation errors, notices, and client-side JavaScript messages are localized. Seeded sandbox fixtures (demo stories, creditors, handles, and payout banks) are localized from `src/demo-content.js` so an Arabic or Kurdish page does not contain English demo prose. User-entered content — names, creditor names, stories, emails, account numbers, and audit identifiers — is displayed as submitted and is not machine-translated.

## Privacy model

Public case queries select only publishable columns. Public pages do **not** expose:

- Legal names, dates of birth, email addresses, or phone numbers
- Creditor names or account numbers
- Private stories
- Uploaded documents
- Reviewer notes
- Internal user IDs, email hashes, or password hashes

Only a human-approved anonymized story is public. Before a case is published, it returns 404 to the public even if someone guesses its code. The review form also blocks public stories containing common identifiers such as email addresses, phone numbers, URLs, SSNs, long account numbers, street addresses, name phrases, and social handles. Reviewers can still edit the story before approval.

Documents are stored as AES-256-GCM encrypted blobs with a SHA-256 integrity check. The database stores encrypted original filenames, MIME type, size, hash, review status, and an opaque storage key. Document downloads are restricted to the owner or a reviewer, and every access is written to the audit log.

## Security architecture

- **Passwords:** `scrypt` with a per-password salt, stored as a versioned parameter string.
- **Sessions:** random 256-bit session tokens; only a SHA-256 hash is stored in SQLite. Sessions expire after seven days and slide forward at most once per day.
- **CSRF:** signed double-submit cookie for anonymous forms, plus a session-bound CSRF token for authenticated forms. All state-changing routes require it.
- **Origin checks:** cross-origin `POST` requests are rejected.
- **Headers:** CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, restrictive permissions policy, COOP/CORP, `no-store` caching on dynamic pages, and HSTS in production.
- **Encryption at rest:** AES-256-GCM for PII and uploaded documents. Keys are derived from `APP_SECRET` using `scrypt` with purpose-specific context.
- **Rate limiting:** in-memory limits for login, registration, phone codes, pledges, and reports. Production should move these to a shared store.
- **Audit log:** authentication events, reviews, document views, case decisions, payment creation, payout, refund, export, and deletion requests are recorded with hashed IPs.
- **Upload validation:** size limits, MIME sniffing from file signatures, and PDF/JPG/PNG-only acceptance.
- **Input handling:** auto-escaping HTML template helper; dynamic values are escaped unless explicitly wrapped in `raw()`. The public-story filter is defense in depth, not a guarantee.
- **Data rights:** password-confirmed JSON export and a deletion-request flow that closes public listings, revokes sessions, and marks the account for retention-based purging.

## Configuration

Copy `.env.example` to `.env` if you want to override defaults. Environment variables already present in the process win.

| Variable | Purpose |
| --- | --- |
| `APP_SECRET` | Required in production. At least 32 random characters. Derives encryption, HMAC, CSRF, and IP-hash keys. |
| `NODE_ENV` | `development` (default) or `production`. |
| `DEMO_MODE` | Development sandbox toggle. Defaults to on outside production and cannot be enabled in production. |
| `HOST` | Bind address. Defaults to `127.0.0.1`. |
| `PORT` | HTTP port. Defaults to `3000`. Use `0` for an ephemeral port. |
| `BASE_URL` | Canonical origin used for origin checks and safe redirects. |
| `CLEARPATH_DATA_DIR` | SQLite database and encrypted upload directory. Defaults to `./data`. |
| `DEFAULT_LOCALE` | Fallback locale for requests without a `cp_lang` cookie. Defaults to `en`; supports `ar` and `ckb`. |
| `ADMIN_EMAIL` | Production bootstrap administrator email. Only used when the database is empty and demo mode is off. |
| `ADMIN_PASSWORD` | Production bootstrap administrator password, 12+ characters. |

Generate a production secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Production refuses to start without `APP_SECRET`. If the database is empty in production, it also requires `ADMIN_EMAIL` and `ADMIN_PASSWORD`; it will not seed demo users.

## Project structure

```text
clearpath/
  server.js                 HTTP server bootstrap and graceful shutdown
  src/
    app.js                  routes, auth, CSRF, uploads, payments, review, settings
    config.js               environment loading and derived keys
    crypto.js               encryption, hashing, tokens, validation helpers
    constants.js            debt categories, creditor types, states, statuses, payout methods
    db.js                   SQLite schema and query helpers
    i18n.js                 English, Arabic, and Sorani Kurdish messages and locale helpers
    seed.js                 fictional demo users, cases, documents, payments, payout accounts
    views/
      base.js               auto-escaping templates, layout, shared components
      pages.js              page markup
  public/
    styles.css              responsive visual design and print styles
    app.js                  mobile nav, uploads, payment tokenization, confirmations
    favicon.svg
  tests/
    app.test.js             integration tests (Node test runner)
  .env.example
  package.json
```

The default data directory is excluded from version control.

## Testing

`tests/app.test.js` starts a real server against a temporary database and covers:

- Public page rendering and security headers
- Public/private case separation and PII non-disclosure
- CSRF rejection, cross-origin rejection, login rate/error behavior, and logout
- Registration validation, email-verification gating, and sandbox verification
- Recipient identity review, case submission, PII blocking, reviewer approval, and XSS escaping
- Pledge idempotency and the absence of PAN/CVC/expiry storage
- Self-pledge prevention, role checks, and private document access control
- Full funding, reviewer payout, and public completion state
- Password-confirmed data export and account scoping
- Language switching, `cp_lang` cookie behavior, and RTL Arabic/Kurdish rendering
- Two-path landing page and the public cash-out explanation
- Cash-out role checks, amount/confirmation validation, and request creation
- Reviewer payout-account verification, cash-out approval, mark-paid transitions, and release of held recipient-route pledges

Run it with:

```bash
npm test
```

## Production and compliance checklist

This repository is a product prototype. Before handling real people or real money, at minimum:

1. **Use a real KYC/identity provider.** Replace the manual ID/selfie review with a compliant vendor, liveness checks, sanctions/PEP screening, and documented exception handling. Do not store raw identity documents longer than necessary.
2. **Use a PCI-compliant payment processor.** Replace the sandbox tokenizer with hosted fields or a processor SDK. Keep the server out of scope for card data, use manual capture or a true escrow/partner arrangement, and reconcile releases and refunds against processor webhooks.
3. **Get legal and regulatory review.** Debt relief, charitable solicitation, money transmission, escrow, tax reporting, and state licensing rules vary. Confirm whether pledges are gifts, loans, or something else, and whether the operator needs licenses or a partner. Recipient cash-out adds Iraqi banking, Q Card, and First Iraqi Bank payout obligations that require local counsel and provider contracts.
4. **Contract real payout providers.** Do not enable cash-out in production until Q Card, First Iraqi Bank, or other Iraqi bank integrations are contracted, credentialed, reconciled, and monitored. Add webhook handling, payout status polling, failure/retry handling, sanctions screening, and accounting controls.
5. **Add real email and SMS delivery.** Registration currently creates an email token but does not send it; phone codes are only shown in demo mode. Use reputable providers, short expirations, and abuse controls.
6. **Harden operations.** Terminate TLS at a trusted proxy, set `NODE_ENV=production`, rotate `APP_SECRET` with a documented key-migration plan, use a managed database, encrypted backups, centralized logs, uptime monitoring, and a shared rate-limit store.
7. **Add account security features.** Password reset, MFA for reviewers/admins, session/device management, breached-password checks, and reviewer least-privilege controls are not implemented.
8. **Add malware scanning and retention jobs.** Uploads are type-checked but not antivirus-scanned. Implement document retention, legal holds, purge jobs, and backup deletion.
9. **Add fraud and abuse operations.** Duplicate-creditor detection exists as a reviewer hint, but production needs velocity checks, device/IP reputation, sanctions screening, report triage SLAs, and law-enforcement escalation procedures.
10. **Complete localization review.** Arabic and Sorani Kurdish copy needs native-speaker review, and the Kurdish dialect should be confirmed with the target community. The legal pages are translated but still need legal review for each market.
11. **Add accessibility review.** The UI is responsive and uses semantic markup, but it has not been audited against WCAG or tested with assistive technology.
12. **Document privacy and security governance.** Publish a real privacy notice, data-processing agreements, retention schedule, incident-response plan, access-review process, and security testing program. Commission a penetration test before launch.

## Known limitations

- **Simulated payments only.** The processor is always `demo`; only `demo_tok_*` references are accepted. No charge, capture, transfer, or refund reaches a real payment network.
- **Simulated cash-out only.** Q Card, First Iraqi Bank, and Iraqi bank payouts are database status changes. No payout API is called, no beneficiary is validated with a bank, and no money moves.
- **Simulated identity review.** There is no real government-ID validation, liveness detection, sanctions screening, or document forensics. The demo shortcut can approve an identity.
- **No email/SMS delivery.** Verification links and phone codes are surfaced only through demo behavior.
- **No password reset or MFA.**
- **SQLite and in-memory rate limits** are appropriate for a single-node demo, not a horizontally scaled service.
- **No antivirus scanning** for uploaded documents.
- **Deletion is a request, not immediate erasure.** The prototype closes listings and revokes sessions; retention and purge automation are not included.
- **The public-story PII filter is heuristic.** Human review remains the primary control.
- **No real escrow or money-transmitter relationship.** The "held", "released", and "paid" states are database statuses, not regulated financial operations.
- **Localization covers interface text, not user content.** All UI chrome, forms, reviewer screens, legal pages, errors, notices, and client-side messages are translated. Names, creditor names, private/public stories, emails, and account numbers are user data and remain as entered (the demo seed is in English). Sorani (`ckb`) is the working Kurdish dialect and needs native review.
- **No admin UI for user/role management** beyond the shared reviewer console.
- **No webhook processing, reconciliation, chargeback handling, or accounting export.**
- **No formal accessibility, browser, load, or penetration testing.**

If you build on ClearPath, keep the privacy boundary explicit: public pages should continue to query only publishable fields, and private identity, creditor, and document data should remain reviewer-only and access-logged.
