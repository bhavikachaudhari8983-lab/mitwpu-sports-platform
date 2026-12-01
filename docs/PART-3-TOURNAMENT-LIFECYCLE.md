# Part 3 — Tournament Lifecycle Management

Status: **complete** (30 Nov 2026; follow-up the same day added scheduled jobs, logo / banner upload and event dates on screen). Not committed or deployed. Part 4 (Tournament Settings & Rules) not started.

## A. Architecture audited

- A **Tournament** entity already existed, with a 15-stage lifecycle:
  - Main path: DRAFT → PUBLISHED → REGISTRATION_OPEN → REGISTRATION_CLOSED → VERIFICATION → PARTICIPANTS_CONFIRMED → FIXTURES_GENERATED → TOURNAMENT_IN_PROGRESS → COMPLETED → RESULTS_VERIFIED → CERTIFICATES_ISSUED → ARCHIVED.
  - Side states: SUSPENDED, POSTPONED, CANCELLED.
  - Rules: guarded transitions, stage blockers, and a permanent `TournamentStatusChange` history.
  - Other modules depend on those stage names: entry verification, fixtures, results, certificates, team managers, reports and the venue pack.
- **Existing features:**
  - A create form, an edit form and lifecycle buttons in one large panel.
  - Configuration (rules, documents, contacts, fee, age cut-off) and staff assignment.
  - An operations dashboard.
  - Public pages, with drafts hidden.
- **Missing:** classification fields, visibility, approval, a creation wizard, list filtering and pagination, date and venue histories, a structured postponement record, pause reasons, a completion checklist, and notifications for lifecycle events.
- **Conflict, and how it was resolved (non-destructive):**
  - The stored stages were kept, because other modules rely on them.
  - A **status layer** on top shows the 13 statuses you asked for.
  - **Under review** and **Approved** were added.
  - SUSPENDED is shown as **Paused** and is limited to tournaments in progress.
  - Approval and registration stages are switchable **per tournament**.
  - No rows were rewritten.

## B. Tournament entity

The same `Tournament` record was extended; there is no second tournament system.

**Identity:**
- Existing: name, slug, description, organising committee, contacts.
- New: `shortName`, unique `code` (generated, editable), `createdById`.

**Classification** (each field independent of the others):
- New: `category` (Championship, League, Cup, Invitational, Festival / multi-sport, Trials, Friendly, Other), `competitionType` (individual, team, mixed), `governingBody` (free text, e.g. AIU), `formatSummary` (each event still has its own format), `edition`.
- Existing: `scope` (participation), `hostInstitutionId` (from the Part 2 registry), `season`.
- Sports are stored in `TournamentSport`.

**Dates:** `startDate`, `endDate`, `registrationOpensAt`, `registrationClosesAt`, `timezone` (validated; local times are read in that zone), and event dates (`Event.eventDate`).

**Location:** `TournamentVenue` holds the main venue, additional venues, tournament-specific details and the removal history. `venueText` holds the public venue description.

**Administration:** role assignments (Part 1) per tournament, an organising committee and contacts.

**Configuration:**
- New: `visibility`, `requiresApproval`, `hasRegistration`, `participantLimit`, `teamLimit`.
- Existing: required documents, rules, terms, fee, age cut-off.

**Lifecycle fields:** `wizardStep`, `reviewerId`, `postponementState`, `completedAt` / `completedById`, `archivedAt`, `cancelledAt`.

## C. Lifecycle

**Statuses shown:**
- Draft, Under review, Approved, Published, Registration open, Registration closed
- Upcoming (made up of verifying entries, participants confirmed and fixtures published)
- In progress, Paused, Postponed
- Completed (made up of matches completed, results verified and certificates issued)
- Cancelled, Archived

**Workflow per tournament:**
- Approval on or off. When on, publishing without approval is an admin-only skip with a reason.
- Registration on or off. When off, the registration stages are skipped.

**Moves:**

