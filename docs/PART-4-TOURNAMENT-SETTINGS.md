# Part 4 — Tournament Settings & Rules

Status: **complete** (30 Nov 2026). Not committed or deployed. The live database is untouched; migration `04_tournament_settings` is written but not applied (see `docs/PRODUCTION-MIGRATION-PLAN.md`). Part 5 (Registration Management) has not been started.

## A. Architecture audited

What existed before Part 4:

- **Configuration on `Tournament` itself:** free-text rules and terms, a `requiredDocs` list, an entry fee, an age cut-off date and a governing-body text field (added in the Part 3 wizard).
- **Hardcoded AIU logic:**
  - A tournament scope value `AIU` (shown as "AIU-affiliated").
  - In `submission.ts`, an AIU block: when the scope was AIU, every entry needed an AIU student ID and an AIU card.
  - In `verification-checklist.ts`, a fixed AIU checklist item.
  - AIU hints in the tournament settings form and in the student registration form ("required for AIU tournaments").
- **Missing:** governing bodies as records, a rulebook library, structured eligibility, team, registration and format settings, deadlines other than the registration window, configuration versioning, and any approval of settings.
- **Reused, not duplicated:** Part 1 RBAC (`can()` with tournament scope), the Part 2 institution registry (host and co-hosts), Part 3 activity timeline, notifications and lifecycle phases, and the existing `Event`, `Sport` and `AgeCategory` tables.

## B. Tournament settings

One page per tournament, `/admin/tournaments/[id]/settings`, with 12 tabs:

| Tab | What it holds |
|---|---|
| General | Participation scope and options; host and co-host institutions; organiser and sports department contacts |
| Governing body & rulebooks | Linked governing bodies and their role; applied rulebooks (confirm, remove); adding a rulebook |
| Rules | Structured rules with category, rulebook reference and order |
| Sports & events | The tournament's events: name, category, age group, entry and squad limits; adding events |
| Eligibility | Criteria, with the checklist they generate |
| Registration | Modes, late registration, capacities, waitlist, fee and the "payment required" flag (configuration only) |
| Teams | Team and squad sizes, captain and manager, composition, replacement and substitution rules |
| Format | Competition format and its parameters; the reason when no official rulebook is available |
| Documents | Documents, declarations, consents and forms required, and who they apply to |
| Deadlines | Each deadline with its history |
| Review & publish | Problems, changes since the last version, approval, publishing, JSON export |
| History | Published versions; any version can be opened read-only (`&v=N`) |

**How editing works:**
- Every save is validated with zod on the server.
- The settings record is the **draft**. Publishing freezes a numbered **version**.
- Registration and verification read the published version, or the draft if the tournament has never published one.
- Edits are refused once a tournament is completed, cancelled or archived, and while settings wait for approval.
- The form marks unsaved changes. Every action shown on screen is wired to a working endpoint.

## C. Participation scope

**Scopes** (`TOURNAMENT_SCOPES`): Internal, Inter-college, Inter-university, Open, Invitational, National, International, Other. AIU is not a scope (see E).

**Options:** eligible institution types, a list of allowed institutions from the registry, invitation required, public registration, institution approval required, delegation required, separate workflows, and notes.

**Validation:**
- **Internal:** refuses invitations, delegations, institution lists, institution approval and the delegation or invitation registration modes. This is tested.
- **Invitational:** forces "invitation required".
- **Other:** needs a label.
- **Private tournaments** can't open registration.
- **Scope and governing body are independent.** An inter-university tournament doesn't need a governing body, and linking one doesn't change the scope.

## D. Governing body

