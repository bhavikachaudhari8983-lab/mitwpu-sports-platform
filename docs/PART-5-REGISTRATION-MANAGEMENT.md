# Part 5 — Registration Management

Status: **complete** (30 Nov 2026). Not committed or deployed. The live database is untouched: migration `05_registration_management` is written but not applied (see `docs/PRODUCTION-MIGRATION-PLAN.md`). Part 6 (Verification & Eligibility) has not been started.

## A. Existing architecture

What existed before Part 5, and how it was reused rather than duplicated:

- **Athlete profile (`Student`).** A platform-wide profile: identity (DigiLocker, Aadhaar offline, passport or a manual ID checked at the desk), contact, academic details and documents. It is verified once, at the desk, for every tournament. It stays the single participant record.
- **Entries (`Registration`).** One athlete in one event. Statuses were SUBMITTED, PENDING_VERIFICATION, APPROVED, REJECTED, INCOMPLETE, WAITLISTED, WITHDRAWN and DISQUALIFIED, with a `RegistrationHistory` row per change.
  - Entries were picked in the profile wizard (up to 4 events) and submitted with the profile.
  - When the desk approved the profile, entries moved to APPROVED (or WAITLISTED if the event was full).
  - **Gaps:** no per-tournament registration, no tournament link, no institution link, no capacity locking, no dynamic form, no corrections, no receipts, no exports.
  - Withdrawing from an event **deleted** the entry.
- **Teams (`Team`, `TeamMember`).** Created by team managers (TEAM_MANAGER accounts). The manager's institution was matched by **typed name**, and the squad needed individually registered, approved athletes. Team statuses mirrored entries; replacements had their own requests.
- **Delegations (Part 2).** An institution's participation in a tournament, with its own workflow: intended events, named managers, documents. No athlete or team was linked to it.
- **Configuration (Part 4).** Registration modes, capacities, team sizes, requirements and criteria were stored, versioned and published, but registration enforced none of them yet.
- **Other building blocks:** RBAC (`can()` with tournament or institution scope), private file storage, student notifications (in-app plus email when configured), audit log, tournament activity timeline, scheduled jobs.

## B. Registration types

The registration type is decided by the tournament's published settings (`registration.modes`), not hardcoded.

| Type | Record | Who registers |
|---|---|---|
| Individual | `Registration` (type `INDIVIDUAL`) | The athlete, for an individual event |
| Through an institution (delegation) | `Registration` (type `DELEGATION`), linked to the delegation | The institution's approved representative, for the institution's own athletes |
| Team | `Team`, linked to the institution and, where there is one, the delegation | A team manager for their own institution, or a representative through the delegation |
| Invitational | Any of the above | Only institutions with an **accepted invitation** (mode `INVITATION` or "invitation required") |
| Internal | Any of the above | Host-university students only (internal scope) |
| External | Any of the above | Other institutions' athletes, as the participation settings allow (allowed list, institution types, verification, delegation required) |

**When `modes` was never configured**, tournaments keep their earlier behaviour: individual and team registration, plus delegations when the scope is external.

## C. Individual registration

1. The athlete opens **My registrations** (`/registrations`). It lists open and upcoming tournaments, each with:
   - its dates and late window,
   - the eligibility criteria, documents and declarations it asks for (all from Part 4),
   - every event, with the reason if an event isn't open to this athlete (category, age cut-off, team event).
2. **Register** creates a draft. Clicking again returns the same draft, so there are no duplicates. It is refused if:
   - the profile isn't submitted, or was rejected;
   - registration is closed and no late window applies;
   - the method isn't enabled;
   - the institution isn't allowed;
   - the athlete isn't eligible for the event's category or age;
   - the events-per-athlete limit is reached;
   - the athlete already has a registration for that event.
3. **The registration page** (`/registrations/[id]`):
   - the tournament's form questions, saved as a draft (Draft → Started);
   - the required documents (upload or replace);
   - the declarations to accept;
   - a live list of what is still needed.