| Move | Needs | Permission |
|---|---|---|
| Next stage | Stage checks (see below) | Per target stage, below |
| Back a stage | A reason | Per target stage, below |
| Skip stages | Platform administrator, plus a reason (recorded as "skipped") | — |
| Pause | Tournament in progress; a reason | `tournaments.pause` |
| Resume | Returns to the stage it was paused from | `tournaments.resume` |
| Postpone | From Published up to In progress | `tournaments.postpone` |
| Cancel | Any stage before completion | `tournaments.cancel` |
| Archive | From Completed or Cancelled | `tournaments.archive` |
| Reopen | Back to the stage it was archived or cancelled from; a reason | `tournaments.reopen` |

**Permissions for normal stage moves:**

| Moving to | Permission |
|---|---|
| Under review | `submit_approval` |
| Approved | `approve` |
| Under review → Draft | `reject` |
| Published | `publish` |
| Registration open / closed | `open_registration` / `close_registration` |
| Completed | `complete` |
| Operational stages (verification, fixtures, start, results verified, certificates) | `lifecycle` |

**Stage checks:**
- **Publishing / approval:** name, sport, at least one event, start and end dates, registration dates (if registration is on), category, and an organiser assigned.
- **Opening registration:** a future deadline.
- **Existing checks kept:** entries decided, fixtures exist, matches played, results confirmed, certificates issued.

**Enforcement:**
- Every move goes through `transitionTournament()`. It checks the rules, the workflow and the **permission for that tournament** (inside the service, not only in routes).
- Moves are written conditionally, so two people can't change the stage at once.
- Each move writes a `TournamentStatusChange` row and an audit record.

## D. Creation wizard

The wizard is at `/admin/tournaments/new` for creating, and at `/admin/tournaments/[id]/edit` to resume or edit. It has seven steps, and each one is saved to the server:

1. **Basic information:** name, short name, code, season, edition, category, sports. Shows a duplicate warning for the same name in the same season.
2. **Competition:** participation, competition type, host (from the registry), governing body, format. These fields are kept separate.
3. **Dates:** start and end, registration opening and deadline, time zone, registration on or off. Validated: the end can't be before the start, the deadline can't be before the opening, and the deadline can't be after the tournament ends.
4. **Venue:** main venue, additional venues, details, public venue text.
5. **Organiser & staff:** uses the existing role assignments; removals need a reason.
6. **Configuration:** visibility (with explanations), approval required (platform administrators only), limits, required documents, rules, contacts, committee, plus quick-add events.
7. **Review:** a summary, what is still missing, then **Save as draft**, **Submit for approval** or **Publish** — shown only when allowed and ready.

**How saving works:**
- Step 1 creates a private draft.
- Unsaved typing is kept in the browser until it is saved, and you are warned before leaving with unsaved changes.
- Drafts appear in the list's "Drafts" view.
- For published tournaments, dates and venues are read-only in the wizard and link to their change workflows.

## E. Dashboard and list

**List** (`/admin/tournaments`):
- Views: All, Drafts, Upcoming, Ongoing, Postponed, Completed, Cancelled, Archived.
- Search by name or code.
- Filters: status, sport, season, participation, host, organiser, date range.
- Sorting and pagination done on the server, 20 per page.
- Organisers see **only their own tournaments**.

**Dashboard** (`/admin/tournaments/[id]`):
- Status badge, plus banners for paused, postponed and cancelled tournaments.
- **Warnings:** no organiser, missing publish requirements, deadline in under 3 days, start date reached but not started, end date passed, next-stage blockers.
- **Quick actions:** only those valid now and permitted for you.
- Overview, dates (with earlier dates and the last postponement), venues, delegations and invitations (Part 2).
- Staff and configuration.
- The existing operational statistics and reports.
- A non-editable activity history.

## F. Postponement

- **Postponing** requires a reason. You can optionally give new dates, and flag whether the venue, registration deadline, invitations or delegations are affected, plus notes.
- **Measured automatically:** scheduled and played matches, open invitations, live delegations and entries.
- **Each postponement** gets a `TournamentPostponement` record keeping the previous dates, the state (**new date pending** or **new date confirmed**), who did it and when.
- **New dates** can be confirmed later, and changed again if they slip; each change is a dated history entry. The tournament shows its latest dates, with earlier ones in the history.
- **Resuming** requires confirmed dates, or an explicit "keep the original dates".
- **Repeat postponements** each create a new record.
- **Fixtures** are never moved automatically: the affected count is shown, and rescheduling stays in match management.

