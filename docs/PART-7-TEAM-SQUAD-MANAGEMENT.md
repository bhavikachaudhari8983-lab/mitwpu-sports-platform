# Part 7 — Team & Squad Management: implementation report

Status: **complete against the full brief (sections 1–25)**, 30 Nov 2026. Not committed or deployed. The live database is untouched: migration `07_team_squad_management` is written but not applied. Part 8 has not been started.

The first pass was built from a brief that stopped in section 15. After the full brief arrived, I compared every section with what was built and added the missing parts: scoped locking, the captain-selection deadline, dashboards, the team profile, team documents, combined team status, withdraw / disqualify / eliminate, institution grouping, re-review after eligibility changes, notifications, a race-condition guard, the Part 8/9 integration points and the extra tests. This report covers the finished state.

## 1. What was implemented

- **Teams and identity.** The existing team record now carries everything section 3 lists:
  - reference, name, tournament, sport, event, institution record, linked registration;
  - manager, captain, **vice-captain**, **logo or photo**, **description**;
  - the squad, split into starting lineup, bench, substitutes and reserves, with positions and shirt numbers;
  - registration status, eligibility (members' verification), **squad status**, **combined team status**;
  - created, updated, created by, approved by and when;
  - full history.
- **Team types.**
  - Several teams per institution, event or category, unless the tournament sets a "teams per institution" limit.
  - Men's, women's and mixed events.
  - External university teams through delegations or linked team managers.
  - Internal MIT-WPU teams where the participation rules allow.
- **Team managers.**
  - Assigned or changed by the institution's representative or the organiser; the manager must belong to the team's own institution.
  - **New:** organisers can link a team-manager account to its institution record (Admin → Users).
  - Managers see their teams on a dashboard and build, submit and maintain squads.
  - Every restriction in section 5 is enforced on the server.
- **Squad rules from Part 4 and the event.**
  - Settings: minimum and maximum players, squad size, starters (exact, or minimum and maximum), substitutes, reserves, match-sheet maximum, captain and vice-captain required, allowed and mandatory positions, minimum per gender (mixed events), same institution, replacement limit, replacements after lock, changes after approval, one or several teams per player per event, overrides allowed.
  - With nothing configured, the squad shows **"Squad rules not configured — sizes can't be checked"** instead of inventing limits.
- **Player selection.** Players come only from existing registered athletes. Each shows name, Sports ID, gender, profile status, eligibility, registrations in the tournament and current team. Every refusal is spelled out: registration not submitted, rejected, other institution, already in another team, category or age, ineligible (with reasons), participation limit.
- **Validation summary.** Every rule is shown as satisfied / to fix / check / info, including "2/3 verified" and "1/2 substitutes selected", ending with "Remaining issues: …". The squad status follows it automatically while editing: Not started → Draft → Incomplete ⇄ Ready.
- **Squad statuses.** Not started, Draft, Incomplete, Ready for submission, Submitted, Pending review, Correction required, Resubmitted, Approved, Rejected, Locked, Withdrawn. Transitions are controlled and atomic, and each is recorded.
- **Combined team status** (`teamStatusOf`): Draft, Registered, Pending approval, Squad pending, Squad approved / Approved, Locked, Active, Withdrawn, Disqualified, Eliminated, Completed (plus Rejected and Waitlisted from the registration). Registration, squad and tournament stage keep their own statuses; this view combines them.
- **Organiser review.**
  - List: dashboard tiles, an institution breakdown, grouping by institution, search, and filters (institution, sport, event or category, squad status, eligibility, needs re-review).
  - Team profile: approve, reject, request correction (with deadline), lock, unlock (permission and reason), comments, captain designation (with reason), mark eliminated, withdraw or disqualify (with impact).
  - Approval re-checks every requirement in section 12. An invalid squad is refused unless the tournament allows overrides and the organiser has `teams.override` and gives a reason; the rule, user, time and reason are recorded and audited.
- **Replacements:** see section 8 below.
- **Changes after approval.** Before lock, the squad can be reopened for re-approval where the tournament allows it. After lock, only a replacement or an authorised unlock (with reason). Versions show the original, current and every earlier squad with their differences.
- **Locks and deadlines.**
  - Lock one team, one event or category, one sport, or the whole tournament. Only that scope is locked; squads not yet approved are listed and left alone.
  - Deadlines: squad submission (blocks submission), **captain selection (new: managers stop; organisers may still designate, with a reason, recorded)**, final roster (blocks edits; the hourly job locks approved squads of that event and tells organisers about any not approved), replacements (blocks new requests).
  - The match-day lineup deadline is stored and shown; applying it belongs to match operations (Part 9).
  - All deadlines and the lock state are shown on the team page.
- **Dashboards.**
  - **Team manager** (My teams; representatives use Portal → Teams): team, tournament, sport and event, institution, squad size, eligibility, registration and squad status, replacement requests, deadlines and **actions required**.
  - **Organiser** (Teams & squads): total, registered, submitted, pending approval, approved, incomplete, corrections, pending replacements, eligibility problems, locked, re-review, withdrawn, and an institution breakdown.
- **Team profile.** Overview, team information, institution, manager, captain and vice-captain, squad table, then starting lineup / substitutes and bench / reserves / not placed, eligibility per player, team documents, replacement requests, squad versions, approval history and activity history.
- **Team documents.** The Part 5 team requirements (declarations, authorisations, consents, sports documents) on the team page, with secure storage, uploader and time, review status, re-upload with earlier versions kept, and access only through the checked route. Replacement supporting documents are stored the same way.
- **Withdrawal, disqualification, elimination.**
  - Withdraw requires `registrations.withdraw`; disqualify requires `registrations.reject`; eliminate requires `teams.manage`.
  - Each records the reason, who and when, plus the impact: scheduled, live and completed matches, placings, certificates. A team in a live match can't be withdrawn or disqualified.
  - Reviewers are notified. Nothing is deleted; the squad becomes Withdrawn.
  - Fixtures, results and rankings aren't changed here. They read the team status, and the organiser is told what is affected.
- **Institution-wise management.** Organisers group or filter by institution. Representatives see only their own institution's teams, and never other institutions' documents or player records.
- **Re-review after eligibility changes.** When a player's eligibility drops after the squad was approved, the team is flagged for the organiser's re-review, with the reason. Organisers and the team are told once, not once per change. The organiser records the outcome and clears the flag.
- **Notifications** (in-app, de-duplicated): team created; squad submitted for review; approved; rejected; corrections required; replacement requested, approved, rejected or needing information; squad locked; submission deadline approaching (48 hours, once per deadline); player became ineligible / squad needs re-review; team withdrawn or disqualified; manager assigned.
- **Roster export.** CSV, one row per player, with no dates of birth, contact details or documents. Audited.

## 2. Existing functionality reused

- **Part 1:** authentication, `can()` permissions, the audit log.
- **Part 2:** institution records, representatives (approval and revocation), delegations, delegation-named managers, the typed-name mapping (links athletes to institution records).
- **Part 3:** tournament stages (closed tournaments refuse changes; postponed and paused tournaments refuse submission), deadlines, the hourly job.
- **Part 4:** team settings and deadlines, extended as above.
- **Part 5:** the team registration (creation, window, methods, institution rules, capacity, submission, review, approval, withdrawal, cancellation), team document requirements, documents, notifications.
- **Part 6:** per-player eligibility (`isEligible`, verification cases); eligibility changes trigger re-review.
- **Existing tables:** `Team`, `TeamMember`, `ReplacementRequest`, all extended. No second team, participant or registration table. The live roster stays in `TeamMember`, so fixtures, scoring, attendance and certificates follow every change.

## 3. Database entities created or modified

| Entity | Change |
|---|---|
| `SquadEvent` (new) | Append-only squad history: status moves, players added / removed / replaced, places and positions, captain and vice-captain, manager, lock, unlock, overrides, re-review, withdrawal, disqualification, elimination, comments |
| `SquadVersion` (new) | Frozen squad copies at submission, resubmission, approval, lock, unlock and replacement; unique (team, version) |
| `Team` | Vice-captain, description, logo, squad status, version, submitted / approved / locked fields, correction message and deadline, re-review flag and reason, eliminated date and reason |
| `TeamMember` | Squad role (squad / starter / bench / substitute / reserve), position, added by |
| `ReplacementRequest` | Full workflow statuses, reason category, requester id, supporting document, squad status at request, information request, responded and submitted dates, updated date |
| Settings (JSON, Part 4) | Squad rule fields listed in section 1; deadline kinds **Captain selection** and **Match-day lineup** |

**Integrity:**
- **Constraint:** one row per player per team.
- **Transactions:**
  - The "one team per player per event" rule is configurable, so it is checked **inside a transaction that locks the tournament row**, for both adding a player and approving a replacement. Two managers adding the same athlete at once: one succeeds (tested).
  - Squad status changes are compare-and-set.
  - Replacement approval is one transaction.
- **Deletes:** squad history and versions cascade only if the team itself is deleted; the platform never deletes teams.

## 4. Database migrations

- **`prisma/migrations/07_team_squad_management`:** 2 new tables, plus new columns that are all nullable or defaulted, with indexes and foreign keys.
- **Checked:** no DROP, RENAME or type change. The only change to an existing column is the default of `ReplacementRequest.status` for new rows (PENDING → PENDING_REVIEW).
- **Existing data:** `upgradeSquads()` (run by `npm run tms:upgrade` and the demo seed) gives older teams a squad status matching their registration, with a first version for approved squads, and renames older pending replacement requests. It is safe to re-run (tested).
- **Applied to:** dev and test databases (`db push`). **Not** applied to production; it waits for your backup. The production plan lists it after migrations 4–6.

## 5. Pages and components

**New:**
- `/portal/teams` — representatives' and managers' team dashboard.
- `/portal/teams/[id]` — squad builder and team profile for managers and representatives.
- `/admin/tournaments/[id]/teams` — organiser dashboard and list.
- `/admin/tournaments/[id]/teams/[teamId]` — organiser review and team profile.
- `src/components/squads/squad-view.tsx` — the team profile, shared by both sides with actions per role.
- `src/components/squads/teams-dashboard.tsx`.
- `UploadButton` in `src/components/registrations/panels.tsx`.

**Modified:**
- `/manager` — the dashboard added above the existing team form.
- Portal home — link to Teams.
- Tournament dashboard — "Teams & squads".
- Settings → Teams — squad rules.
- Admin → Users → account — "Link to an institution record".
- Delegation registrations, the manager team list and the Part 5 team registration page — links to the squad page; the Part 5 page's own squad editor is replaced by a link, so there is one editor.

All use the existing design system: cards, badges, tables and inline action forms.

## 6. API routes

- **New `POST /api/squads`** — ops:
  - building: `add`, `remove`, `update`, `leader` (organiser with reason), `details`, `manager`;
  - submission: `submit`, `submit-again`, `resubmit`, `reopen`;
  - replacements (team side): `replace`, `replace-respond`, `replace-withdraw`;
  - review: `approve` (optional override), `reject`, `correction`, `lock`, `lock-scope`, `unlock`, `comment`, `decide-replacement`;
  - status: `withdraw-team`, `disqualify-team`, `eliminate`, `clear-review`.
- **New file routes:** `POST /api/squads/[id]/logo`, `POST /api/squads/replacements/[id]/document`, `GET /api/team-logo/[id]` (images only; public, like team names).
- **New `GET /api/admin/tournaments/[id]/teams`:** list; `?export=csv` returns the rosters.
- **Modified:**
  - `POST /api/admin/users` gains op `institution`.
  - `/api/manager` and the competition route's replacement decisions now go through the squad workflow.
  - Part 5 team submission validates and submits the squad.

## 7. Team and squad workflows

1. **Create.** A team manager (their own institution) or a representative (through the delegation) registers the team (Part 5: window, method, institution rules). Organisers are notified.
2. **Build.**
   1. Add eligible registered players; every refusal is explained.
   2. Place each player and set positions and shirt numbers.
   3. Choose the captain and vice-captain.
   4. Fix whatever the validation summary lists.
3. **Submit.** "Submit team and squad" sends the Part 5 team registration and the squad together. Squad: Submitted → Pending review (version 1). Direct edits stop.
4. **Review.** The organiser approves (all checks, or an override with a reason), rejects, or asks for a correction. On correction, the team edits and resubmits (new version). A team registration can be approved only after its squad.
5. **Lock.** By team, event, sport or tournament, or automatically at the final roster deadline. After that: replacement only, or an authorised unlock.
6. **After approval.** Reopen where allowed (needs re-approval). Eligibility drops flag the squad for re-review.
7. **Leaving.** Withdraw, disqualify or eliminate: impact recorded, team and squad kept, fixtures and results left to their modules. Tournament cancelled or delegation withdrawn: teams and squads closed automatically, with history.

## 8. Replacement workflow

- **Request.** The manager or representative names the player out, the player in (eligible registered athletes only), a reason category (injury, illness, unavailability, incorrect registration, withdrawal, eligibility issue, other) and details, with an optional supporting document. The date, requester and squad status are recorded.
- **Checks before a request is accepted:**
  - the squad is approved or locked (and replacements after lock are allowed);
  - the replacement deadline hasn't passed and the limit isn't reached;
  - the outgoing player is in the squad, with no other open request for them;
  - the incoming player is registered, from the permitted institution, eligible, in the right category, not in another team and within the participation limit;
  - the squad size doesn't change (one for one).
- **Statuses:** Submitted / Pending review, Correction required (organiser asks, team answers), Approved, Rejected, Withdrawn.
- **Decision** by an organiser other than the requester.
- **Approval**, in one transaction with the race guard: the incoming player takes the outgoing player's place (role and position), captaincy is cleared if needed, and the request is approved. Then:
  - a REPLACEMENT version is saved; the original and every earlier roster stay;
  - a "player replaced" event records both players, the reason, the requester, the approver and the time;
  - the incoming player's verification case and the team's eligibility are updated;
  - the manager is notified.
- **The replaced player** leaves the live roster, so fixtures, scoring and certificates follow, but is never deleted from history.

## 9. Permissions

- **New tournament permissions:** `teams.unlock`, `teams.override`, `teams.export`.
  - ORGANIZER gets all three; REGISTRATION_OFFICER gets export; TOURNAMENT_ADMIN gets everything; platform administrators keep global authority.
- **Existing permissions used:**
  - `teams.view` (see), `teams.manage` (review, approve, lock, eliminate, decide replacements);
  - `registrations.withdraw` / `registrations.reject` (withdraw / disqualify);
  - `registrations.edit` at institution scope (representatives build squads).
- **Squad builders:** the team's own manager, and representatives of the team's institution (approved, institution verified).
- **Fixed during testing:** platform administrators are treated as organisers on squads, not as the team's institution.
- **Server-side enforcement:**
  - unrelated callers get 404; people who can see but not act get 403;
  - refusals are audited;
  - closed tournaments or teams refuse changes;
  - deadlines and locks are enforced in the service, so the API can't bypass them.

## 10. Integration with Parts 1–6

- **Part 1:** authentication, permission checks, audit log, account management (the new institution link).
- **Part 2:** institution records and status (institution permitted check), representatives, delegations (teams linked; delegation withdrawal closes its teams), the typed-name mapping linking athletes.
- **Part 3:** cancelled, archived or finished tournaments refuse squad changes; postponed or paused ones refuse submission (tested); cancellation closes teams and withdraws squads (tested); deadlines run in the hourly job.
- **Part 4:** squad rules, deadline kinds, replacement and override policies. Settings → Teams describes each.
- **Part 5:** team registration, capacity (teams per institution, tested), documents, review. Team approval waits for squad approval, and withdrawal or cancellation of the registration withdraws the squad.
- **Part 6:** player eligibility decides selection (ineligible blocked, pending shown) and approval (all verified, or an override). Eligibility drops after approval flag the squad for re-review (tested). Replacements update the incoming player's case.

## 11. Preparation for Parts 8 and 9

- **`fixtureReadyTeams(tournamentId, eventId?)`** (Part 8): teams with an approved registration and an approved or locked squad, not withdrawn, disqualified or eliminated. Each comes with id, name, short name, event, institution, combined status, lock state, re-review flag and the **eligible roster** (players, roles, positions, shirts, captaincy). Tested.
- **`squadForMatch(teamId)`** (Part 9): starters, substitutes and bench, reserves, unplaced, captain and vice-captain, lock state. Tested.
- **`teamStatusOf`:** one status for fixtures and matches to read. Withdrawn, disqualified and eliminated teams are recognisable without deleting anything.
- **Left to Parts 8 and 9:** match-specific team sheets, match-day lineups and their deadline, and substitution records. Nothing of fixtures or live scoring was built here.

## 12. Tests performed

**Unit tests (real database):**
- `tests/unit/squads.test.ts`: 10 tests.
- `tests/unit/squads-extra.test.ts`: 8 tests.
- The existing suites for Parts 1–6.

How the brief's test list is covered:
- **Team creation:** valid creation, invalid event / tournament, individual sport refused, manager not linked to an institution, duplicate team name, institution team limit and multiple teams when unlimited, institution access.
- **Squad management:** valid squad, too few and too many players, invalid captain or vice-captain, missing mandatory positions, unverified player (pending), ineligible player, player from another institution, duplicate assignment (including a concurrent race), valid and invalid substitute counts, shirt clash, position not allowed.
- **Approval:** approve valid, refuse invalid, request corrections, resubmit with versions, manager can't approve, override with reason (recorded and audited), history.
- **Replacement:** valid; ineligible; institution mismatch; limit exceeded; deadline passed; unauthorised requester; rejection; approval with roster update; historical roster and replaced player kept; requester can't decide.
- **Locking:** lock one team; lock one event without touching another; unauthorised unlock refused; authorised unlock with the exception recorded; final-roster deadline auto-lock and edits refused; captain-selection deadline.
- **Security:** manager and institution isolation (other team 404, other manager 404), organisers can't build squads, tournament staff isolation (other tournament 404), unauthorised export, staff without permission can't lock or unlock.
- **Integration:**
  - registration link (team approval waits for the squad), eligibility update → re-review (flagged once), institution links;
  - tournament postponement (submission refused) and cancellation (teams cancelled, squads withdrawn, nothing deleted);
  - withdraw, disqualify and eliminate, each with impact and permission checks;
  - fixture readiness and the match squad.

**End-to-end** (real HTTP and browser, fresh seed, production build): `tests/e2e/squads.mjs`.
- **Setup:** the institution record, typed-name mapping and manager link done through real admin APIs.
- **Building:** an incomplete squad refused, maximum enforced, captain must be a member.
- **Review:** submission; manager 403 and other staff 404 on approval; organiser approval; team registration approval; lock; locked edits refused; unlock reason required.
- **Replacement:** manager can't approve; organiser approves; roster and history updated; limit enforced.
- **Export:** CSV permissions, no dates of birth.
- **Screens:** organiser tiles, the institution grouping, team profile sections (lineup, documents, approval history, withdraw or disqualify), the manager squad page and dashboard, an unknown team giving 404.

## 13. Test results (actually run)

- **Unit:** `npm run test:unit` — **130/130 pass**, including 18 Part 7 tests.
- **End-to-end:**
  - `npm run test:e2e` — **125/125 pass** on a fresh seed and restarted server (every earlier suite plus squads).
  - `npm run test:e2e:registrations` (separate run because of the per-IP sign-in code limit) — **14/14 pass**.
- **Intermittent result in the older admin suite.** Over several full runs it timed out once each on three different steps: saving platform settings, a date-of-birth correction, and a React hydration warning on `/admin`. None of these screens is touched by Part 7. Each run where it happened was followed by a clean run on a fresh seed that passed 125/125. I checked one suspected cause directly: the Part 6 verification sync that a date-of-birth change triggers takes 34 ms, so it isn't that. I haven't found a code cause; it behaves like timing sensitivity in that suite.
- **Final checks:** `tsc --noEmit` clean; production build compiles; lint 0 errors (3 old warnings in test helpers).

## 14. Bugs discovered and fixed

1. **Automatic approval at submission** (found by a Part 5 test during Part 6 integration). An already-verified athlete's new verification case approved the registration immediately. Now only a person's decision after submission moves a registration on.
2. **Disqualify by a team manager gave a misleading "not found".** The permission is now checked explicitly and returns a clear 403.
3. **Tournament cancellation left squads "approved".** The bulk closure skipped the squad follow-up. Squads of cancelled teams, and of teams closed through a delegation, are now withdrawn.
4. **Platform administrators were treated as the team's institution** on squad pages, so they got builder controls instead of organiser actions. Organisers are now recognised first.
5. **No way to link a team manager to an institution record** (only a typed name). An audited admin action was added; team registration requires the link.
6. **Race condition:** two simultaneous adds of the same athlete to two teams of one event could both succeed. The tournament-row lock and a re-check inside the transaction fixed it (tested).
7. Smaller items:
   - certificate impact counted by team instead of by the team's players in that event;
   - JSX apostrophes and unused imports flagged by lint;
   - one test expected 404 where 403 is correct for a viewer who can see the team.

## 15. Remaining limitations

- **Match-day lineups**, their deadline, match-specific team sheets and substitution records belong to Parts 8 and 9. The deadline kind exists and is shown, and `squadForMatch` provides the starting point.
- **Fixtures, results and rankings** aren't changed by withdrawal, disqualification or elimination. The impact is shown and recorded, and those modules will read the team status.
- **Internal MIT-WPU teams built from departments or schools** exist in the older competition screens (`Team.schoolId`). The new squad workflow treats a team as one institution's team; there is no department-level structure under the host institution.
- **"Several captains"** (the brief: "unless the competition rules explicitly allow otherwise"): one captain and one vice-captain per team. There's no setting for more.
- **"Participant already registered in an incompatible event":** no incompatibility setting exists in Part 4, so it isn't checked. The per-athlete event limit is.
- **Notifications** are in-app only; staff email isn't wired.
- **Excel:** CSV only.
- **Not exercised by automated tests:** reopening an approved squad, logo upload, and the replacement supporting-document upload.
- **The intermittent admin-suite timeout** described in section 13 is unexplained.

## 16. Manual configuration still required

- **Production:** apply migrations 4–7, then run `npm run tms:upgrade`, after your backup (see the migration plan).
- **Institution records** must exist (Admin → Institutions) and typed names in older records be mapped (Institutions → Names in older records), so athletes and teams link to them. The demo seed creates none.
- **Team managers** must be linked to their institution record (Admin → Users → account → "Link to an institution record").
- **Each tournament** configures its squad rules (Settings → Teams) and squad deadlines (Settings → Deadlines: team submission, captain selection, final roster, replacements, match-day lineup). Without rules, squads show "not configured".
- **Organisers** must be assigned per tournament (Organiser role) to review squads; Registration officers can view and export.
- **Hourly job** (`CRON_SECRET` in Vercel): needed for automatic final-roster locking, deadline reminders and expiries. Still an open item from Part 3.
- **Email delivery** for athlete notices needs the email provider configured (open from earlier parts).

## 17. Manual testing guide (through the UI)

1. **Start:** `npm run test:e2e:db`, then start the `mitwpu-platform-e2e` server (port 3322). Sign in as `admin@mitwpu.example` / `Admin@12345`.
2. **Institution and links:**
   - Admin → Institutions → New: "MIT World Peace University" (university, Pune). Open it and set the status to Verified.
   - Institutions → Names in older records → "MIT World Peace University" → link it to that institution. The demo athletes are now linked.
   - Admin → Users → "Meera Manager (demo, COEP)" → "Link to an institution record" → MIT World Peace University.
3. **Tournament:**
   - Tournaments → New tournament (inter-university), with dates and a registration window.
   - Settings → Sports & events → add a team event (for example Cricket, Men).
   - Settings → Registration → modes: Team.
   - Settings → Teams → minimum 2, maximum 3, starting players 2, substitutes 1, captain required, replacement limit 1. Optionally positions, mandatory positions, overrides.
   - Settings → Deadlines → optionally team submission, captain selection, final roster, replacements.
   - Review & publish → Publish.
   - On the tournament dashboard: Manage → Publish, make it public, Open registration. Assign `official@mitwpu.example` as Organiser.
4. **As the manager** (`manager@coep.example` / `Manager@12345`):
   - My teams → register a team for the event.
   - Open "Manage the squad". In **Add players**, each athlete who can't be added says why. Add two as Starting player and one as Substitute.
   - Make one the Captain. Read the **Validation summary**: all satisfied.
   - Click **Submit team and squad**. Squad: Pending review.
   - Try adding another player: refused.
5. **As the organiser** (`official@mitwpu.example` / `Official@12345`):
   - The tournament → **Teams & squads**: tiles, "By institution", "Group by institution". Open the team.
   - Try **Request correction** → (as the manager) change a player → **Resubmit squad**. Then **Approve squad**.
   - Registrations → the team → **Approve**.
   - Back on Teams & squads → **Lock approved squads…** → choose only this event → Lock.
6. **Replacement:**
   - As the manager: on the squad page → **Request a replacement** (player out, eligible player in, Injury, details) and optionally upload a supporting document.
   - As the organiser: **Approve**. The squad shows the new player. **Squad versions** show v-replacement with the difference; **Activity history** names the replaced player, the requester and the approver.
   - A second request is refused (limit 1).
7. **Status actions** (organiser, team page): **Designate captain** (with reason), **Mark eliminated**, or **Withdraw / Disqualify team** (the impact is shown first; the team stays, with history).
8. **Eligibility change:** as admin, reject one squad player's profile at the desk (or change a tournament rule so they fail). The team shows **"Squad needs re-review"**; the organiser records the outcome with **Mark re-reviewed**.
9. **Exports:** Teams & squads → **Download rosters (CSV)**.
10. **Isolation:** signed in as `medical@mitwpu.example` (not assigned), open the team URL. Not found.