4. **Submit** re-checks everything on the server: window, method, institution, required answers, documents, declarations, and blocking eligibility criteria. Then it takes a place under the capacity lock. The result is **Pending review**, or **Waitlisted** when full and a waitlist exists. Submitting **never approves**.
5. The athlete can then track status, answer corrections, upload missing documents, resubmit, withdraw (as allowed), download the receipt and read the history.

**Personal data:** only what the tournament configured is collected. Name, date of birth, gender, contact and institution come from the verified profile and are not re-entered.

**Wizard:** entries picked in the profile wizard follow the same rules. They are checked against each tournament's methods, institution rules and limits, and submitted under the capacity lock. If an event filled up meanwhile and has no waitlist, the whole profile submission is refused with nothing changed.

## D. Team registration

- **Who:** a team manager (for the institution record their account is linked to), or a representative through the delegation (`registerTeam`).
- **Team details:** name, short name, coach, contact.
- **Squad:** players are added by Sports ID (managers) or chosen from the institution's athletes (representatives). Each player must:
  - belong to the **team's institution record** (never matched by typed name);
  - have a submitted profile;
  - match the event's category and age rules;
  - not already be in another live team for the same event.
- **Squad size** is checked against the tournament's team settings (minimum, maximum, starters, squad size) and the event's roster limits. The smallest configured maximum applies.
- **Captain and manager** are required only if the settings say so.
- **Submitting locks the squad** and takes a team place (team capacity, teams per institution, the event's limit).
- **Approval** needs every player verified; by default the organiser approves.
- **After approval**, replacements use the existing request flow. Detailed squad management is left to Part 7.
- **Managers** see a link from their team list to the full registration page: form, documents, corrections, receipt and history.

## E. Delegation registration

- The representative works from `/portal/delegations/[id]/registrations`. Access is checked through Part 1 institution scope: an active, approved representative assignment for that institution.
- **Write actions need the institution to be VERIFIED.** A suspended institution keeps read-only access. A revoked representative loses access on the next request.
- **Institution ids are never taken from the browser.**
  - An entry's institution comes from the athlete's record.
  - A team's comes from the delegation or the manager's account.
  - A representative can only pick athletes whose record belongs to their institution. Anyone else is "not found".
- **Delegation checks:** the delegation must be live, and if it lists events, only those can be entered.
- **Representative-submitted registrations:** the institution step is recorded as done, because the institution made the registration itself.
- **Athletes who registered themselves:** where the tournament has an institution step, the representative can confirm that the athlete represents the institution.
- **Institution withdraws** (or an organiser withdraws its delegation): its registrations through that delegation become Withdrawn (drafts: Cancelled), with the reason.
- The representative can download a CSV of their own institution's registrations.

## F. Dynamic forms

- **Where:** Settings → Registration → **Registration form**, managed with `tournament_settings.manage_registration`.
- **Field types (a fixed list):** short text, long text, number, date, dropdown, radio, checkbox, multi-select, file upload, declaration, email, phone.
- **Each field has:** label, key, help text, required flag, options, applies to (individual / team / both), sport, event, category, display order (up/down), visibility (applicant, or reviewers only), and "locked after submission".
- **Validation uses fixed options only:** lengths, number ranges, whole-number, date range, choice counts, and a short list of formats (digits, letters and digits, code).
  - **No custom code or regular expressions** are accepted; a test checks that a regex is refused.
  - Values are validated on the server for every save (`checkValue`).
- **Versioning:** fields are part of the versioned settings (Part 4). Applicants answer the **published** form; a field added later is only used once published.
- **Removed fields** are hidden from new registrations; existing answers are kept.
- **Answers** are stored per registration (`RegistrationResponse`). Every submission freezes a copy (`RegistrationSubmission`).

## G. Applicant dashboard

`/registrations` (linked from My account → Events) and `/registrations/[id]`. An athlete can:
- see available tournaments, their requirements and dates (including late registration) and eligibility notes;
- start, save and continue drafts, or discard them;
- submit;
- track status and review steps;
- read correction requests (what, by when);
- upload missing documents (earlier versions are kept);
- resubmit, saying what changed;
- withdraw, as the tournament allows;
- see their waitlist position;
- download the receipt and read the history.

Reviewer notes and staff-only fields are never shown to applicants, and reviewer names appear as "Reviewer". Another person's registration is "not found".

## H. Institution portal

`/portal/delegations/[id]/registrations` and `/portal/registrations/[kind]/[id]`. A representative can:
- enter the institution's athletes in events;
- register teams and build squads;
- see every entry and team of the institution, with statuses;
- confirm self-registered athletes where the institution step applies;
- handle each registration's form, documents, declarations, corrections, resubmission, withdrawal and receipt;
- download the institution's CSV.

Only their own institution's records are reachable. The delegation page links to Registrations.

## I. Review dashboard

`/admin/tournaments/[id]/registrations`, linked from the tournament dashboard.

**The list:**
- counts by status, including "waiting for review";
- search by name, reference or Sports ID;
- filters: status, event, institution, type, submission date range, missing documents only, assigned to me;
- sorting by review priority, date or name; pagination;
- CSV export of the current filter.

**The registration page** (`/admin/tournaments/[id]/registrations/[kind]/[rid]`) shows:
- details (contact, date of birth and gender only with `participants.view`), the squad, and the waitlist position;
- review steps and what blocks approval;
- answers, documents (open, accept, reject with a note), declarations;
- status history, review records, and every submitted version.

**Actions, each shown only with its permission:**
- approve, reject (reason required), request correction (fields, documents, message, deadline);
- mark documents missing; waitlist, promote, set waitlist priority, remove from waitlist;
- withdraw on the applicant's behalf, approve or decline a withdrawal request, cancel, reopen a rejection;
- assign a reviewer, set review priority, add a staff note.

**Scope:** every action checks the permission **in this registration's tournament**. Staff of other tournaments get 404.

**Note:** the OFFICIAL base role can *see* registrations in every tournament (Part 1: officials run the desk anywhere), but can't decide or export outside their assignments.

## J. Approval

- **Statuses:** Draft, Started, Submitted, Pending review, Pending documents, Correction required, Resubmitted, Approved, Rejected, Waitlisted, Withdrawn, Cancelled. Disqualified is kept as a competition-only status.
- **State machine:** `registration-workflow.ts`. Every move goes through `transition()`, which checks the move, requires a reason where needed, and writes the history row (from, to, who, when, reason, notes) in the same transaction. Statuses can't be edited directly.
- **Review steps** are configurable per tournament (`registration.approvalSteps`, in order): document review, institution confirmation, eligibility verification, organiser approval.
  - **Eligibility** is the integration point for Part 6. Today it means the athlete's profile, or every team member's, is approved at the desk. No second eligibility engine was built.
  - **Organiser** means a person approves.
  - With no organiser step, a registration is approved when the last step is passed by a person (for example the desk official) **after** submission. It is never approved at submission.
  - **Not configured:** athletes are approved once verified at the desk; teams by the organiser. This is the earlier behaviour.
- **Every approval also requires:** all steps passed, no missing documents, the athlete (or every player) verified, and room in the event.

## K. Corrections

- **The reviewer names:**
  - fields from the form, plus "squad", "captain" and "team details" for teams;
  - documents to upload again;
  - a message of at least 10 characters;
  - an optional deadline (default: the configured number of days).
- **The applicant** can change **only** those fields; others are refused on the server. Listed documents must be new uploads made after the request. They then resubmit with a response.
- **Preserved:**
  - each submission's full values (versions 1, 2, …);
  - every document version (replaced ones are kept);
  - the correction request and its response;
  - reviewer notes, dates and the full history.
- **A missed deadline** marks the request expired (scheduled job) and notifies both sides. Resubmission is refused until a reviewer extends it.

## L. Waitlist

- **Capacity limits** (Part 4 settings and the event):
  - total registrations, athletes, teams, number of institutions;
  - athletes per institution, teams per institution;
  - events per athlete;
  - each event's entry limit.
- **Checked on the server inside a transaction that first locks the tournament row** (`registrationSeq` increment). Two people can't take the last place: a unit test and an e2e test submit two at once, and exactly one gets the place.
- **When full:** waitlisted if the tournament has a waitlist, otherwise refused with a clear message.
- **Waitlist records:** date added, position (priority, then date), priority set by staff, optional expiry (a scheduled job cancels expired places), removal, and the applicant's own withdrawal.
- **Promotion:** manual by default, re-checked under the lock. It is automatic in waitlist order **only** when the settings say `AUTO_IN_ORDER`. Every promotion is recorded and notified; with manual promotion, reviewers are told a place opened.

## M. Withdrawal

- **The tournament's rule:** allowed, only before approval, needs the organiser's approval (a request the organiser approves or declines), or not allowed.
- A reason is always required; the date and the person are in the history.
- **Discarding a draft** marks it Cancelled.
- **Organisers** can withdraw on the applicant's behalf, or cancel.
- **Nothing is deleted:** withdrawn and cancelled registrations stay visible to authorised staff.
- **Cases handled:**
  - a team withdraws (the team record);
  - an athlete withdraws (also from My account → Events, which previously deleted the entry);
  - an institution withdraws its delegation (its registrations follow);
  - a tournament is cancelled (every live registration is cancelled with the reason);
  - an organiser cancels one registration.
- **Event change:** when an approved request moves an athlete to another event, the old entry is now kept as withdrawn ("moved to …") instead of deleted.

## N. Documents

- **What:** `RegistrationDocument`, linked to the registration (entry or team) and to the requirement or form field.
- **Metadata:** name, type, size, SHA-256, uploader (athlete or staff), date, review status (pending, accepted, rejected with a note, replaced) and reviewer.
- **Requirements come from the tournament's settings only.** A requirement that matches an athlete-profile document type is satisfied by the profile document.
- **Files are checked from their bytes:** PDF, JPG, PNG or WEBP, at most 10 MB, and the requirement's format list if one is set. They are stored in the existing private storage (local disk, or the private Supabase bucket in production).
- **The only way to open a document** is `/api/registration-docs/[id]`: the applicant side of that registration, or tournament staff with `participants.documents.view` or `registrations.manage_documents`. Staff views are audited. Responses are `no-store`. Anonymous callers get 401; others get 404.
- **A storage failure** returns a clear 503 and records nothing.

## O. Receipts

- A PDF made at download time from the saved registration (`/api/registrations/[kind]/[id]/receipt`).
- **Contents:** reference, tournament, athlete or team, institution, event, who registered, submission date, current status (and approval date if approved), number of players.
- **Wording follows the status:**
  - pending: "NOT an approval: still being reviewed";
  - waitlisted: "NOT an approval";
  - closed statuses: "does not entitle anyone to take part";
  - approved: "approved".
- **Not on the receipt:** date of birth, contact details or documents.
- Not available for drafts. Same access rules as the registration.

## P. Exports

- **Format:** CSV (UTF-8 with BOM, opens in Excel). There's no Excel library in the project, so no `.xlsx` is produced.
- **Organisers and registration officers** (`registrations.export`) export the review list with its current filters.
- **Representatives** export only their own institution's registrations.
- **Columns:** reference, type, status, sport, event, name, institution, submitted, late, missing documents, waitlist position. Email and mobile are added only for staff with `participants.view` in that tournament, and never in institution exports.
- **No document contents or links.** Cells starting with `= + - @` are neutralised.
- Every export is in the audit log, with filters and row count.

## Q. Notifications

**What actually happens:**
- **Athletes:** an in-app notice (My account) for every status change: submitted, pending review, pending documents, correction required, resubmitted, approved, rejected, waitlisted, promoted, withdrawn, cancelled. Also for extended or missed correction deadlines and declined withdrawals.
  - Email goes out only through the existing path: the athlete has a verified email **and** the email provider is configured. Otherwise the delivery is recorded as not configured, never as sent.
- **Staff** (new `StaffNotification`, shown on the account page with "Mark all as read"): in-app only, and the page says so. No email is sent for these.
  - Tournament reviewers: new and resubmitted registrations, documents provided, withdrawal requests, a place opening on the waitlist, missed correction deadlines.
  - Assigned reviewers: their assignments.
  - Team managers and representatives: status changes on their teams and institution entries.
- **Registration opening/closing and deadline changes** use the existing Part 3/4 tournament notifications: in-app for registered athletes; email to institutions only if configured.

## R. Database

**New tables (8), migration `prisma/migrations/05_registration_management`:**

| Table | Purpose | Keys |
|---|---|---|
| `RegistrationFormField` | Tournament form questions (versioned with the settings) | Unique (tournamentId, key); (tournamentId, active, sortOrder) |
| `RegistrationResponse` | Current answers | Unique (registrationId, fieldId), (teamId, fieldId) |
| `RegistrationSubmission` | Frozen copy of each submission and resubmission | Unique (registrationId, version), (teamId, version) |
| `RegistrationReview` | Append-only review records (steps, decisions, notes, assignment) | (registrationId, createdAt), (teamId, createdAt) |
| `RegistrationCorrection` | Correction requests and responses | (registrationId, status), (teamId, status) |
| `RegistrationDocument` | Uploaded files and their review | Unique storageKey; (registrationId, status), (teamId, status) |
| `RegistrationDeclaration` | Accepted declarations (text kept) | registrationId, teamId |
| `StaffNotification` | In-app notices for staff | (staffId, createdAt) |

**Extended tables:**
- **`Registration`:** tournament (FK, restrict), type, institution (FK, set null), delegation (FK, set null), createdBy, submittedAt, updatedAt, late, configVersion, reviewer, priority, waitlist fields, withdrawal request, closedAt / closedBy. New indexes on (tournamentId, status), institutionId and delegationId.
- **`Team`:** the same Part 5 fields.
- **`RegistrationHistory`:** notes and actorType.
- **`Tournament`:** `registrationSeq` (the lock).

**Constraints and rules:**
- The existing unique (athlete, event) and (event, team name) still prevent duplicates. Delegations stay unique per (tournament, institution).
- An athlete may enter several events, within the configured events-per-athlete limit.

**The migration:**
- Produced as the Postgres diff between the Part 4 schema and the current one.
- Checked: no DROP or RENAME; every new NOT NULL column has a default. The only change to an existing column is the default of `Registration.status` for **new** rows (SUBMITTED → DRAFT).
- **Existing data:** `upgradeRegistrations()` (run by `npm run tms:upgrade` and the demo seed) links entries and teams to their tournament and institution, renames older status values with a history row each, and fills submission dates. It is safe to re-run (tested).
- Dev and test databases were updated with `db push`. Production is waiting for your backup.

## S. APIs / server actions

- **`POST /api/registrations`** (athletes, representatives, managers) — ops:
  - start: `start`, `start-institution`, `register-team`;
  - edit: `answers`, `team-details`, `member` (add, remove, captain), `declare`;
  - lifecycle: `submit`, `resubmit`, `withdraw`;
  - `confirm-institution`.
- **Documents and receipts:**
  - `POST /api/registrations/[kind]/[id]/documents` — upload;
  - `GET /api/registration-docs/[id]` — open;
  - `GET /api/registrations/[kind]/[id]/receipt` — PDF.
- **`GET /api/admin/tournaments/[id]/registrations`** — review list (JSON); `?export=csv` returns CSV.
- **`POST /api/admin/tournaments/[id]/registrations`** — ops:
  - decisions: `approve`, `reject`, `reopen`, `pass-step`, `document`, `missing-documents`;
  - corrections: `correction`, `extend-correction`;
  - waitlist: `waitlist`, `promote`, `waitlist-priority`, `remove-waitlist`;
  - closing: `cancel`, `withdraw`, `decide-withdrawal`;
  - other: `assign`, `note`, `priority`.
- **`GET /api/portal/registrations?delegation=…`** — institution CSV.
- **`POST /api/account/notices`** — mark notices read.
- **Settings** gained `form-field`, `remove-form-field` and `move-form-field`.
- **Services:**
  - `registration-workflow.ts`: statuses, transitions, access, steps;
  - `registration-rules.ts`: methods, window, late registration, institution checks, capacity and lock;
  - `registration-forms.ts`;
  - `registration-service.ts`: applicant side;
  - `registration-review.ts`: reviewer side, waitlist, jobs, closures, list and export;
  - `registration-receipt.ts`;
  - `staff-notifications.ts`.
- **Older entry points** (`entries.ts`, `team-registration.ts`) now delegate to the workflow.

## T. Security

- **Every action is authorised on the server, per registration:**
  - athletes: only their own entries (and they can't change entries their institution made);
  - representatives: only their institution's records, writing only while the institution is verified and their authorisation is active;
  - team managers: only their own teams;
  - tournament staff: only their tournaments, each action with its own permission.
- **Unauthorised viewers get 404** (existence isn't revealed); viewers without a specific permission get 403. Refusals by reviewers are audited.
- **Deadlines, methods, institution rules and capacity** are enforced in the service, so calling the API directly doesn't bypass them (e2e: registration refused after closing).
- **Institution ownership can't be changed by a client:** the institution is always derived on the server.
- **Documents:** private storage, access-checked route, content sniffing, size limit, no public links.
- **Forms:** fixed field types and fixed validation options only (no code, no regex).
- **Exports:** permission-aware columns, formula injection neutralised, audited.
- **New permissions:**
  - SHARED: `registrations.create`, `edit`, `submit`, `resubmit`, `withdraw`, `manage_documents`, `export` (`view` changed from TOURNAMENT to SHARED).
  - TOURNAMENT: `approve`, `reject`, `request_correction`, `manage_waitlist`, `assign`.
  - INSTITUTION: `confirm_institution`.
- **Role grants:** ORGANIZER and REGISTRATION_OFFICER get the review set; VERIFICATION_OFFICER gets view plus documents; UNIVERSITY_REPRESENTATIVE gets the applicant set at institution scope.
- **Not added:** `registrations.manage_capacity` was suggested, but nothing would use it (capacity is configured with `tournament_settings.manage_registration`), so it wasn't added (Part 1 rule).
- **Middleware:** team managers may open `/portal/registrations/…`, and tournament staff the review pages. Pages and routes re-check ownership.
- **Observed, not changed:** `clientIp()` trusts `X-Forwarded-For`. That's fine behind Vercel's proxy, but rate limits could be sidestepped where requests reach the app directly. Unchanged here.

## U. Files changed

**New:**
- Services: `src/lib/registration-workflow.ts`, `registration-rules.ts`, `registration-forms.ts`, `registration-service.ts`, `registration-review.ts`, `registration-receipt.ts`, `registration-api.ts`, `staff-notifications.ts`.
- Routes: `src/app/api/registrations/route.ts`, `api/registrations/[kind]/[id]/documents`, `api/registrations/[kind]/[id]/receipt`, `api/registration-docs/[id]`, `api/admin/tournaments/[id]/registrations`, `api/portal/registrations`, `api/account/notices`.
- Pages: `(site)/registrations`, `(site)/registrations/[id]`, `(staff)/portal/delegations/[id]/registrations`, `(staff)/portal/registrations/[kind]/[id]`, `(staff)/admin/tournaments/[id]/registrations` and `…/[kind]/[rid]`.
- Components: `src/components/registrations/panels.tsx`, `applicant-view.tsx`.
- Database: `prisma/migrations/05_registration_management`.
- Tests and tours: `tests/unit/registrations.test.ts`, `tests/e2e/registrations.mjs`, `tests/tour-registrations.mjs`.
- Screenshots: `docs/tour/32`–`36`.

**Modified:**
- Schema and seed: `prisma/schema.prisma`, `prisma/seed.ts` (reset list; demo entries in the older format for the upgrade).
- Configuration and permissions: `src/lib/permissions.ts`, `constants.ts` (audit actions), `tournament-settings.ts` (new registration settings, `recordSettingChange`), `tournament-config-versions.ts` (form fields in snapshots, impact counts).
- Wizard and entries: `entries.ts`, `team-registration.ts`, `submission.ts`, `event-changes.ts`, `eligibility.ts`.
- Other modules: `delegations.ts`, `tournament-workflows.ts`, `tournament-lifecycle.ts`, `tournament-jobs.ts`, `upgrade.ts`, `attendance.ts`, `competition.ts`, `certificates.ts`.
- Routes and middleware: `src/middleware.ts`, `api/register/draft`, settings route.
- Pages: settings page (Registration tab), tournament dashboard, portal delegation page, manager page and component, athlete account page, staff account page.
- Tests and docs: `tests/unit/registration.test.ts`, `tests/e2e/run.mjs`, `package.json` (`test:e2e:registrations`), `docs/PRODUCTION-MIGRATION-PLAN.md`.

## V. Testing

**Unit (`npm run test:unit`): 102/102 pass.** That includes 12 new Part 5 tests:
1. State machine moves.
2. Methods, profile, window and late registration from the settings; no duplicate drafts.
3. Dynamic form: field validation, no regex, only applicable or applicant fields, published version used.
4. Documents: type and size from the bytes, replacement history, other athletes refused.
5. Submission never approves; steps required; organiser approval; documents sent back and returned; verification officer 403; other organiser 404; notifications to athlete and reviewers; rejection needs a reason.
6. Corrections: named fields only, documents re-uploaded, both submissions kept, deadline expiry by job, extension.
7. Capacity: two simultaneous submissions for the last place (exactly one wins), waitlist, automatic promotion only when configured, withdrawn record kept.
8. Withdrawal rules (not allowed / needs approval).
9. Institutions: athletes of other institutions refused, institution derived on the server, isolation between representatives, institution step, team squad limits, captain rule, lock after submission, revoked representative, suspended institution.
10. Internal and invitational participation.
11. Export: formula neutralised, no document links, institution-only rows, permissions, audit.
12. Cancellation keeps registrations; the upgrade renames older statuses with history and is safe to re-run.

The two existing registration tests were updated for the new rules:
- a full event without a waitlist now refuses the second submission;
- team managers need a linked institution record;
- the captain is required only when configured.

**End-to-end (real HTTP and browser, fresh seed, production build): 127/127 pass.**
- `npm run test:e2e`: 119/119 — all earlier suites, unchanged and still passing.
- `npm run test:e2e:registrations`: 8/8, run after a server restart. It runs separately because the earlier suites use up the per-IP OTP limit (15 codes per 10 minutes), which wasn't loosened for tests.
- It covers:
  - setup through the real settings and lifecycle APIs;
  - the athlete flow, including a not-approved submission and the PDF receipt;
  - privacy (other athlete, other staff, anonymous; document access);
  - review (reason required, approval recorded);
  - two simultaneous submissions for the last place (one place, one waitlisted);
  - deadline enforcement through the API;
  - CSV export permissions;
  - the screens.

**Other checks:**
- First runs found two issues in the tests, now fixed: a wizard-created tournament is private until made public; the scope test needed an account without the officials' desk-wide view.
- Final checks: `tsc --noEmit` clean; production build compiles; lint 0 errors (3 old warnings in test helpers).

## W. Limitations

- **Production:** migration 5 and `tms:upgrade` are not applied; they wait for your backup.
- **Eligibility** uses the existing desk verification as its integration point. Richer automatic checks belong to Part 6.
- **Squad management** after approval (replacements, substitutions, squad finalisation) stays as it was; it is Part 7.
- **Payment:** a flag only; nothing is processed.
- **Email:** athletes receive it only if the provider is configured. Staff notices are in-app only.
- **Excel:** CSV only (no `.xlsx`).
- **Demo team manager:** not linked to an institution record (the seed creates no institutions, by the Part 1 rule), so the manager page says team registration is closed until an organiser links it.
- **Re-entering an event** after withdrawing is refused (one registration per athlete per event). The organiser can reopen a *rejected* registration, but not a withdrawn one.
- **Waitlist positions** are per event. Tournament-wide limits are enforced but don't have their own queue.
- **Capacity locking** serialises registrations per tournament. That's fine for this scale; very large tournaments might want per-event locks.

## X. Manual testing guide

1. Reseed and start: `npm run test:e2e:db`, then the `mitwpu-platform-e2e` server (port 3322).
2. **As admin:** create a tournament (scope inter-university), add two individual events, set one event's entry limit to 1, assign `official@mitwpu.example` as organiser, publish the tournament, make it public and open registration.
3. **Settings → Registration:** choose modes (Individual), turn on the waitlist, set review steps (for example Document review → Organiser approval), add a question (Shirt size, dropdown S/M/L, required). On the Documents tab, add a document requirement and a declaration. Publish the settings.
4. **As an athlete:** sign in on My account with `+917000010001` (the demo OTP is shown). Open **My registrations**, register for an event, answer the question, upload a PDF, accept the declaration, submit. The status is **Pending review**. Download the receipt: it says it is not an approval.
5. **Review:** sign in as the official and open the tournament → **Registrations**. Open the registration: approve is blocked until the document step is done. Reject the file (with a note), or use "Mark documents missing". Then, as the athlete, upload again: it returns to review. Accept the file, mark document review done, then approve.
6. **Correction:** request a correction on another registration (pick the question and a document, set a deadline). As the athlete, only those items are editable. Resubmit with a note, then compare versions on the review page.
7. **Capacity:** have two athletes submit for the limit-1 event. The second is waitlisted. Withdraw the first: with "Automatically, in waitlist order" the second moves to review; with manual promotion reviewers get a notice and can **Promote**.
8. **Privacy:** as another athlete, open the first athlete's `/registrations/<id>`: not found.
9. **Deadline:** close registration (Manage) and try to start a registration: refused.
10. **Export:** download the CSV from the review list. Signed in as `medical@mitwpu.example` (not assigned), the list and export are not found.
11. **Institution:** an approved representative opens Portal → their delegation → **Registrations**. Enter an athlete of the institution, create a team, add players from the institution only, submit, and download the institution CSV.

## Y. Completion checklist

| Feature | Status |
|---|---|
| Registration types from settings (individual, team, delegation, invitational, internal, external) | Fully implemented and tested |
| Registration entity (tournament, event, type, applicant, institution, delegation, team, dates, status, reviewer, history) on existing records | Fully implemented and tested |
| State machine with recorded transitions; no free status editing | Fully implemented and tested |
| Individual registration (start, draft, submit, track) | Fully implemented and tested |
| Profile-wizard entries through the same rules and capacity lock | Fully implemented and tested (unit) |
| Dynamic form builder (safe types, validation, versioned) | Fully implemented and tested |
| Team registration (manager and institution), squad limits, institution-only players | Fully implemented and tested (unit) |
| Delegation-based entries, institution derived on the server, isolation | Fully implemented and tested (unit) |
| Institution confirmation of self-registered athletes | Implemented but not fully tested (service tested; portal button not covered by e2e) |
| Applicant dashboard | Fully implemented and tested |
| Institution portal registrations page and CSV | Implemented but not fully tested (services unit-tested; pages not in e2e) |
| Review dashboard (list, filters, search, detail, actions, assignment, notes, priority) | Fully implemented and tested (list, detail, approve, reject via e2e; other actions unit-tested) |
| Configurable approval steps; eligibility integration point for Part 6 | Fully implemented and tested |
| Corrections and resubmission with preserved versions and deadlines | Fully implemented and tested (unit) |
| Waitlist (position, priority, promotion manual / automatic, expiry, removal) | Fully implemented and tested (expiry and removal unit-level) |
| Capacity limits with locking (race-tested) | Fully implemented and tested |
| Duplicate prevention | Fully implemented and tested |
| Withdrawal and cancellation (rules, requests, institution, tournament cancelled), records kept | Fully implemented and tested (unit) |
| Documents (private, checked, versioned, reviewed, access-controlled) | Fully implemented and tested |
| Receipts (PDF, status-accurate) | Fully implemented and tested |
| Exports (CSV, permission-aware, audited) | Fully implemented and tested |
| In-app notifications (athletes, staff) | Fully implemented and tested (unit) |
| Email for staff notices | Not implemented (in-app only) |
| Excel (.xlsx) export | Not implemented (CSV, opens in Excel) |
| Migration and upgrade of existing records | Fully implemented and tested (dev/test databases); production not applied |
| Payment processing | Not implemented (by instruction) |