## G. Date and venue changes

**Date changes:**
- Need a reason and are validated.
- Event dates must fall within the tournament.
- **Conflicts are found before saving:** scheduled matches outside the new dates, event dates outside them, and other tournaments using the same venue on overlapping dates. They must be acknowledged before the change is saved.
- Every changed field is recorded with old value, new value, who and why.
- Extending the deadline **never reopens** a closed registration. Reopening is its own action, with a reason and a new deadline if the old one has passed.

**Venue changes** (each needs a reason and is recorded):
- **Add:** another venue.
- **Make main venue:** the matches at the old main venue are counted and reported, never moved.
- **Update details.**
- **Remove:** refused while matches are still to be played there. Removed venues are kept as inactive.

## H. Pause and resume

**Pausing:**
- Only possible while the tournament is in progress.
- Needs a category (weather, safety, venue, medical, technical, organisational, other), a reason, and optional impact and notes.
- Records the number of live matches at the time.

**While paused:**
- The dashboard and the public page show the pause.
- **Scoring sync, result submission and result confirmation are blocked** (`assertMatchOperable`, called from live scoring).
- Scores and records stay, and phones keep their queued scores until play resumes.
- Scheduled matches are not cancelled.

**Resuming** returns the tournament to In progress, with notes. A tournament can be paused any number of times; each pause is in the history.

## I. Cancellation

- **Confirmation screen:** explains the consequences, shows impact counts and requires a confirmation box. Needs a reason; notes are optional.
- **Options:** withdraw unanswered invitations, and mark live delegations cancelled. Both are on by default, and the delegations are kept, not deleted.
- **Nothing is deleted:** registrations, delegations, participants, teams, matches, scores, results, documents and history all stay, and administrators can still see them.
- **Public notice:** the public page shows a cancellation notice with the reason.
- **Undoing:** a platform administrator can reopen it, with a reason, back to the stage it was cancelled from. It can also be archived.

## J. Completion and archival

**Completion:**
- The checklist adapts to what exists. Items without data show as "not applicable" and are never required.
  - **Required:** all matches played or cancelled, and no open protests.
  - **Advisory:** results confirmed, final positions, certificates, entries decided, delegations reviewed.
- Organisers can't complete while required items fail. A platform administrator can, with a reason, which is recorded as "completed with outstanding items".
- Completion records `completedAt` and `completedBy`.
- After completion, normal edits are refused. Changes go through a **controlled correction** by a platform administrator, with every field's old value and the reason recorded.

**Archival:**
- From Completed or Cancelled, with a consequences screen and a confirmation box.
- An archived tournament is read-only, searchable and reportable.
- Only a platform administrator can reopen it, with a reason. Nothing is deleted.

## K. Approval

- Switched on per tournament by a platform administrator.
- **Flow:**
  1. An organiser submits. Readiness checks apply, and the submission is stored as a `TournamentReview`.
  2. An optional reviewer is assigned; it must be an active platform administrator.
  3. A platform administrator approves, returns it for changes or rejects it. Comments are required unless approving.
- **Rules:** the submitter can't decide their own submission. If a reviewer is assigned, only they (or a super administrator) decide.
- Every review and decision is kept.

## L. Visibility

| Visibility | Who sees the public page |
|---|---|
| **Private** | Nobody (no public page). No registrations. Staff use the dashboard |
| **Internal** | Signed-in MIT-WPU staff and host-university students only |
| **Public** | Anyone |
| **Invitation-only** | Anyone, but only invited institutions can take part: uninvited delegations are refused |

- Drafts, tournaments under review and approved-but-unpublished tournaments are never public.
- Visibility only narrows access. It never grants access to private documents or participant details.
- New tournaments start **private**. Existing tournaments stay **public**, as they were.

## M. Database

Migration `prisma/migrations/03_tournament_lifecycle` is **additive only**:

