# Part 6 — Verification & Eligibility Management

Status: **complete** (30 Nov 2026). Not committed or deployed. The live database is untouched: migration `06_verification_eligibility` is written but not applied (see `docs/PRODUCTION-MIGRATION-PLAN.md`). Part 7 (Team & Squad Management) has not been started.

The brief as received stopped part-way through section 19, so it had no testing section or report format. This report follows the lettered style of Parts 4–5 and covers every section that was received.

## A. Audit (before implementation)

- **Profile verification (existing, kept).** Each athlete has one platform-wide profile, verified once at the sports office desk: identity (DigiLocker, Aadhaar offline, passport, or a manual ID checked against the original), date of birth and profile documents. A desk checklist (`VerificationDecision`) records decisions on items such as identity, age and institution, per athlete across all tournaments.
- **Rules (Part 4).** Criteria (age range on a configured cut-off date, an ID the profile must hold, institution verified in the registry, manual checks) and requirements (documents, forms, declarations, consents) are stored per tournament, published as versions, with an automatic evaluator.
- **Evidence (Part 5).** Registration documents (with a review status), declarations and the "eligibility" approval step, which until now simply meant "profile approved".
- **Gaps:** no per-tournament verification case or checklist; eligibility not separated from verification; institution confirmation only as a Part 5 review step; no re-check when rules change; no appeals, expiry, officer dashboard or reports.
- **Reused, not duplicated:** athlete profile, registrations, document storage, institutions and representatives, permissions, notifications, audit log, scheduled jobs.

## B. Design

- **One verification case per athlete per tournament** (`VerificationCase`, unique on tournament + athlete). It covers all their events there: identity is checked once per tournament, and event-specific rules appear as their own lines.
- **The checklist** (`VerificationRequirement`) is generated from the tournament's **published** settings and the athlete's category and events.
- **Three separate results:**
  - Registration status (Part 5): has the athlete registered?
  - Verification status: has everything been checked?
  - Eligibility: do they meet the rules? Each comes with plain-language reasons.
- **History** (`VerificationReview`) is append-only: automatic results, decisions, responses, rule changes, assignments, confirmations, appeals.
- **Appeals** have their own table (`VerificationAppeal`).
- **Evidence is reused:** the desk's profile decision, registration documents and declarations, institution records. There is no second document store and no second participant record.

## C. Dynamic rules and AIU

- **The checklist contains only:**
  - two platform checks: a submitted registration, and the athlete's identity and profile verified at the desk (an existing platform rule);
  - institution confirmation, when the tournament asks for it;
  - the tournament's own configured criteria and requirements that apply to this athlete's category and events.
- **Not configured means not asked.** A tournament with no criteria gets no age, ID or document lines (tested).
- **AIU:** no AIU rule exists in the code. If a tournament follows AIU rules, the organiser enters them from the applicable rulebook (Part 4: rulebook version, source, confirmation). The platform never claims AIU approval, affiliation or compliance. The Part 4 test that scans the code for hardcoded AIU logic still passes.

## D. Verification case and checklist

- **When cases appear:** a case opens when the athlete has a submitted registration (individual, institution-entered or team) in the tournament.
- **When cases refresh:**
  - registration status changes;
  - document uploads and reviews; declarations;
  - desk decisions on the profile; profile wizard submissions;
  - institution status changes;
  - publishing new settings;
  - officer decisions, institution confirmations, participant responses, appeals;
  - document expiry.
- **Each line records:** requirement, source (system / criterion / requirement), verification method (automatic, document review, official check, institution representative, participant declaration), verifier, mandatory or optional, event, failure handling (block / flag / warn), rule source, the rule as applied, status, a plain-language detail, who decided and when.

## E. Statuses

