# Part 1 — Foundation, Authentication & Role-Based Access Control

Status: **complete** (29 Nov 2026). Not committed or deployed yet. Part 2 not started.

## 1. Existing architecture found

- **Stack:** Next.js 15.5 (App Router), React 19, TypeScript, Prisma 6 (SQLite in development, Supabase Postgres in production), next-auth v4 with 12-hour JWT sessions.
- **Two kinds of account:** staff accounts (`StaffUser`) and participant accounts (`Student`). These are kept separate on purpose.
- **Staff sign-in:**
  - bcrypt passwords, with a dummy hash so unknown emails take the same time to answer.
  - Rate limit of 5 attempts per 15 minutes per email + IP. The limit lived in memory only, so each server instance had its own.
- **Participant sign-in:**
  - OTP by mobile or email.
  - Optional university Google sign-in. Google sign-in never gives staff authority.
- **Authority came from one global field, `StaffUser.role`:** SUPER_ADMIN, ADMIN, OFFICIAL, MEDICAL, COACH or TEAM_MANAGER.
- **Account state:**
  - An `active` true/false flag was the only account state.
  - There was no invitation flow and no password recovery: administrators typed passwords for people.
- **Tournament roles:**
  - Stored in `TournamentStaff`, which could only be deleted, so there was no revoke history and no expiry.
  - Permission names were in UPPER_CASE.
- **Guards already in place:**
  - Middleware was the first line of defence.
  - Every route re-checked the role against the database.
  - A last-super-admin guard existed in Settings.
- **Weak point:** team managers' institution boundary uses a typed `institution` string. This is flagged below and is replaced in Part 2.

## 2. Changes made

- **Permission catalogue:** a reviewed `resource.action` catalogue in code, with deny-by-default evaluation.
- **Scoped role assignments** (`RoleAssignment`):
  - Each assignment records scope, assigner, expiry and revocation (with a reason).
  - Revoking never deletes the row.
- **Account statuses:** `ACTIVE`, `PENDING_VERIFICATION`, `SUSPENDED` and `DEACTIVATED`.
  - Every status change keeps a history row with its reason.
- **Invitations:** one-time links. Only a hash of each link is stored, links are single-use, invites expire after 72 hours and resets after 60 minutes.
- **Passwords:** "forgot password" never reveals whether an account exists, and signed-in staff can change their own password.
- **Sessions:**
  - "Sign out everywhere" is available.
  - Suspending an account, changing its role or changing its password ends its open sessions.
  - Sessions are checked against the database on every request.
- **Sign-in lockout:** stored in the database, so it holds across server instances.
- **Participant accounts** can be suspended and reactivated, with a reason.
- **New screens:** Admin → Users (list, invite and filters), the user detail screen (status, base role, tournament roles, reset links, history, activity), My access, Set password and Forgot password.
- **Audit:** an `outcome` (SUCCESS, DENIED or FAILED) on every audit record. Refused actions are recorded as `ACCESS_DENIED`.
- **Backfill:** old data is moved to the new structures without deleting anything.

## 3. Authentication implementation

**Staff sign-in** (`src/lib/auth.ts`, credentials provider) works like this:

1. bcrypt is always run, so the answer takes the same time whatever the input.
2. If the account is locked, the person gets the generic answer unless the password is right; with the right password they are told when to try again.
3. A wrong password increments `failedLoginCount`. At 5, the account is locked for 15 minutes and a `LOGIN_LOCKED` audit record is written.
4. Only someone who has given the correct password learns the account's status ("not set up yet", "suspended" or "no longer active").
5. A successful sign-in resets the counters. The session (JWT) carries `sv`, the account's session version.

**Session checks:**
- `getSessionUser()`, `loadStaff()` and `requireStudentApi()` re-read the database on every request.
- A session is treated as signed out if the account isn't ACTIVE, or if its `sv` differs from the database (after suspension, a role change, a password change or "sign out everywhere").
- The role always comes from the database, never from the cookie.

**Participants:** suspended participants can't sign in by OTP or Google, and their existing sessions end.

**Invitations:**
- An invited account is created with a random, never-revealed password hash. Nobody can sign in until the link is used.
- Using the link sets the password, marks the email verified and makes the account ACTIVE.

**Passwords:** at least 10 characters, with an uppercase letter, a lowercase letter and a number. They are hashed with bcrypt (cost 12).

**Email and authority:** an email address or domain never grants authority. Invited accounts get exactly the role the administrator picked.

## 4. Database changes

Migration `prisma/migrations/01_access_control` (Postgres) is **additive only**. In development, `prisma db push` applied the same changes.