| Change | Detail |
|---|---|
| `Tournament` | +24 columns (listed in B, plus `logoKey`/`logoMime`/`bannerKey`/`bannerMime`), all nullable or with a default. New indexes on season, scope, host and start date. Unique `code` |
| `TournamentSport` | Unique (tournament, sport); index on sport |
| `TournamentVenue` | Unique (tournament, venue); `active` and removal fields keep history; index on venue |
| `TournamentActivity` | Append-only timeline (category, action, field, old, new, reason, notes, details, actor). Indexes on (tournament, time) and (tournament, category). The tournament can't be deleted while it has activity |
| `TournamentPostponement` | Structured postponement history; index on (tournament, time) |
| `TournamentReview` | Approval requests; indexes on (tournament, time) and status |

- In total: 5 new tables, 5 foreign keys, 14 indexes. Nothing is dropped or renamed.
- `TournamentStatusChange` (existing) is still the stage history.
- **Backfill** (`upgradeLifecycle`, run by `scripts/upgrade-tms.ts`) on the development database: 2 tournaments got codes, and 15 sport links and 1 venue link were recorded from existing events and fixtures. Statuses and dates were not changed.
- The demo seed's reset list now covers the new tables.

## N. APIs

**`/api/admin/tournaments/[id]/lifecycle`** (use `new` as the id to create):
- POST operations, each checking its own permission for this tournament in the service:
  - wizard, config, add-event, assign-staff, revoke-staff
  - submit, assign-reviewer, decide, publish
  - open-registration, close-registration, advance
  - change-dates, postpone, confirm-dates, resume-postponed, venue
  - pause, resume, cancel, complete, archive, reopen
  - visibility, correct, delete-draft
- GET returns a preview of date conflicts.
- Callers without view access to the tournament get **404**. Ids in the body (assignments) are checked against the tournament.

**`/api/admin/tournaments`** (existing): the `move` operation now relies on the per-move permission inside `transitionTournament`.

**Pages:** `/admin/tournaments`, `/admin/tournaments/new`, `/admin/tournaments/[id]`, `/[id]/edit`, `/[id]/manage?action=…`.

## O. Permissions

**Platform level** (platform administrators): `tournaments.create`, `tournaments.delete_draft`, `tournaments.approve`, `tournaments.reject`, `tournaments.reopen`.

**Tournament level:** `tournaments.view`, `update`, `lifecycle`, `submit_approval`, `publish`, `open_registration`, `close_registration`, `change_dates`, `change_venue`, `postpone`, `pause`, `resume`, `cancel`, `complete`, `archive`, `view_history`, `manage_visibility`, plus `tournament_staff.assign` (this is the "manage staff" permission).

**By role:**

| Role | Lifecycle permissions |
|---|---|
| Tournament administrator | All tournament-level permissions |
| Organiser | All except **cancel** and **archive** |
| Venue coordinator | Change venue, view history |
| Registration officer | View history |

**Scope:** permissions come only from that tournament's assignments. A tournament ID changed in a URL or request gives 404 or 403; this is tested over HTTP.

## P. Notifications

- **Triggered on:** publish, registration opened or reopened, deadline extended, new dates, postponed, venue changed (main venue), paused, resumed, cancelled, completed.
- **In-app (works):** every athlete with an entry gets a notice on their My account page, and an email if email is configured.
- **Institutions:** contacts of live delegations, and their approved representatives, are emailed when email is configured. Otherwise this is recorded as **not configured**.
- **Reporting:** the result (portal notices; email status) is shown after each action and recorded in the activity history. Nothing is reported as sent unless the provider accepted it.
- **Scheduled jobs (Vercel Schedules):**
  - `tournament-lifecycle` runs hourly (`vercel.json`) and calls `/api/cron/lifecycle`.
  - It closes registration at passed deadlines (recorded as done by the system; entries kept).
  - It sends one "registration closes soon" reminder per deadline, 48 hours ahead, and a new one if the deadline is extended.
  - It is safe to run repeatedly.
  - It refuses to run unless `CRON_SECRET` (16+ characters) is set and sent as `Authorization: Bearer …`. **`CRON_SECRET` must be set in Vercel** before it will run.
  - It uses a `path` target. A private `function` target is preferable, but needs the exact build-output path confirmed with `vercel build`, and the Vercel CLI isn't installed here.
