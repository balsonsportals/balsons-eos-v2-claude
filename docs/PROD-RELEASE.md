# BALSONS EOS V2 — PROD release pack (version 2.5.0)

Status on 23 Dec 2026: the code is ready for PROD. The owner (MD) approved TEST and PROD on 23 Dec 2026 at 14:53
(reference MD-APPROVAL-2026-12-23). PROD goes live after the live re-check of 2.5.0 in TEST (G2) and the steps in section 3.
The code itself refuses to start in PROD without that approval's reference.

## 1. What must be true before PROD (gates)

| # | Gate | Who | Status |
|---|------|-----|--------|
| G1 | TEST script passed in one pass, sign-off table filled | Owner (MD) | 7 of 8 portals Pass; Payroll payment release to be re-checked live on 2.5.0 |
| G2 | All fixes from the TEST script are in 2.5.0 and re-checked live in TEST | Claude + owner | 2.5.0 delivered; live re-check after push |
| G3 | Payroll figures in section 5 | Owner (MD) | Confirmed 23 Dec 2026 15:37 by the MD on the recommendation, checked against the law in force (section 5) |
| G4 | Written TEST approval | Owner (MD) | Approved 23 Dec 2026 14:53 ("APPROVED EVERYTHING"), subject to the live re-check of 2.5.0 (G2) |
| G5 | Separate written PROD approval | Owner (MD) | Approved 23 Dec 2026 14:53. Reference: **MD-APPROVAL-2026-12-23** (used as PROD_APPROVAL_REF) |

## 2. How TEST and PROD stay separate

- PROD is a **new** Apps Script project with its own Script properties, its own eight workbooks
  ("BALSONS EOS V2 PROD - 00 Admin" … "07 Safety"), its own users and PINs, and its own backups folder. Nothing is copied from TEST.
- v1.0 PROD is not touched.
- The code runs in PROD only when a person sets the Script properties `ENV = PROD` **and** `PROD_APPROVAL_REF = <approval reference>`.
  Without the reference, set-up and every scheduled job stop with `PROD_NOT_APPROVED`.
- The TEST-only tools (reset tool list, reset users) are always refused in PROD.
- The PROD web app build never falls back to the TEST address.
- GitHub deploys PROD only from the `prod` branch, only with the `PROD_APPROVAL_REF` secret set, and only after the owner presses
  **Approve** in GitHub (environment `prod`, owner as required reviewer).

## 3. One-pass PROD steps (after the live re-check of 2.5.0 in TEST)

Owner, on the PC, in `balsons-eos-v2`:

1. **Apps Script:** script.google.com → New project → name it `BALSONS EOS V2 PROD`. Project Settings → copy the Script ID.
   Script properties → add `ENV = PROD` and `PROD_APPROVAL_REF = MD-APPROVAL-2026-12-23`.
2. **GitHub:** Settings → Environments → New environment `prod` → Required reviewers: the owner. Then add these secrets to `prod`:
   - `PROD_CLASP_CREDENTIALS`: the same clasp login as TEST.
   - `PROD_SCRIPT_ID`: from step 1.
   - `PROD_APPROVAL_REF`: `MD-APPROVAL-2026-12-23`.
   - `PROD_WEBAPP_URL`: filled in at step 4.
3. **First deploy:** in PowerShell:
   ```
   git branch -f prod main
   git push origin prod
   ```
   In GitHub Actions press **Approve** on "deploy-prod". The run prints `WEBAPP_URL=https://script.google.com/macros/s/…/exec`.
   - The first run creates the deployment. Add its ID as `PROD_DEPLOYMENT_ID`, so later runs update the same address.
   - The first run also asks Google for permission once. Open the PROD project → Run `doGet` → Allow.
4. Save that address as `PROD_WEBAPP_URL`. Re-run the job: it wakes PROD, creates the eight PROD workbooks and the first Admin,
   and waits for the in-Google self-test (must show **Passed 13**). The first Admin PIN arrives by e-mail once. Change it at first sign-in.
5. **Web app:** Cloudflare → Workers → Create → connect the GitHub repo, branch `prod`, config file `wrangler.prod.jsonc`.
   Set these build variables:
   - `VITE_ENV_LABEL = PROD`
   - `VITE_API_URL = <PROD_WEBAPP_URL>`

   Deploy. The PROD site has no "TEST system" flag.