| Table | Change |
|---|---|
| `StaffUser` | New columns: `status` (default ACTIVE), `statusReason`, `statusChangedAt`, `statusChangedById`, `sessionVersion` (0), `failedLoginCount` (0), `lockedUntil`, `emailVerifiedAt`, `phone`, `passwordChangedAt` |
| `Student` | New columns: `accountStatus` (ACTIVE), `accountStatusReason`, `sessionVersion` (0) |
| `AuditLog` | New column: `outcome` (SUCCESS) |
| `RoleAssignment` | New table, holding each assignment's staff, role, scope type and id, tournament, status, assigner and date, expiry, revocation details, note and `legacyId` |
| `AccountStatusChange` | New table: the history of every status change, staff and participant, with its reason |
| `AuthToken` | New table: invite and reset links, stored as SHA-256 hashes, with expiry and used time |

Nothing was dropped, renamed or deleted. `TournamentStaff` is kept. Existing sessions keep working after deployment: they have no `sv`, which counts as 0, the default.

## 5. Roles implemented

**Base roles** (platform level):

| Base role | What it allows |
|---|---|
| SUPER_ADMIN | Everything, including managing administrator accounts |
| ADMIN | Everything except managing administrator accounts |
| OFFICIAL | Verification desk, check-in, seeing registrations and participants; scoring only for assigned matches |
| MEDICAL, COACH | Their existing areas only; no tournament permissions |
| TEAM_MANAGER | Their own team only |

**Assignable roles** (scoped):

| Role | Scope | Permissions |
|---|---|---|
| TOURNAMENT_ADMIN | Tournament | Every tournament permission. Assigned by platform admins only |
| ORGANIZER | Tournament | Settings, stages, registrations, fixtures, schedule, results, disputes, certificates, staff, reports. Does not open identity documents |
| REGISTRATION_OFFICER (legacy REGISTRATION_MANAGER) | Tournament | Registrations, documents, entry decisions |
| VERIFICATION_OFFICER | Tournament | Documents, verification checks, check-in |
| REFEREE | Tournament or court | Score, confirm results, check-in |
| SCORER | Tournament or court | Score |
| VENUE_COORDINATOR | Tournament | Schedule, check-in |
| VOLUNTEER | Tournament | Check-in and the match list |
| TEAM_MANAGER | Team | Own squad |
| UNIVERSITY_REPRESENTATIVE | Institution | **Not assignable yet.** It arrives with the Institutions & Delegations module |

## 6. Permissions implemented

The catalogue is in `src/lib/permissions.ts`. Each permission has a level and a plain-English label.

- **Platform level:**
  - `users.view`, `users.create`, `users.update`, `users.suspend`
  - `users.assign_roles`, `users.manage_admins`
  - `settings.manage`, `tournaments.create`, `audit_logs.view_all`
- **Tournament level:**
  - `tournaments.view`, `tournaments.update`, `tournaments.lifecycle`, `tournament_staff.assign`
  - `registrations.view`, `registrations.review`
  - `participants.view`, `participants.documents.view`, `participants.verify`, `participants.verify_override`
  - `teams.view`, `teams.manage`
  - `fixtures.manage`, `schedule.manage`, `checkin.record`, `matches.view`
  - `disputes.manage`, `certificates.issue`, `announcements.publish`, `reports.export`, `audit_logs.view`
- **Match level:** `matches.score` and `results.approve`. These need a duty for that match, or a tournament-wide or court-limited referee or scorer role.
- **Team level:** `teams.manage_own`.
- **Institution level:** `institution.view_own` and `delegation.manage_own`. These are defined but **never granted** until the Institutions & Delegations module exists.

**How evaluation works:**
1. The account must be ACTIVE.
2. Platform administrators get everything.
3. Otherwise, permissions are the union of the base role and the active, unexpired assignments whose scope contains the resource.
4. Anything not granted is denied.

The catalogue is code, not data: a database edit can't widen what a role can do.

## 7. API routes created or modified

**New routes:**
- `POST /api/admin/users`: invite, resend-invite, reset-link, status, role, revoke-sessions, participant-status, assign, revoke. Each operation re-checks its own permission.
- `POST /api/account`: the signed-in user's own password change and "sign out everywhere".
- `POST /api/account/token` (public, rate-limited): "forgot password" and set-password from a link.

**Modified routes:**
- `POST /api/admin/tournaments`: assign-staff goes through the assignment rules and accepts an end date. remove-staff now takes the assignment and a reason, and revokes instead of deleting.
- `POST /api/admin/settings`: the old staff-add and staff-update operations (which set passwords directly) are removed. They are replaced by `/api/admin/users`.
- All routes that check permissions use the new names, for example `matches.score`, `results.approve` and `fixtures.manage`.

## 8. Security controls