- **Not built:** staff have no in-app inbox, so assigned staff aren't notified.

## Q. Files changed

**New:**
- In `src/lib`: `tournament-workflows.ts`, `tournament-list.ts`, `tournament-wizard-data.ts`, `tournament-jobs.ts`, `public-viewer.ts`
- `src/app/api/cron/lifecycle/route.ts`, `src/app/api/admin/tournaments/[id]/image/route.ts`, `src/app/api/tournament-image/[id]/route.ts`, `vercel.json` (schedule)
- `src/components/tournaments/lifecycle-panels.tsx`
- `src/app/(staff)/admin/tournaments/new/page.tsx`, `[id]/edit/page.tsx`, `[id]/manage/page.tsx`
- `src/app/api/admin/tournaments/[id]/lifecycle/route.ts`
- `prisma/migrations/03_tournament_lifecycle/migration.sql`
- Tests: `tests/unit/tournament-lifecycle.test.ts`, `tests/e2e/lifecycle.mjs`, `tests/tour-lifecycle.mjs`
- `docs/PART-3-TOURNAMENT-LIFECYCLE.md`

**Rewritten:**
- `src/app/(staff)/admin/tournaments/page.tsx` (list)
- `src/app/(staff)/admin/tournaments/[id]/page.tsx` (dashboard)

**Modified:**
- `prisma/schema.prisma`, `prisma/seed.ts`
- In `src/lib`: `tournament-lifecycle.ts`, `permissions.ts`, `tournaments.ts`, `public-tournament.ts`, `public-home.ts`, `live-scoring.ts`, `delegations.ts`, `upgrade.ts`
- `src/middleware.ts`
- `src/app/(site)/tournaments/**`
- `src/app/api/admin/tournaments/route.ts`
- Tests: `tests/unit/lifecycle.test.ts`, `tests/unit/tournament-e2e.test.ts`, `tests/unit/access-control.test.ts`, `tests/e2e/run.mjs`

**Removed:** `src/components/admin/tournaments-panel.tsx`, replaced by the list, wizard, dashboard and workflow pages. It is still in git history.

## R. Testing

- **Unit tests against a real database:** **80 / 80 passed**. 15 are new for this part (including scheduled jobs, images and event dates), covering:
  - workflow-aware state machine and the status mapping
  - time-zone conversion
  - wizard: create needs platform permission; draft steps; validation (end before start, deadline after end, bad time zone); duplicate warning; history
  - publish readiness; other tournament's organiser refused
  - registration: needs a future deadline; deadline sweep closes it; reopen needs a reason and a new deadline
  - date changes: reason, validation, fixture conflict must be acknowledged, old values kept, fixtures untouched, deadline extension doesn't reopen
  - postponement: without a date, resume refused until confirmed, original dates kept, repeated, athlete notified, no false email claim
  - venues: add, set main (affected match reported), removal refused, other organiser refused
  - pause and resume: only in progress, scoring blocked and scores kept
  - completion checklist, admin override, edits locked, controlled correction
  - archive and reopen permissions
  - approval: organisers can't approve, comments required, no self-approval, return and approve
  - visibility: private, internal and public on the public page; cancellation keeps records; public cancellation notice; timeline
- **Updated older tests:** four existing tests were changed for intended rule changes: archiving cancelled tournaments, pausing only when in progress, permissions checked inside the service, and the new publish requirements.
- **Browser and HTTP tests against a production build:** **112 / 112 passed** on a fresh seed. The new `lifecycle` suite has 8 steps:
  - wizard over HTTP (official and anonymous refused)
  - **cross-tournament attacks refused with 404**
  - publish, registration and a recorded date change
  - postpone without a date → public notice → confirm → resume
  - pause and resume with public notice; completion; organisers can't archive or reopen
  - visibility on the public page
  - screens: list views, wizard creates a draft, dashboard sections, the "not available" guard, cancellation consequences
- **Typecheck, lint and production build:** clean.
- **Screenshots:** `docs/tour/20-…` to `24-….png`.

## S. Limitations