6. **People and data in PROD:**
   - Admin creates the managers (MGR.GATE … MGR.SAFETY) and Pramod Muley as Payroll Approver.
   - Each person signs in once and sets their own PIN.
   - Store loads the final 264-tool list (quantity 0).
   - HR enters employees. IDs start at BHLS-EMP-0001 and never reset.
7. **PROD check:**
   - Admin dashboard shows version 2.5.0, PROD, and self-test Passed 13.
   - Audit chain is intact.
   - One real gate entry and one store GRN go through.
8. **Rollback:** if PROD misbehaves, Emergency Control pauses the affected portal (nothing is deleted).
   - For code: re-deploy the previous version with `git branch -f prod <previous commit>` and push. That needs the same approval click.
   - Sheet data is backed up every night to "BALSONS EOS V2 PROD Backups" (30 days kept).

## 4. Fixed in 2.5.0 (from the TEST script, 21 Dec 2026)

| Problem found | Fix |
|---|---|
| Saves took 10–25 s; "Lock timeout" errors when two people saved | Sign-in check no longer waits for the save lock; last-seen time written at most once a minute; audit log reads one row, not the whole log; read cache kept after each write; a busy lock answers BUSY and the app retries by itself (nothing is done twice) |
| Lists stale right after a pause, lift or approval | Every sheet write is pushed to Google before the lock is released (this also protects document numbers from being given out twice) |
| After a refused save, pressing Save again made a new number and left a draft | The same draft is corrected and submitted again; no new number |
| Stock had no Adjusted column; challans counted as issues | Columns: Received, Issued, Out on challan, Returned, Adjusted, Available |
| Indent from the below-minimum list had no quantity | Quantity filled in as the shortfall (minimum − available); Purchase can change it |
| Payslip record showed the calculation as raw text | Shown as earnings, deductions and employer tables |
| Session end left the menu on screen | Back to the sign-in page with the reason |
| Pressing the menu item already open did nothing | Opens that page afresh (an open record closes, the list reloads) |
| Self-test time shown in UTC | Shown in IST |
| Roles page said "Admin never holds a financial approval" | Now states P7 (MD) and P2 (Payroll Approver) |
| Warning for a sheet turned into a Google table said "Saving still works" | Now says saves into it fail until it is reverted |
| Background hand-over job could fail when a save held the lock | It waits for its next 5-minute turn instead |

## 5. Payroll figures (confirmed 23 Dec 2026)

These are in one place in the code (`PAYROLL_RULES`, `src/19_Payroll.js`). The MD confirmed them on 23 Dec 2026, after a check
against the rules in force that day. No change to the code was needed.

| Item | Value in the system | Rule in force on 23 Dec 2026 |
|---|---|---|
| Employee PF | 12% of Basic + DA | 12% |
| PF wage ceiling | ₹25,000 | ₹25,000 a month from 17 Sep 2026 (Code on Social Security, Chapter III; S.O. 5109(E), 17 Sep 2026; replaced ₹15,000) |
| Employer EPS | 8.33% of PF wages (up to ₹25,000) | The pension base follows the revised ceiling |
| Employer EPF | 12% − EPS | As before |
| EDLI | 0.5% | As before |
| ESIC employee / employer | 0.75% / 3.25% | Unchanged since 1 Jul 2019 |
| ESIC wage limit | Gross ₹21,000 or less | ₹21,000 a month, carried into the Code by notifications of 20 Nov 2026 |
| Overtime | Not paid (site rule, one 12-hour shift) | Owner's site rule |
| Loss of pay | Monthly rate × paid days ÷ days in month, rounded to the rupee | Owner's rule (P6) |

For BALSONS' accountant to keep an eye on: under the Labour Codes, PF "wages" must be at least half of total pay. If
allowances are more than 50% of pay, the excess counts as wages for PF. Today's test employee is well inside this (Basic + DA
₹15,000 of ₹22,000). The system does not add this back by itself, so set each salary structure with Basic + DA at 50% or more.
If a structure ever needs the add-back, ask for it as a change.

## 6. Not built (not needed for go-live unless management says so)

- Hindi and Odia screen labels.
- Photo and document upload (the ID card prints a "Photo" box to fill by hand).
- Gate offline queue (the Gate needs mobile data or Wi-Fi).