- **Catalogue (`GoverningBody`):** name, short name, type (university authority, national federation, state association, international federation, organiser, other), website and notes. Only users with `tournament_settings.manage_rulebooks` can add to it, which by default means platform administrators. Duplicate names are refused.
- **Links (`TournamentGoverningBody`):** a tournament can link none, one or several bodies. Each link has a role: governing, sanctioning, co-governing, or rules source only.
- **A link adds no requirement.** It does create one publishing check: a governing body linked with no rulebook applied blocks publishing, unless the organiser records why the official rules aren't available (Format tab, `rulebookUnavailableReason`).
- **Wording:** the platform shows "Governing body" or "Rules source". It never shows "approved by", "affiliated with" or "sanctioned by" unless the organiser types such text.

## E. AIU

**Hardcoded AIU logic removed or changed:**

| Where | Before | Now |
|---|---|---|
| `src/lib/tournaments.ts` | `AIU` scope ("AIU-affiliated") | Removed. Inter-university is a scope; AIU can be linked as a governing body |
| `src/lib/submission.ts` | Scope AIU ⇒ AIU student ID and AIU card required for every entry | Requirements come from the tournament's published configuration only: document requirements, plus criteria evaluated automatically (BLOCK failures stop the entry) |
| `src/lib/verification-checklist.ts` | Fixed AIU item | The checklist is generated from configured criteria and requirements. The AIU item appears only on older records that already have it |
| `src/lib/eligibility.ts` | Fixed cut-off rule | Uses the tournament's configured `ageCutoffDate` when one is set |
| `academic-step.tsx` (student registration) | "Required for AIU tournaments" | "Only if a tournament you enter requires it" |
| `tournament-settings.tsx`, wizard | AIU hint; `requiredDocs` text field | Hint removed; links to the Settings page |
| `prisma/schema.prisma` comments | AIU claims | Rewritten |

**Existing data (`upgradeSettings`, safe to re-run):**
- Any tournament still scoped `AIU` is moved to Inter-university.
- AIU is linked as its governing body; a catalogue entry is created if none exists.
- The AIU student ID criterion and AIU card requirement that the old code enforced are recreated as configured items marked **"needs confirmation"**. Publishing is blocked until the organiser confirms or removes each one against the applicable rulebook.
- Dev database: 0 AIU tournaments, so nothing was moved. The live database has not been run.

**Explicit confirmation:** no universal AIU eligibility assumptions remain.
- No age limit, team size, document, ID or status is required because a tournament is AIU-related.
- Linking AIU implies nothing.
- The platform never claims AIU approval, affiliation, compliance or authorisation.
- A unit test enforces this. It scans `src/` for an AIU scope, AIU checks and fixed age limits, and it checks that linking AIU creates no criteria or requirements. The e2e suite repeats the second check over HTTP.

## F. Rulebooks