- **Default:** everything is denied unless granted, and the check happens on the server for every request. Middleware is only the first line.
- **Roles:**
  - Nobody can assign, revoke or change their own roles or status.
  - Tournament administrators are assigned by platform admins only. Organisers are assigned by platform admins or that tournament's admin.
  - Anyone else can only hand out a role whose permissions they already hold in that tournament.
  - Administrator accounts are created and changed only by super administrators.
  - The last active super administrator can't be suspended, deactivated or demoted.
- **Assignments:**
  - Expiry dates must be in the future, and revoking needs a reason.
  - Duplicate active assignments aren't created.
  - Suspended or pending accounts can't be given roles.
  - Team managers can't hold tournament roles.
- **Secrets:**
  - Passwords are bcrypt-hashed. Link tokens are stored only as SHA-256 hashes, and only the newest link works.
  - No token, password or hash is written to the audit log. A test searches the log for them.
- **Sessions and sign-in:**
  - Suspension, role changes and password changes end sessions immediately.
  - Lockout is stored in the database. Account status is only revealed after a correct password.
  - "Forgot password" gives the same answer for known and unknown emails.
- **Audit:**
  - Every account and role change is recorded, with before and after values and the reason.
  - Refusals are recorded as `ACCESS_DENIED` with outcome DENIED.
  - There is no route that edits audit records. The one existing write is the data-protection deletion, which redacts a deleted student's name.
- **Data:** no sample users are created on production screens. The Users list shows only real accounts. Institution names typed for team managers are labelled "typed, not verified" and grant nothing.

## 9. Files changed (Part 1)

**New:**
- `src/lib/role-assignments.ts`, `src/lib/accounts.ts`
- `src/app/api/admin/users/route.ts`, `src/app/api/account/route.ts`, `src/app/api/account/token/route.ts`
- `src/app/(staff)/admin/users/page.tsx`, `src/app/(staff)/admin/users/[id]/page.tsx`, `src/app/(staff)/account/page.tsx`
- `src/app/(site)/staff/set-password/page.tsx`, `src/app/(site)/staff/forgot/page.tsx`
- `src/components/admin/users-panels.tsx`
- `prisma/migrations/01_access_control/migration.sql`
- `tests/unit/access-control.test.ts`, `tests/e2e/access.mjs`, `tests/tour-access.mjs`
- `docs/PART-1-ACCESS-CONTROL.md`

**Rewritten:** `src/lib/permissions.ts`

**Modified:**
- `prisma/schema.prisma`
- In `src/lib`: `auth.ts`, `rbac.ts`, `audit.ts`, `constants.ts`, `upgrade.ts`, `tournament-config.ts`, `tournament-reports.ts`, `venue.ts`, `match-management.ts`, `university-sso.ts`
- `src/types/next-auth.d.ts`
- Routes and pages using the new permission names: `api/score/[matchId]`, `api/score/[matchId]/checkin`, `api/admin/tournaments`, `api/admin/tournaments/[id]/report`, `api/admin/competition/[eventId]`, `api/admin/certificates`, `api/admin/students/[id]/entries`, `api/admin/settings`, `admin/tournaments/page.tsx`, `admin/tournaments/[id]/page.tsx`, `admin/competition/[eventId]/page.tsx`, `admin/students/[id]/page.tsx`, `admin/settings/page.tsx`, `score/page.tsx`, `score/[matchId]/page.tsx`, `staff/login/page.tsx`
- Components: `tournament-settings.tsx`, `settings-panels.tsx`, `staff-shell.tsx`
- Tests: `tests/unit/live-scoring.test.ts`, `tests/unit/tournament-e2e.test.ts`, `tests/e2e/signin.mjs`, `tests/e2e/admin.mjs`, `tests/e2e/run.mjs`

## 10. Migrations run

- **Development** (`prisma/dev.db`): the schema was applied with `prisma db push`. The backfill (`npx tsx scripts/upgrade-tms.ts`) ran: there were 0 old tournament staff rows to copy and 0 switched-off accounts to mark.
- **Test database** (`prisma/e2e.db`): rebuilt and seeded for each test run.
- **Production (Supabase):** **not run.** It needs your go-ahead. The steps:
  1. `npx prisma migrate deploy` applies `01_access_control`. It is additive only.
  2. `npx tsx scripts/upgrade-tms.ts` runs the backfill. It is safe to re-run.

## 11. Tests performed

- **Unit tests against a real database** (`npm run test:unit`): 14 new access-control tests covering:
  - the permission matrix for every role, and isolation between tournaments
  - expiry and revocation
  - court-limited scoring and per-match duties
  - no self-assignment, no escalation, admin-only roles, unavailable roles, duplicates
  - status reasons and history, and the last-super-admin guard
  - base-role change rules
  - invitations and links: hashed, single-use, newest only, expiring
  - non-enumerating "forgot password"
  - session versions and lockout
  - participant suspension
  - that effective permissions equal what is enforced
  - the backfill
  - that no secrets appear in the audit log
