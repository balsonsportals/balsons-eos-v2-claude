# BALSONS EOS V2 - Enterprise Operating System (version 2.5.0)

Status 23 Dec 2026: all seven portals and Admin run in TEST; the one-pass TEST script is passed. The code is ready for PROD but
**PROD needs management's separate written approval**; the steps are in [docs/PROD-RELEASE.md](docs/PROD-RELEASE.md). v1.0 is untouched.
Management approval to start: 19 Dec 2026 (decision G1). GitHub account: balsonsportals@gmail.com (P11, part).

## What is here

| Area | File | Does |
| --- | --- | --- |
| Config | `src/00_Config.js` | Approved settings only: BHLS prefix, project/site JTRWF, 6-digit PIN, 5 tries / 15 min lock, 12 h session, 30 min idle, 30-day backups, ID registry (R2), sheet schemas |
| Crypto | `src/01_Util.js` | SHA-256, HMAC, PBKDF2-HMAC-SHA256 in plain JavaScript (identical in Google and Node; checked against Node crypto) |
| Platform | `src/02_Platform.js` | The only place that touches Google services; TEST-only guard |
| Store | `src/03_Store.js` | Sheets store and memory store; plain-text cells; no delete operation anywhere |
| Audit | `src/04_Audit.js` | Append-only, hash-chained log; secrets redacted |
| Numbering | `src/05_Numbering.js` | `BHLS-EMP-0001`, `BHLS-GT-IN-0001`; independent continuous series; never reset; gaps explained |
| RBAC | `src/06_Rbac.js` | Deny by default; Admin can never hold an approval |
| Auth | `src/07_Auth.js` | User ID + PIN, PBKDF2 with salt and pepper, lock-out, one session per user, idle time-out |
| Data | `src/08_Data.js` | Records with ref + ULID + row version, idempotency keys, half-save recovery state |
| Events / Recon | `src/09_Events.js` | Events with ack/retry/dead-letter; automatic reconciliation checks and exceptions |
| API | `src/10_Api.js` | One entry point, fixed envelope, no stack traces |
| Setup & jobs | `src/11_Setup.js` | Idempotent bootstrap, triggers (events 5 min, reconciliation hourly, backup nightly), self-test job |
| Self-test | `src/12_GoogleTests.js` | The same scenario runs inside Google against a scratch workbook after each deployment |

## Tests

```
npm test            # 46 offline tests, no network, about 2 seconds
npm run check       # secret / old-numbering policy check, then the tests
```

## Zero-manual automation (TEST)

After the one-time setup below, nothing is done by hand: every push is tested; a push to `test` is deployed to TEST, the system
bootstraps itself (workbook, pepper, first Admin, triggers) and runs its own in-Google self-test; a nightly job re-checks health.
`main` runs tests only. A push to `prod` deploys PROD only with the written-approval reference and the owner's Approve click
(see docs/PROD-RELEASE.md).

One-time, cannot be automated by anyone but the account owner (three approvals, about ten minutes):
1. `npx @google/clasp login` as balsonsportals@gmail.com, and switch ON the Apps Script API at https://script.google.com/home/usersettings.
2. `gh auth login` as balsonsportals@gmail.com.
3. `node scripts/setup-once.mjs` creates the private repository, the TEST Apps Script project and the pipeline secrets.
   Then open the TEST web app link once and approve the script permissions (Google requires a person to do this once).

The first Admin's temporary PIN is e-mailed once to balsonsportals@gmail.com by the bootstrap; it must be changed at first sign-in.

## Decisions to confirm (marked D in the pack)

- D1 First-Admin PIN delivery by one e-mail to the owner mailbox. Other users get their first PIN typed once by the Admin, who never sees it again.
- D2 PBKDF2 iteration count (60,000 now): set after the timing check in TEST.
- D3 Foundation record-state transitions (`TRANSITIONS` in `src/08_Data.js`); each portal phase confirms its own before it is built.
- D4 Public endpoints: only `system.health` (read-only) and `system.bootstrap` (once a minute, idempotent, returns no secret).

## Not in this build

React shell and login screen (wait for approval of the first designs, P28), Cloudflare Pages (account not yet named), any portal screen,
Handover Trace and the Admin Emergency Control (next foundation step, after your review of this one), all payroll, permit and approval rules (still WAITING).