- **Library (`Rulebook`, page `/admin/rulebooks`):**
  - Fields: title, governing body, sport, version, year or edition, document type (official rulebook, regulations, circular, organiser's rules, other), effective and expiry dates, official source URL, scope, notes.
  - The uploaded file goes to the platform's private file storage, with its SHA-256 fingerprint recorded. The limit is 15 MB, PDF or image.
- **Statuses:** Draft → Uploaded → Under review → Verified → Approved for tournament use, plus Superseded and Archived.
  - Only the listed moves are allowed.
  - The uploader can put a rulebook under review but can't verify their own upload.
  - Verified and approved rulebooks are **frozen**: their details and file can't change.
- **Versioning:** a new version points to the previous one (`previousVersionId`). Verifying it marks the old one Superseded (`supersededById`).
- **Who can add:**
  - Library administrators (`manage_rulebooks`).
  - A tournament's organiser (`manage_rules`) for their own tournament. This starts unverified.
- **Tournament linking (`TournamentRulebook`):**
  - Applying a rulebook stores a **snapshot**: title, version, edition, source, status and file fingerprint at that moment.
  - The organiser must **confirm** it before publishing.
  - Drafts and superseded rulebooks can't be applied.
  - Removing a rulebook keeps the link with `detachedAt` for history.
  - A later new version in the library doesn't change tournaments already using the old one. They show it as superseded (a warning) until the organiser applies the new one.
- **File access:** library administrators, the uploader, and staff who can view a tournament that uses the rulebook. Everyone else gets 404.

## G. Rules

- **`TournamentRule`:** category (competition, participation, eligibility, registration, team composition, substitution, match, scoring, disqualification, conduct, protest, medical, other), title, text, an optional rulebook and section reference, optional sport or event, and an order.
- **Informational vs structured:**
  - Rules are informational text shown to staff and participants.
  - Anything the platform should enforce is entered as an eligibility criterion (H), a document requirement (M), or a team or registration setting (I, J), each with a `ruleSource` reference.
  - Rules themselves are never parsed or enforced automatically.
- **Changes:** reordered with up and down buttons. Locked while settings wait for approval.

## H. Eligibility configuration

**`TournamentCriterion`:** name, category, description, rule source, sport or event scope, participant category, validation method, verifier, failure handling (block, flag, warn), and kind-specific parameters.

**Kinds:**
- **Age on a cut-off date** (`AGE_RANGE`): minimum and/or maximum age plus an explicit cut-off date. There is no default.
- **Profile field present** (`PROFILE_FIELD`): AIU student ID, NSRS ID, APAAR ID or PRN.
- **Institution verified in the registry** (`INSTITUTION_VERIFIED`).
- **Manual check** (`MANUAL`): evidence or confirmation by a person.

**Validation:**
- Age criteria need a minimum or maximum and a valid cut-off date.
- A duplicate criterion is refused, and so is a conflicting age rule for the same scope.
- Every value is entered by the organiser from the rulebook. Nothing has a built-in default.

**Generated checklist:** `checklistFrom(config, event)` produces one item per applicable criterion and requirement. It is shown on the Eligibility tab, used by the verification desk (`requiredItems`), and drives entry submission.

**Automatic evaluation:** `evaluateAutomatic` checks the first three kinds against the athlete's record. BLOCK failures stop submission; FLAG and WARN failures reach the verification desk.

**Legacy tournaments:** a tournament with nothing configured keeps the baseline desk checks it had before Part 4.

## I. Registration settings

**Settings:**
- Modes: individual, team, through delegations, invited institutions only, open.
- Late registration and its deadline, validated to fall after the normal close and before the start.
- Registration, participant, team and institution capacities.
- Waitlist.
- Entry fee and "payment required". These are **configuration only**: no payment is processed.

**Validation:**
- At least one mode is required before publishing.
- Modes must suit the scope (internal: no delegation or invitation).

**Note:** enforcement of modes, capacities, waitlist and late registration at the point of registration belongs to Part 5 (see U). Today these settings are stored, validated, versioned and shown.

## J. Team settings

**Settings:** minimum and maximum team size, starters, substitutes, squad size, captain required, manager required, same-institution rule, and composition, replacement and substitution rules (text).

**Validation:**
- Minimum ≤ maximum.
- Starters + substitutes ≤ squad.
- A warning when an event's squad limits conflict with the tournament's team sizes.

**No universal team size:** every value is blank until the organiser enters it.

## K. Sports & Events

- **Catalogue:** the existing `Sport` catalogue and the Sports & events admin page are unchanged.
- **Per tournament:**
  - Add an event: sport, name, category, age group.
  - Edit an event: name, category, age group, maximum entries, squad minimum and maximum.
  - A duplicate name, sport and category is refused.
  - Lowering capacity below the entries already received gives a warning.
- **Scoping:** criteria, requirements and rules can be scoped to a sport or event of this tournament. One from another tournament is refused.

## L. Competition formats

- **Formats:** knockout, round robin, league, group stage, groups then knockout, best-of series, points-based, time-based, distance-based, judge-based, custom (with a description).
- **Parameters:** best of N, number of groups, qualifiers per group, notes.
- **Integration:** the format is stored in the published configuration and shown to staff. The existing fixture generator doesn't read it yet; organisers still choose the draw type there (see U).

## M. Documents & Declarations

- **`TournamentRequirement`:**
  - Kinds: document, declaration, consent, form.
  - Fields: name, description, required or optional, the participant category and sport or event it applies to, accepted formats, a template URL, the rule source, and "needs confirmation" (set only on migrated items).
- **Integration:**
  - Entry submission requires the configured documents.
  - The verification checklist includes them.
  - A tournament with nothing configured falls back to its old `requiredDocs` list.
  - PAYMENT appears on the checklist only when there is a fee.
- **Migration:** existing `requiredDocs` were copied into requirements by `upgradeSettings`.

## N. Deadlines

- **`TournamentDeadline`:** invitation response, delegation submission, late registration, documents, team submission, squad finalisation, replacements, appeals, other. Each has a local date and time in the tournament's time zone and an optional sport or event.
- **Validation:**
  - Ordered deadlines must follow invitation → delegation → documents → team → squad → replacements.
  - Deadlines must fall before the tournament ends, and those that should be before the start must be.
  - Registration-window rules from Part 3 still apply.
- **History:**
  - After the first publish, any change needs a reason.
  - Each change is logged on the tournament timeline (category DEADLINE, with old value, new value and reason), and affected representatives and staff are notified.
  - Removed deadlines are logged the same way.

## O. Versioning

- **States:** draft → (pending approval → approved) → published. Any edit returns the settings to draft.
- **Publishing:**
  - Freezes a full snapshot (`buildSnapshot`) as `TournamentConfigRevision` (version N, kind PUBLISHED, author, reason, snapshot JSON).
  - Versions are never overwritten or deleted.
  - Version 2 onwards needs a reason.
- **Impact warnings:**
  - Before publishing, `configImpact` counts the entries, teams and delegations already submitted.
  - If there are any, the server returns 409 with the impact and the list of changes. The organiser must confirm before the version is published.
  - Affected people are notified.
  - **Existing entries are never changed or invalidated automatically.**
- **Approval (optional, per tournament):**
  - Administrators turn it on.
  - The organiser submits; a reviewer with `tournament_settings.approve` approves, or rejects with comments. Nobody can decide on their own submission.
  - The organiser can withdraw a submission.
  - Settings are locked while pending.
- **Reading:** `effectiveConfig` (published, else draft), `configAtVersion`, the History tab, and JSON export (published or draft, audited).

## P. Permissions

**Tournament-scoped (`can(staff, perm, {tournamentId})`):** `tournament_settings.view`, `create`, `update`, `submit_approval`, `publish`, `manage_rules`, `manage_eligibility`, `manage_registration`, `manage_team_rules`, `manage_events`, `manage_deadlines`, `view_history`, `export`.

**Platform:** `tournament_settings.approve` and `tournament_settings.manage_rulebooks`.

**Default roles:**
- ORGANIZER: all tournament-scoped permissions, for their own tournaments only.
- REGISTRATION_OFFICER: view, view history and export.
- VERIFICATION_OFFICER: view.
- Platform administrators: everything.

**Enforcement:**
- Every service function checks the specific permission for that tournament.
- Callers who can't view the tournament get **404**, so a tournament's existence isn't revealed.
- A refusal is audited as ACCESS_DENIED.
- The middleware now lets staff roles reach `/api/admin/rulebooks`; the route then applies the library, uploader or tournament check.

**Tested:**
- Another tournament's organiser is refused (404).
- Anonymous callers are refused (401).
- An organiser can't change approval rules, add to the catalogue, verify a rulebook or approve their own settings.

**Removed:** a `manage_sports` permission was drafted but nothing used it, so it was removed (Part 1 rule: no unused permissions).

## Q. Database

**New tables (11), migration `prisma/migrations/04_tournament_settings`:**

| Table | Purpose | Keys and indexes |
|---|---|---|
| `TournamentSettings` | Draft sections (JSON), state, approval fields, published version | Unique `tournamentId` |
| `GoverningBody` | Catalogue | Unique name |
| `TournamentGoverningBody` | Tournament ↔ body with role | Unique (tournamentId, governingBodyId) |
| `Rulebook` | Library, file, status, version chain | Unique fileKey; governingBodyId; status |
| `TournamentRulebook` | Applied rulebook and snapshot, confirmation, detach | tournamentId |
| `TournamentRule` | Structured rules | (tournamentId, active, sortOrder) |
| `TournamentCriterion` | Eligibility criteria | (tournamentId, active) |
| `TournamentRequirement` | Documents, declarations, consents, forms | (tournamentId, active) |
| `TournamentDeadline` | Deadlines | (tournamentId, kind) |
| `TournamentInstitutionRole` | Host and co-host institutions | Unique (tournamentId, institutionId, role) |
| `TournamentConfigRevision` | Frozen versions and approval records | Unique (tournamentId, version, kind); (tournamentId, createdAt) |

**Foreign keys and deletes:**
- Tournament-owned rows cascade with the tournament.
- Revisions use RESTRICT, so history can't be deleted by accident.
- Rulebooks applied to a tournament are protected (RESTRICT).
- **Existing tables:** no column is added, changed or dropped.

**How the migration was produced:**
- It is the Postgres diff between the committed schema (which matches migrations 0–3) and the current schema.
- Checked: 11 `CREATE TABLE` statements; no DROP; no ALTER of an existing column.
- Dev and test databases were updated with `db push`.

**Production:** this runs after the catch-up and history steps in the migration plan, followed by `npm run tms:upgrade`. Not applied; it waits for your backup.

## R. APIs / server actions

- **`POST /api/admin/tournaments/[id]/settings`** — operations:
  - Sections and links: `section`, `institution-role`, `governing-body`.
  - Rulebooks: `create-rulebook`, `attach-rulebook`, `confirm-rulebook`, `detach-rulebook`.
  - Rules: `rule`, `remove-rule`, `move-rule`.
  - Eligibility and documents: `criterion`, `remove-criterion`, `requirement`, `remove-requirement`.
  - Deadlines: `deadline`, `remove-deadline`.
  - Events and fees: `event`, `add-event`, `age-cutoff`, `fee`.
  - Versions and approval: `publish` (with `reason`, `confirmImpact`), `submit`, `withdraw`, `decide`, `requires-approval`.
- **`GET /api/admin/tournaments/[id]/settings`:** publishing problems (errors and warnings). With `?export=1` it returns the published configuration as JSON; with `?export=draft`, the draft. Exports are audited.
- **`POST /api/admin/rulebooks`:** `governing-body`, `create`, `update`, `status`.
- **`/api/admin/rulebooks/[id]/file`:** POST uploads the file; GET downloads it (access checked).
- **Services:**
  - `src/lib/tournament-settings.ts`: sections, catalogue, rulebooks, rules, criteria, requirements, deadlines, events.
  - `src/lib/tournament-config-versions.ts`: snapshot, diff, impact, problems, publish, approval, effective config, checklist, evaluation, upgrade.

## S. Files changed

**New:**
- Services: `src/lib/tournament-settings.ts`, `src/lib/tournament-config-versions.ts`.
- Routes: `src/app/api/admin/tournaments/[id]/settings/route.ts`, `src/app/api/admin/rulebooks/route.ts`, `src/app/api/admin/rulebooks/[id]/file/route.ts`.
- Pages: `src/app/(staff)/admin/tournaments/[id]/settings/page.tsx`, `src/app/(staff)/admin/rulebooks/page.tsx`.
- Components: `src/components/tournaments/settings-panels.tsx` (SectionForm, EntityList, ActButton, PublishPanel, RulebookUpload).
- Database: `prisma/migrations/04_tournament_settings/migration.sql`.
- Tests and tours: `tests/unit/tournament-settings.test.ts`, `tests/e2e/settings.mjs`, `tests/tour-settings.mjs`.
- Screenshots: `docs/tour/25` to `31`.

**Modified:**
- Schema and seed: `prisma/schema.prisma`, `prisma/seed.ts` (reset list; refuses non-SQLite unless `ALLOW_DEMO_SEED=1`).
- Library: `src/lib/permissions.ts`, `src/lib/tournaments.ts`, `src/lib/submission.ts`, `src/lib/verification-checklist.ts`, `src/lib/eligibility.ts`, `src/lib/upgrade.ts`.
- Middleware: `src/middleware.ts`.
- UI: `src/components/admin/tournament-settings.tsx`, `src/components/tournaments/lifecycle-panels.tsx`, `src/components/register/steps/academic-step.tsx`, `src/components/layout/staff-shell.tsx` (Rulebooks in the nav), `src/app/(staff)/admin/tournaments/[id]/page.tsx` ("Settings & rules" link).
- Tests and docs: `tests/unit/registration.test.ts`, `tests/e2e/run.mjs`, `docs/PRODUCTION-MIGRATION-PLAN.md`.

## T. Testing

**Unit (`npm run test:unit`): 90/90 pass.** That includes 10 new Part 4 tests:
1. AIU is not hardcoded: no AIU scope, no AIU checks or fixed age limits in the code, and linking AIU implies nothing.
2. Participation scope: an internal tournament can't take external institutions; invitational forces invitations.
3. Host and co-hosts come from the registry; scope is separate from governing body.
4. Governing bodies: the library is admin-only; duplicates are refused; a tournament can have several or none.
5. Rulebooks: upload, review, freeze, a new version supersedes, and tournaments keep their snapshot.
6. Eligibility: entered values only, validated, conflicts refused, sport-specific, evaluated automatically.
7. Documents, team settings, events and deadlines are validated.
8. Versions: publish freezes, later edits stay draft, impact needs confirmation, history is kept.
9. Approval workflow and cross-tournament protection.
10. Existing tournaments: the old AIU scope is migrated to configured, needs-confirmation requirements.

The registration test's AIU case was rewritten: an AIU ID is **not** required unless configured.

**End-to-end (fresh seed, fresh production build, real HTTP and browser): 119/119 pass.** The new settings suite (7 steps) covers:
- Scope refusals (other organiser 404, anonymous 401, organiser 403 on approval rules).
- An internal tournament refusing external options.
- AIU linked with no requirements invented and publishing blocked until a rulebook is applied.
- The rulebook flow: organiser uploads, organiser can't verify, administrator verifies, organiser applies and confirms, another organiser can't open the file.
- An age criterion needing a cut-off date; publishing v1; a draft edit not changing v1; v2 needing a reason.
- Every tab and the library page rendering.

**First run: 116/119.** The organiser's rulebook upload was blocked by the middleware's admin-only `/api/admin` rule; two later steps failed as a result. After the middleware fix and a rebuild, the run passed 119/119.

**Final checks** (after removing the unused permission): unit 90/90; `tsc --noEmit` clean; production build compiles. Lint reports 0 errors and 3 warnings, all unused variables in older test helper files (`tests/e2e/.artifacts/*`, `tests/unit/lifecycle.test.ts`).

## U. Limitations

- **Stored and versioned, but not yet enforced:**
  - Registration modes, capacities, waitlist and late registration.
  - Team sizes and the captain and manager rules.
  - These are enforced at registration in **Part 5**. Today they are validated, versioned and shown.
- **Competition format:** not read by the fixture generator yet.
- **Rules:** informational; nothing parses rulebook text.
- **Payment:** a configuration flag only. No payment processing, by instruction.
- **Rulebook storage:** files use the existing private storage (local disk in development; the private Supabase Storage bucket when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, which Vercel needs). They are served only through the access-checked route.
- **Production:** migration 4 and `tms:upgrade` are not applied. The backup comes first (you said "Not yet").
- **Notifications:** sent in-app. Email delivery still needs the sending domain configured (open from Part 3).
- **Rulebook verification is a human step.** "Verified" means a platform administrator checked the document against its official source. It isn't an external certification.

## V. Manual testing guide

1. Reseed and start the e2e server: `npm run test:e2e:db`, then start `mitwpu-platform-e2e` (port 3322). Sign in as the admin (`admin@mitwpu.example`).
2. **Tournaments → New tournament.** Create one with scope Inter-university, then open **Settings & rules** from its dashboard.
3. **Rulebooks** (side nav): add a governing body, e.g. AIU with its website. Note that nothing else changes.
4. **Settings → Governing body & rulebooks:** link the body. Then **Review & publish**: publishing is blocked with "no rulebook is applied". There are no AIU criteria or documents.
5. On the same tab, add a rulebook (title, version, source) and upload a PDF. In **Rulebooks**, move it to Under review, then Verified. A rulebook can't be verified by the person who uploaded it, so use a second admin account or a library administrator.
6. Back in Settings, apply the rulebook, then **Confirm** it.
7. **Eligibility:** add an age criterion without a cut-off date (refused), then with one. The checklist below updates.
8. **Registration:** choose at least one mode. **Documents:** add a declaration.
9. **Review & publish:** publish version 1. Edit something; the published version is unchanged (Download published JSON). Publish again: a reason is now required.
10. **History:** open version 1 read-only.
11. Create an Internal tournament and try invitations or the delegation mode on its General or Registration tab: both are refused.
12. Sign in as the official (an organiser of tournament 1 only) and open another tournament's settings URL: not found.
13. As an administrator, turn on "Require approval for these settings". As the organiser, submit; edits are now locked. As the administrator, approve or reject with comments.
14. **Deadlines:** add delegation and documents deadlines in the wrong order (refused). After publishing, change one: a reason is required, and the change appears on the tournament timeline.

## W. Completion checklist

| Feature | Status |
|---|---|
| Settings page with 12 tabs | Fully implemented and tested |
| Participation scope and validation (internal / invitational / other) | Fully implemented and tested |
| Host and co-host institutions from the registry | Fully implemented and tested (unit) |
| Governing body catalogue and tournament links | Fully implemented and tested |
| AIU de-hardcoding (scope, submission, checklist, copy) and migration of old AIU data | Fully implemented and tested |
| Rulebook library: upload, fingerprint, statuses, freeze, versions, supersede | Fully implemented and tested |
| Rulebook snapshot on tournaments, confirm, detach | Fully implemented and tested |
| Structured rules (add, edit, reorder, remove) | Implemented but not fully tested (unit-level only; no e2e step) |
| Eligibility criteria, generated checklist, automatic evaluation at submission | Fully implemented and tested |
| Documents and declarations, used by submission and verification | Fully implemented and tested |
| Registration settings (stored, validated, versioned) | Fully implemented and tested |
| Registration settings enforced during registration | Not implemented (Part 5) |
| Team settings (stored, validated) | Fully implemented and tested (unit) |
| Team settings enforced at team submission | Not implemented (Part 5) |
| Sports & events configuration per tournament | Implemented but not fully tested (unit-level only) |
| Competition format configuration | Partially implemented (stored, not used by the fixture generator) |
| Deadlines: validation, reasons, timeline history, notifications | Fully implemented and tested (unit) |
| Versioning: draft, published, history, diff, impact confirmation | Fully implemented and tested |
| Optional approval workflow | Fully implemented and tested (unit) |
| Tournament-scoped permissions and 404 for out-of-scope callers | Fully implemented and tested |
| JSON export (published, draft), audited | Fully implemented and tested |
| Payment processing | Not implemented (by instruction) |
| Production migration applied | Not implemented (waiting for backup) |