- **The 39 earlier unit tests,** with permission names updated.
- **Browser and HTTP tests against a production build** (`npm run test:e2e`). A new `access` suite of 10 HTTP and browser tests covers:
  - anonymous requests get 401, and officials get 403
  - a plain admin can't create admins
  - invite → can't sign in → set password → link reuse refused → sign in
  - My access
  - suspension ends a live session
  - empty reason refused
  - "forgot password" gives the same answer either way
  - lockout
  - the Users screens
- **Earlier suites:** sign-in, student and admin, updated for the Users screen.
- **Screenshots** of the new screens: `docs/tour/11-users.png`, `12-user-detail.png`, `13-my-access.png`.

## 12. Test results

- Unit: **53 / 53 passed**.
- Browser and HTTP: **94 / 94 passed**, on a freshly started server.
- Typecheck (`tsc --noEmit`), lint and production build: **clean**.

One note on the browser tests: running the whole browser suite twice against the *same* server within 10 minutes trips the in-memory OTP rate limit for the shared local IP. That is the limit working, not a bug. Restart the server between full runs.

## 13. Remaining limitations

- **Email delivery isn't configured.** Invite and reset links are shown to the administrator to pass on. "Forgot password" only sends when `SMTP_URL` and `EMAIL_FROM` are set. The sending-domain decision is still open.
- **Team managers' institution** is still a typed string: it is labelled unverified and grants nothing by itself. Part 2 (Institutions) replaces it with a verified Institution record and `UNIVERSITY_REPRESENTATIVE` assignments.
- **Two account tables remain** (staff and participants), sharing one authorisation layer. Merging them is a separate decision, not needed now.
- **Not built:** multi-factor authentication for administrators (recommended before production use by many admins), and staff email verification apart from the invite or reset link.
- **The per-IP OTP and sign-in rate limits are still in memory** (per server instance). The account lockout is in the database.
- **The old `TournamentStaff` table is kept** for safety but no longer read. It can be removed in a later, separate migration.

## 14. How to run

```
cd ~/mitwpu-sports-platform
npm install
npx prisma db push            # development database
npx tsx scripts/upgrade-tms.ts  # backfill (safe to re-run)
npm run dev -- -p 3311
```

## 15. How to test each role

These are demo accounts from the seed, for local use only. The OFFICIAL, MEDICAL and COACH demo accounts have no tournament roles, so they see only their base role's areas until someone assigns them a role.

1. **Super admin** (`admin@mitwpu.example` / `Admin@12345`):
   - Users → invite someone as Official → copy the link → open it in a private window → set a password → sign in.
2. **Admin** (`admin2@mitwpu.example` / `Admin2@12345`):
   - Try to invite an Admin: refused.
   - Open the super admin's user page: view only.
3. **Official** (`official@mitwpu.example` / `Official@12345`):
   - Only the desk, scanner, scoring and My access are visible. `/admin/users` is refused.
   - My access shows exactly what the account can do.
4. **Tournament roles:**
   - As a super admin, open a user → "Give a tournament role" (for example Referee on one court with an end date).
   - Sign in as that user: My access lists the role, and Live scoring shows only that court's matches.
   - Remove the role (with a reason): it disappears at once and stays in "Earlier roles".
5. **Suspension:**
   - Suspend a signed-in user with a reason: their next click sends them to sign in.
   - Their sign-in says the account is suspended.
6. **Participants:** Admin → a student → Sign-in access → Suspend (with a reason). The student can't sign in.

## 16. How future modules use this foundation

- **Protecting an action:** call `requirePermission(staff, "<perm>", { tournamentId | matchId | teamId })` in the route. It throws 403 and writes an `ACCESS_DENIED` audit record.
- **Pages:** use `requireTournamentPage([...perms], tournamentId, url)`.
- **New permissions:** add them to `PERMISSION_INFO`, with a level and label, and to the roles that should hold them. Tests check that no role gets platform or institution permissions by accident.
- **Institutions (Part 2):**
  - Add the Institution model, then make `UNIVERSITY_REPRESENTATIVE` available.
  - Assignments use `scopeType: "INSTITUTION"`, and `can()` evaluates institution-level permissions against that scope.
  - The typed team-manager institution is migrated to verified institutions.
- **Who did what:** every module records it with `audit({...})`. Use `outcome: "DENIED" | "FAILED"` where relevant.
- **Account state:** lives in `src/lib/accounts.ts`. Future flows (for example self-registration for representatives) must go through it, so status history and session invalidation stay consistent.