- **Each requirement:** Not started, Pending, Under review, Verified, Rejected, Needs correction, Ineligible, Exempt, Not applicable, Expired.
- **Verification status of the case:** Not started, Pending, Under review, Verified, Needs correction, Rejected.
- **Eligibility:** Eligible, Pending verification, Ineligible, Needs correction, Exempt, Not applicable.
- **How eligibility is worked out:**
  - Optional lines never block.
  - A failed rule or a rejected officer decision on a mandatory line → **Ineligible**.
  - A document rejected or needing correction, an expired document, or a correction request → **Needs correction**.
  - Anything else not yet verified → **Pending**.
  - Only when every mandatory line is verified, exempt or not applicable → **Eligible**.
  - One pending document never counts as eligible.

## F. Identity and participant verification

- **Identity stays with the existing desk process.** It decides the "identity and athlete profile" line, which follows that decision automatically. Officers can't mark it verified from the case page; they can only exempt the participant, with a reason.
- **Tournament-specific checks** are configured as criteria: an ID such as a student ID checked by an official, a manual check, or documents.
- **Every decision records** the requirement, method, result, reviewer, date and time, comments, evidence (the document ids looked at), and the reason for a rejection or correction.
- **No new personal data is collected.** The athlete's own case page shows only their results and reviewer comments; staff-only notes and reviewer names stay hidden.

## G. Institution verification and confirmation