- **Email isn't configured**, so lifecycle notices reach athletes in the portal only, and institutions aren't emailed. This is shown after every action.
- **Scheduled jobs need `CRON_SECRET`** to be set in Vercel. Until then, deadlines still close the first time a list or dashboard loads after them. Tournaments are deliberately **never started automatically**: starting needs an organiser's readiness decision.
- **Logo / banner:** JPG, PNG or WebP up to 3 MB, stored privately, served by `/api/tournament-image/[id]` only while the public page may be seen (or to the tournament's staff).
- **Visual distinction:** the detailed stages under Upcoming and Completed are shown as text after the status ("Completed · Results verified"), not as separate colours.
- **Integration points only (future modules):**
  - Fixture rescheduling after postponement or a venue change (counts are reported).
  - The registration module's own reaction to closing (it already reads the stage).
  - Results and certificates during completion (the checklist reads what exists).
- **Staff have no in-app notification inbox.**

## T. Manual testing guide

Commands are in section 14 of the Part 1 document.

1. Sign in as `admin@mitwpu.example` / `Admin@12345`.
2. **Tournaments → New tournament.** Fill in step 1 and save; the draft now exists. Continue through the steps:
   - Step 3: try an end date before the start, and see the error.
   - Step 5: assign `official@mitwpu.example` as Organiser.
   - Step 6: add an event.
   - Step 7: review, then Publish.
3. Sign in as the official. **Tournaments** lists only that tournament. Open it, then **Open registration**, then **Change dates** (give a reason). Check **Earlier dates** on the dashboard.
4. **Postpone** without new dates. The public page shows "postponed". Then **Confirm new dates**, then **Resume after postponement**.
5. As admin: **Other stage change… → In progress** (give a reason). As the official: **Pause** (Weather). Scoring on `/score` is now refused. Then **Resume**.
6. **Complete:** read the checklist and confirm. As admin: **Archive** (read the consequences), then **Reopen** with a reason.
7. **Visibility → Private:** the public page is gone. Set it back to Public.
8. **Scope check:** sign in as `medical@mitwpu.example` (not assigned) and open the tournament's URL: access is refused.
9. **Approval:** in a new draft, step 6, tick "needs approval". Submit as the organiser; approve or return it as a different administrator.

## U. Completion checklist

| Feature | Status |
|---|---|
| Tournament entity (identity, independent classification, dates, location, administration, configuration) | Fully implemented and tested |
| Lifecycle state machine (13 statuses, configurable workflow, controlled transitions, per-move permissions) | Fully implemented and tested |
| Creation wizard (7 steps, server drafts, browser autosave, validation, review, save / submit / publish) | Fully implemented and tested |
| Tournament list (views, search, filters, sort, pagination, scoped) | Fully implemented and tested |
| Tournament dashboard (overview, dates, venues, staff, delegations, warnings, quick actions, history) | Fully implemented and tested |
| Postponement (pending / confirmed, history, repeated, impact) | Fully implemented and tested |
| Date changes (validation, conflicts, history, no silent reopen; tournament and event dates on screen) | Fully implemented and tested |
| Venue changes (add / main / details / remove with checks, history) | Fully implemented and tested |
| Pause / resume (reasons, public notice, scoring gate) | Fully implemented and tested |
| Cancellation (consequences, options, nothing deleted, public notice) | Fully implemented and tested |
| Completion (adaptive checklist, override, lock, controlled correction) | Fully implemented and tested |
| Archival and controlled reopening | Fully implemented and tested |
| Approval workflow (reviewer, decisions, no self-approval, history) | Fully implemented and tested |
| Visibility (private / internal / public / invitation-only) | Fully implemented and tested |
| Activity history | Fully implemented and tested |
| In-app notifications to athletes | Fully implemented and tested |
| Email notifications | Implemented but not active (needs email configuration); reported honestly |
| Scheduled jobs: deadline closing, closing-soon reminders | Fully implemented and tested (needs `CRON_SECRET` set in Vercel to run there) |
| Automatic tournament start | Not implemented, by design (an organiser decides) |
| Logo / banner upload and display | Fully implemented and tested |
| Production migration | Written (additive); **not run** |