- **Setting** (Settings → Registration → "Institution confirmation in verification"): mandatory, optional (shown, doesn't block) or not required. If unset, it is mandatory exactly when "Institution confirmation" is a Part 5 review step. Internal tournaments can't require it, and host-university athletes are never asked.
- **Representative workflow** at `/portal/verification`:
  - the athletes linked to the institutions they are approved for, with tournament and Sports ID;
  - confirm, mark "needs correction" or "not our athlete" (a reason is required for both);
  - their confirmation history.
- **Isolation:** another institution's athletes are not found (404). Representatives see only the confirmation line, never private documents.
- **Officers** can record the decision on the institution's behalf, and it's marked as such.
- **Athletes entered by the institution** through its delegation are confirmed automatically.
- **Part 5 link:** a confirmation also completes the institution step of the athlete's registrations.
- **Registry status:** criteria about the institution's registry status (verified, suspended…) are re-evaluated whenever the institution's status changes.

## H. Document verification

- **Where documents live:** the Part 5 registration documents (private storage, served only through the access-checked route, with views audited).
- **Part 6 added:**
  - the status **Needs correction**;
  - an optional **valid until** date set by the reviewer;
  - **Expired**, applied by the scheduled job, which also notifies the athlete once.
- **Review status per document:** not uploaded, uploaded / pending review, verified (accepted), rejected, needs correction, expired.
- **Versions:** every re-upload keeps the earlier file (marked replaced).
- **Decisions on a document line are made on the file itself**, so the registration and verification views always agree.
- **A file sent back** (rejected, needs correction or expired) can be replaced at any time while the registration is live, even after submission.

## I. Age and category

- **Age is calculated on the cut-off date configured for the criterion**, never today's date.
  - Tested: an athlete aged 25 on the cut-off passes a 17–25 rule even though they are older by the tournament.
  - Tested: one aged 27 is refused, and the message names the cut-off date and the age.
- **A date of birth not yet confirmed** from an official document (a manual identity awaiting the desk) goes to **Under review** instead of being trusted.
- **Failure handling follows the rule:** block → Ineligible; flag → Under review; warn → Verified with a warning.
- **No age rule configured:** age isn't checked.
- **Category and gender:** checked when entering an event (Part 5), with the reason shown.

## J. Eligibility determination

- **Reasons are listed for every result.** Examples:
  - "Institution confirms the athlete represents it: Waiting for the institution's representative"
  - "Age 17–25 on 1 July 2026: Does not meet the configured age requirement. Age on 2026-07-01 (configured cut-off): 27; required 17–25."
- **Registration status is never confused with eligibility.** A submitted registration shows "Pending verification" until everything is checked.
- **Part 5's "Eligibility" review step** now reads the case. Registrations waiting on it move on when a **person's** decision completes the eligibility (a desk check, a requirement review, an institution confirmation or an exemption). They never move on because a case was just created at submission: a test caught this and it is fixed.

## K. Workflow

1. **Submission.** The participant registers and uploads what the tournament asks for, and the case opens with its checklist. An age outside the configured range stops submission, because it can't be corrected later. Other gaps, such as an ID the rules ask for, no longer stop submission; verification asks for them as corrections.
2. **Automatic checks:** registration exists, profile verified, age on the cut-off, IDs provided, institution linked and verified, documents uploaded and reviewed, declarations accepted, expiry.
3. **Manual review.** Officers verify, reject, mark ineligible or ask for a correction on each line (comments required unless verifying). They can also assign cases, add staff notes and priority, see the evidence and history, and re-evaluate.
4. **Overrides.** Overruling an automatic result, exempting a line or marking it not applicable needs `verification.override` and a reason. The rule, user and time are recorded, and an audit entry is written.
5. **Corrections.**
   1. The officer marks "Needs correction" and explains why; the participant is notified.
   2. The participant re-uploads the file (or, for an ID asked by the rules, enters it; only those IDs can be changed), then responds.
   3. The line goes back for review.
   4. Earlier files and decisions stay in the history.

## L. Officer dashboard

`/admin/tournaments/[id]/verification`, linked from the tournament dashboard. "Eligibility review" in the staff menu opens `/verification`, which lists the tournaments the user verifies.

- **Tiles (each a filter):** all cases, pending, under review, verified, needs correction, rejected, eligible, ineligible, expired documents, institution confirmation pending.
- **Filters:** event, sport, institution, verification status, eligibility, document status (missing, pending review, rejected or needs correction, expired), assigned officer (me, nobody, someone), case-opened date range, priority, needs reverification.
- **Search:** participant name, Sports ID, registration reference, institution, team name.
- Paginated; CSV export of the current filter.

## M. Case detail

`/admin/tournaments/[id]/verification/[caseId]` shows:
- the participant and profile status (gender, date of birth and type only with `participants.view`), with links to the athlete's desk checks and each registration;
- the overall result with reasons; rules version; reverification banner;
- the checklist with method, rule source, decision and files (open each one);
- per-line review, or the institution decision;
- assign, note and priority, re-evaluate, exempt or lift the exemption;
- appeals (uphold or dismiss) and the full history, showing the rule version per entry.

Each action appears only with its permission.

## N. Rule changes and reverification

When the organiser publishes new settings, every case of the tournament is rebuilt from the new version:
- **New rules** add lines.
- **Changed rules** reset their line for reverification. The history keeps the previous result ("Previous result: Verified by …").
- **Removed rules** become inactive (kept for the record).
- **Unchanged lines** keep their decisions.

**Affected cases** are flagged "needs reverification" with the list of changes. Participants are notified, officers get one notice with the count, and the case records the version applied plus a snapshot of the rules used.

**Nothing is silently invalidated.** An approved registration stays approved (tested); the officer reviews the flagged case.

## O. Appeals

- **Setting:** on or off per tournament (Settings → Registration), with an optional number of days.
- **Who can appeal:** the participant or their institution, against a rejected or ineligible line or an ineligible result. One open appeal per item.
- **Who decides:** an organiser with `verification.decide_appeal`. **The person whose decision is being appealed can't decide it**, and participants can't decide appeals at all.
- **Upheld** sends the line back for a fresh review; **dismissed** leaves it. The decision and its reason go to the participant (and the representative, if they raised it), and everything is in the history.

## P. Reports

- **CSV** (opens in Excel) from the dashboard with the current filters (`verification.export`).
- **Columns:** participant, Sports ID, institution, verification status, eligibility, reasons, missing or pending requirements, documents pending review or needing correction, expired documents, institution confirmation, needs reverification, rules version.
- **Not included:** dates of birth, contact details or documents (tested). Spreadsheet formulas are neutralised. Exports are audited.

## Q. Permissions and security

**New tournament permissions:** `verification.view`, `verification.review`, `verification.assign`, `verification.override`, `verification.decide_appeal`, `verification.export`.

| Role | Gets |
|---|---|
| ORGANIZER | All of them |
| REGISTRATION_OFFICER | view, review, export |
| VERIFICATION_OFFICER | view, review, export |
| TOURNAMENT_ADMIN | All tournament permissions |
| Platform administrators | All (Part 1) |
| Institution representatives | Use the existing `registrations.confirm_institution` at institution scope |

**Not granted to the OFFICIAL base role:** these permissions are *not* given to it. Officials verify cases only where they are assigned (the desk's profile checks are unchanged).

**Enforced on the server for every action and document request:**
- participants: only their own case; they can't decide anything;
- representatives: only their institution's athletes, and only the confirmation line;
- staff: only their tournaments.

Unrelated callers get 404. Refusals are audited, and decisions are refused once the tournament is cancelled, archived or finished.

**Tested directly over the API:** participants approving their own lines, other athletes, unassigned staff, officers exempting, other institutions' representatives, exports.

## R. Integration

- **Part 1:** existing authentication, permission checks and audit log.
- **Part 2:** institution records, representatives (with revocation), registry status, and delegation entries (auto-confirmed).
- **Part 3:** actions respect the tournament stage. Expiry runs in the existing hourly job.
- **Part 4:** criteria, requirements and the rules version; rebuilt on publish.
- **Part 5:**
  - the eligibility step reads the case;
  - registration status is kept separate;
  - institution confirmation completes the institution step;
  - the registration page shows the athlete's verification panel;
  - document review is shared.
- **Part 7 (not built):** `isEligible(tournament, athlete)` is the integration point for squad checks. A player becoming ineligible already notifies the team's manager and the reviewers. Approved squads are not changed automatically.

## S. Database

**New tables (4), migration `prisma/migrations/06_verification_eligibility`:**

| Table | Purpose | Keys |
|---|---|---|
| `VerificationCase` | One per athlete per tournament: statuses, reasons, rules version and snapshot, reverification, exemption, assignment, priority | Unique (tournamentId, studentId); (tournamentId, eligibility), (tournamentId, status), institutionId, assignedToId |
| `VerificationRequirement` | Checklist lines | Unique (caseId, key); (caseId, status) |
| `VerificationReview` | Append-only history | (caseId, createdAt), requirementId |
| `VerificationAppeal` | Appeals | (caseId, status) |

**Also added:** `RegistrationDocument.expiresAt` (nullable).

**Foreign keys:** case → tournament (restrict) and athlete (cascade); lines, reviews and appeals cascade with their case.

**The migration:** the Postgres diff from the Part 5 schema. Only additions: no DROP, RENAME or ALTER COLUMN (checked). Existing data needs no upgrade; cases are created as registrations are submitted or re-evaluated. Dev and test databases were updated with `db push`. Production is waiting for your backup.

## T. APIs and services

- **`POST /api/verification`** — ops:
  - officers: `decide`, `exempt`, `lift-exemption`, `assign`, `note`, `reverified`, `reevaluate`, `decide-appeal`;
  - institution: `confirm-institution`;
  - participant or institution: `respond`, `appeal`;
  - the person who raised it: `withdraw-appeal`.
- **`GET /api/admin/tournaments/[id]/verification`** — dashboard data; `?export=csv` returns the report.
- **Part 5's document review** accepts "needs correction" and a valid-until date.
- **Services:**
  - `src/lib/verification.ts`: checklist generation, automatic evaluation, eligibility, sync, reverification, `isEligible`;
  - `src/lib/verification-actions.ts`: decisions, overrides, exemption, assignment, institution confirmation and queue, responses, appeals, expiry job, dashboard, detail, CSV.

## U. Files changed

**New:**
- Services: `src/lib/verification.ts`, `src/lib/verification-actions.ts`.
- Routes: `src/app/api/verification/route.ts`, `src/app/api/admin/tournaments/[id]/verification/route.ts`.
- Pages: `(staff)/admin/tournaments/[id]/verification` and `…/[caseId]`, `(staff)/verification`, `(staff)/portal/verification`.
- Components: `src/components/registrations/verification-panel.tsx`.
- Database: `prisma/migrations/06_verification_eligibility`.
- Tests and tours: `tests/unit/verification.test.ts`, `tests/e2e/verification.mjs`, `tests/tour-verification.mjs`.
- Screenshots: `docs/tour/37`–`40`.

**Modified:**
- Schema and seed: `prisma/schema.prisma`, `prisma/seed.ts` (reset list).
- Permissions and settings: `src/lib/permissions.ts`, `constants.ts` (audit actions), `tournament-settings.ts` (institution confirmation, appeals), `tournament-config-versions.ts` (reverify on publish).
- Part 5 services: `registration-workflow.ts` (eligibility step, sync hook), `registration-review.ts` (`afterEligibility`, document correction and expiry), `registration-service.ts` (re-upload of sent-back files, verification on the applicant view, submission blocks only on age), `entries.ts`, `submission.ts`.
- Other modules: `workflow.ts` (desk decisions), `institutions.ts` (registry status), `tournament-jobs.ts` (expiry).
- Routes and middleware: `src/middleware.ts`, Part 5 review route.
- Pages and navigation: settings page, tournament dashboard, portal home, staff navigation, applicant view.
- Tests and docs: `tests/e2e/run.mjs`, `package.json`, `docs/PRODUCTION-MIGRATION-PLAN.md`.

## V. Testing

**Unit (`npm run test:unit`): 112/112 pass.** That includes 10 new Part 6 tests:
1. Checklist built from the published rules; nothing added that isn't configured.
2. Age on the configured cut-off (not today); a typed date of birth goes to review; an age refusal explains itself.
3. Registration, verification and eligibility kept separate; approval waits for eligibility.
4. Officer decisions: comments required, documents decided on the file, overrides need permission, desk line protected, participants and other tournaments refused.
5. Institution confirmation: own institution only, reason required for refusals, completes the registration's institution step, the institution sees no documents.
6. Corrections: an ID asked by the rules, a document sent back and replaced while in review, a response, history and the old file kept.
7. Rule change: flagged, re-evaluated, removed rule kept inactive, unchanged decisions kept, previous result in the history, approved registration untouched.
8. Appeals: disabled → refused; one open at a time; participants can't decide; the deciding officer can't decide their own; another organiser upholds.
9. Expiry: the job marks the line Expired; eligibility stops being Eligible.
10. Exemption with permission and a reason; participant privacy; dashboard filters and counts; report contents and permissions; re-syncing creates no duplicates.

One Part 5 test caught an automatic approval at submission once cases existed; that was fixed, not loosened.

**End-to-end (real HTTP and browser, fresh seed, production build): 133/133 pass.**
- `npm run test:e2e`: 119/119 — every earlier suite still passes.
- `npm run test:e2e:registrations` (after a server restart, because of the per-IP sign-in code limit): registrations 8/8 and verification 6/6.
- The verification suite covers:
  - a case opened from the rules with reasons;
  - an officer asking for a correction (comment required);
  - the athlete re-uploading while in review and responding;
  - the officer unable to overrule an automatic age result;
  - verification → eligible, with history and the old file kept;
  - permissions (participant, other athlete, unassigned staff, officer exempting);
  - CSV export without dates of birth or documents, refused to others;
  - the dashboard, the case page, and the athlete's own panel (and another athlete getting 404).

**Final checks:** `tsc --noEmit` clean; production build compiles; lint 0 errors (3 old warnings in test helpers).

## W. Limitations and configuration

- **Production:** migration 6 isn't applied; it waits for your backup.
- **Identity** stays a desk decision on the profile. Officers set it aside only by exempting a participant.
- **Brief cut off:** the brief stopped in section 19, so anything specified after that point isn't covered.
- **Team eligibility** is the members' cases; there is no separate team case. Squad rules are Part 7.
- **Notifications:** athletes get in-app notices and email when the provider is configured. Staff get in-app notices only.
- **Excel:** CSV only (no `.xlsx` library in the project).
- **The demo** has no institutions or representatives, so the institution confirmation queue is empty until real institutions exist (the seed doesn't invent them).
- **Height and weight requirements** use the existing desk measurements and weigh-ins, plus a manual criterion. There is no automatic height or weight rule type.

## X. Manual testing guide

1. Reseed and start: `npm run test:e2e:db`, then the `mitwpu-platform-e2e` server (port 3322).
2. **As admin:** create a tournament (inter-university), add an event, publish, make it public, open registration. Assign `official@…` as organiser and `coach@…` as verification officer.
3. **Settings:** add an age criterion (for example 17–25 on a chosen cut-off date), a "student ID checked by an official" criterion, a document requirement and a declaration. On Registration, set "Institution confirmation in verification" and turn on appeals. Publish.
4. **As an athlete** (`+917000010001`): register, upload the document, accept the declaration, submit. The registration page shows **Verification & eligibility: Pending**, with each reason.
5. **As the coach** (verification officer): "Eligibility review" → the tournament → the case. Ask for a correction on the document with a comment. As the athlete, replace the file and click "I've corrected this". As the officer, verify the file. Try overruling the age line: refused.
6. **As an institution representative** (if one exists): Portal → "Confirm athletes" → confirm. Otherwise, the officer records it for the institution.
7. Once everything is verified, the case shows **Eligible**. The registration's eligibility step is done, and the organiser approves it.
8. **Rule change:** lower the age limit and publish. The dashboard shows the case under "Needs reverification", with the previous decision in its history.
9. **Appeal:** reject the ID line (as the organiser). As the athlete, ask for reconsideration. The organiser who rejected it can't decide the appeal; another organiser upholds it.
10. **Report:** "Download report (CSV)" on the dashboard.

## Y. Completion checklist

| Feature | Status |
|---|---|
| Dynamic checklist from published rules (no hardcoded or AIU rules) | Fully implemented and tested |
| Verification case per participant per tournament, linked to registrations, institution, rules version | Fully implemented and tested |
| Requirement statuses, case verification status, eligibility with reasons | Fully implemented and tested |
| Automatic checks (registration, profile, age on cut-off, IDs, institution, documents, declarations) | Fully implemented and tested |
| Manual review per requirement; comments; evidence; history | Fully implemented and tested |
| Overrides and exemptions (permission, reason, rule, audit) | Fully implemented and tested |
| Identity verification (existing desk process, reused as a line) | Fully implemented and tested |
| Institution confirmation (configurable; representative queue; isolation) | Fully implemented and tested (unit; portal page rendering not in e2e) |
| Document review with needs correction, versions and expiry | Fully implemented and tested |
| Age verification on the configured cut-off; unverified dates to review | Fully implemented and tested |
| Correction and resubmission workflow | Fully implemented and tested |
| Officer dashboard (tiles, filters, search, pagination) | Fully implemented and tested |
| Case detail page with actions per permission | Fully implemented and tested |
| Assignment and priority | Implemented but not fully tested (unit-level through the dashboard filter only) |
| Rule changes: reverification, snapshots, preserved decisions | Fully implemented and tested |
| Appeals (configurable; independent decider) | Fully implemented and tested (unit) |
| Reports (CSV, permission-aware, no sensitive data) | Fully implemented and tested |
| Participant view of own verification | Fully implemented and tested |
| Part 5 integration (eligibility step, institution step, separate statuses) | Fully implemented and tested |
| Part 7 hooks (eligibility check function, notices on ineligibility) | Partially implemented (by design: squads are Part 7) |
| Excel (.xlsx) export | Not implemented (CSV) |
| Production migration applied | Not implemented (waiting for backup) |
