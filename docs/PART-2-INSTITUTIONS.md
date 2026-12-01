# Part 2 — Institutions & Delegations

Status: **complete** (30 Nov 2026). Not committed or deployed yet. Part 3 (Tournament Lifecycle) not started.

## A. Existing architecture inspected

**Part 1 foundation, reused:**
- Staff accounts with statuses and session versions.
- Scoped `RoleAssignment` records, including an `INSTITUTION` scope that was reserved for this module.
- A `resource.action` permission catalogue with deny-by-default `can()`.
- `ACCESS_DENIED` audit records.

**Institution identity was typed text in five places:**

| Field | Used for |
|---|---|
| `Student.universityName` | Athletes |
| `College` table | Legacy list of outside colleges, with a `trusted` flag |
| `Team.collegeName` | Teams |
| `StaffUser.institution` | Team managers. It was also the security boundary for team managers |
| `Tournament.hostInstitution` | The host institution |

**Private storage:** `src/lib/storage.ts`. Files go to local disk outside `/public`, or to a private Supabase bucket when one is configured. Each file's type is detected from its bytes.

**Email:** sent by SMTP only when `SMTP_URL` and `EMAIL_FROM` are set. In demo mode messages are only logged, and otherwise they are not sent at all.

## B. What was implemented

**Institution registry**
- Fields: identity, location, sports department and verification.
- Optional affiliation with any other institution. There is no fixed hierarchy, and loops are blocked.

**Duplicate handling**
- Names are normalised before comparison.
- Similarity scoring catches short forms ("MIT-WPU"), word overlap ("… Pune") and spelling variants.
- Warnings appear while typing and when saving a new or renamed institution. A strong match must be confirmed before saving.
- Aliases are kept for other names.
- Merging is a reviewed admin action, and nothing is deleted. It is refused when both institutions take part in the same tournament.

**Verification workflow**
- Statuses: Draft, Pending verification, Verified, Rejected, Suspended, Archived, Merged.
- Every allowed move is listed, each with its permission.
- Verifying needs a method. Rejecting, suspending and archiving need a reason.
- Full history is kept.

**Representatives**
- A person asks to represent an existing institution, or proposes a new one (it enters as pending, after the duplicate check).
- Steps: draft → submitted → under review → more information requested → approved / rejected → revoked or stepped down.
- Approval needs a verified institution and an active account.
- Approval creates an institution-scoped `UNIVERSITY_REPRESENTATIVE` role assignment.
- Nobody can decide their own request.

**Self sign-up for institution staff** (`/institutions/join`)
- The new account has the base role "Institution user", which can only ask to represent an institution.
- The account is confirmed by an emailed link.
- When email isn't configured, the page says so and asks people to request an invitation. It never pretends to work.

**Invitations**
- One or many verified institutions can be invited, with a deadline and a message.
- There is one invitation per tournament and institution, so repeat invites are skipped and the reason is shown.
- Invitations can be resent (which also revives an expired one), withdrawn with a reason, or accepted / declined by the institution.
- Expiry is detected automatically and recorded.
- The email status is reported honestly: "portal only" when email isn't set up, or "demo" when messages are only logged.

**Delegations**
- One delegation per tournament and institution. It is opened by accepting an invitation, or started directly for open tournaments.
- The institution chooses its events, names its team managers, adds a contact and expected participant numbers, uploads documents and accepts a declaration, then submits.
- Submission is refused when incomplete, late, a duplicate, or for a suspended or unverified institution.
- Organiser actions: start review, approve, request correction, mark incomplete, reject, suspend, reinstate, withdraw. Reasons are required where the institution needs to see one.
- A rejected delegation can be resubmitted.
- The institution can withdraw.
- Cancelling the tournament cancels its delegations and withdraws open invitations.
- Reviewers can't review an institution they represent.

**Documents**
- Types: authorisation letter, institution proof, sports-department letter, representative authorisation, delegation declaration, other tournament documents, logo, other.
- Stored in the existing private storage.
- Files are checked by content (PDF, JPG, PNG or WebP), limited to 5 MB, and get safe names. A SHA-256 fingerprint is recorded.
- Replacing a document keeps the old one, marked superseded.
- Documents can be reviewed (accepted, or rejected with a reason).
- Downloads are permission-checked and recorded.

**Legacy-name mapping**
- A scan collects every typed name with its record counts and suggestions. It links nothing.
- An administrator links each name, creates a pending institution from it, or ignores it.
- Each link lists exactly which records it changed, so it can be undone. The typed text is never altered.

**Screens**
- Admin: registry; institution profile with 9 tabs; representative requests; names in older records; all delegations.
- Each tournament: Institutions & delegations page, and a delegation review page.
- Institution portal: home, my institution, my delegation.
- Site: institution sign-up.

**Integration points**
- Teams created by a team manager carry the manager's institution record.
- Squad checks compare institution records when both are linked, and fall back to the old text otherwise.
- The tournament lifecycle closes delegations when a tournament is cancelled.

## C. Database

Migration `prisma/migrations/02_institutions` (Postgres) is **additive only**. Development and test databases were updated with `prisma db push`.

| Table | Purpose | Key constraints and indexes |
|---|---|---|
| `Institution` | The registry | Indexes on normalised name, status, type, (country, state, city) and parent. The parent link is set to null if the parent is removed. `mergedIntoId` keeps merged records resolvable |
| `InstitutionAlias` | Other names | Unique (institution, normalised name); index on normalised name |
| `InstitutionEvent` | Append-only history of all workflows in this module | Indexes on (entity type, entity, time), (institution, time), (tournament, time) |
| `InstitutionRepresentative` | Request and authorisation | Unique `roleAssignmentId`; indexes on (institution, status) and (staff, status). The institution can't be deleted while referenced |
| `InstitutionDocument` | Private files and their metadata | Unique `storageKey`; links to the institution, representative or delegation |
| `TournamentInvitation` | Invitations | **Unique (tournament, institution)** |
| `Delegation` | Participation | **Unique (tournament, institution)**; indexes by status |
| `DelegationEvent` / `DelegationManager` | Chosen events / named managers | Unique (delegation, event) |
| `InstitutionMerge` | Merge record listing every moved id | Indexes on source and target |
| `InstitutionNameMapping` | Review list for typed names | Unique normalised text; index on status |
| `Student`, `Team`, `StaffUser`, `College` | New nullable `institutionId` | Set to null if the institution is removed. The text columns are kept |
| `Tournament` | New nullable `hostInstitutionId` | The `hostInstitution` text column is kept |

There are 16 foreign keys and 28 indexes in total. Nothing is dropped or renamed.

**Statuses** are defined as lists, each with labels, colours and allowed moves, in one place per workflow: `institutions.ts`, `representatives.ts` and `delegations.ts`. Adding a status means one edit there plus a test.

## D. Institution registry

**Admin → Institutions** (platform administrators):
- Search by name, short name, alias or city.
- Filter by type, status, country, state, city and affiliation. Results come 25 per page from the server.
- Add an institution, with live duplicate suggestions.
- Profile tabs: Overview (with aliases), Edit, Representatives, Documents, Delegations (active and past), Tournaments (invitations and hosted), Teams & participants, History, Merge.
- The status actions shown are only the moves allowed from the current status.

## E. Representatives

**How it works:**
1. An institution user signs in, by invitation or by self sign-up.
2. They search the registry and choose their institution, or propose a new one. If similar records exist, they must confirm theirs is different.
3. They fill in their role, designation and official email, plus optionally a phone number and who authorised them.
4. They upload authorisation evidence. Only they and administrators can open it.
5. They submit.

**The administrator** works in **Admin → Institutions → Representative requests** and sees:
- the request and the account (including whether the email is confirmed);
- the institution's verification status;
- a warning if the email domain doesn't match the website;
- the evidence and the history.

From there they can take it for review, ask for more information (the requester edits and sends again), approve, reject with a reason, or later revoke.

**Rules:**
- Approval requires the institution to be **Verified**.
- Nobody can decide their own request.
- The representative role can't be assigned by hand: approval is the only way to get it.
- A person may represent several institutions, each approved separately.
- Representatives can step down.
- A colleague asks from their own account.

## F. Invitations

An organiser opens the tournament's **Institutions & delegations** page, searches the registry (verified institutions only, public details only), selects several, and optionally sets a deadline and message.

**The result lists:**
- who was invited;
- who was skipped and why (unverified, or already invited);
- the email status.

Invitations appear in each institution's portal. The institution accepts, which opens its delegation, or declines with an optional note.

**After the deadline:** the invitation is marked expired. The organiser can resend it, and the "Resend" API accepts a new deadline. They can also withdraw it with a reason. An invitation can't be withdrawn while a live delegation exists; the delegation must be withdrawn instead.

## G. Delegations

**Submission:**
1. The representative opens the delegation. Institution details come from the registry.
2. They choose events from the tournament, add one or more team managers and a contact, and upload documents.
3. They accept the declaration and submit.

**Organiser review:**
- The tournament page lists delegations with search and status filter.
- The review page shows the institution's public identity, contact, events, managers, linked teams and entries, documents (with accept / reject) and history.
- The actions offered depend on the status and on the reviewer's permissions.

**After review:**
- The institution sees the organisers' note when corrections, completion or a rejection are asked for. It edits and resubmits.
- Approving a delegation **never** approves athletes. That belongs to the Verification & Eligibility module.

## H. Security

**Every check happens on the server** and reads the database on every request:
- `can()` evaluates permissions at platform, tournament and institution level.
- Institution-level permissions need BOTH an active institution-scoped role assignment AND an approved representative record. Revoking either ends access on the next request, within the same session.
- A suspended, archived, merged or rejected institution leaves its representatives with read-only access.

**Records are loaded through scope-checked helpers:**
- `delegationFor` grants access to the tournament's staff or the institution's representatives.
- Invitations are checked against the representative's own institution.
- `mayAccessDocument` decides document access.
- Anyone else gets **404**, so ids can't be probed. Ids in request bodies must match the tournament in the URL.

**Organisers** see delegations and delegation documents of **their own tournament** only. They never see institutions' private documents, contacts or representative evidence.

**Representatives** can't change the institution's name, type, affiliation or status, can't review anything, and have no admin screens. Middleware also confines institution users to `/portal`.

**Audit:** every action is written to the audit log with actor, action, target, time, before / after values or a reason, and the institution and tournament ids. It is also written to the module's own history. Refusals are recorded as `ACCESS_DENIED`. No file contents or storage keys are logged, and a test checks this.

**Demo seed:** it now **refuses to run against a non-SQLite database** unless `ALLOW_DEMO_SEED=1` is set. Before this, it would have wiped whatever database `DATABASE_URL` pointed to.

## I. Documents

- Storage is the existing private storage: local disk outside `/public` (`UPLOAD_DIR`), or a private Supabase bucket when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set. Nothing is publicly reachable.
- Downloads go only through `GET /api/institution-docs/[id]`, which checks permission, records the download, and sends `no-store` and `nosniff`.
- If storage fails, the upload is refused with "nothing was saved"; no record is created.
- **Configuration:** in production on Vercel, the Supabase bucket must be configured, because local disk is temporary there. It is the same requirement athlete documents already have.

## J. Existing data migration

- Running the scan (`npx tsx scripts/upgrade-tms.ts`) on the **development database** found **3 distinct names in 52 records**:
  - "MIT World Peace University": 48 records
  - two fictional demo colleges: 2 records each
- **0 records were linked automatically.** The registry starts empty and nothing is guessed. **All 3 names (52 records) need a decision** under Admin → Institutions → Names in older records.
- Typical first step: create "MIT World Peace University" from its name, verify it, and its 48 records link in one click.
- The typed text is kept, and every link can be undone.
- Certificates keep the institution name printed on them; they are never rewritten.
- Production has not been scanned (not deployed yet).

## K. Files changed

**New:**
- Services in `src/lib`: `institutions.ts`, `representatives.ts`, `delegations.ts`, `institution-documents.ts`, `institution-mapping.ts`
- Components in `src/components/institutions/`: `panels.tsx`, `doc-list.tsx`
- Admin pages in `src/app/(staff)/admin/`: `institutions/page.tsx`, `institutions/[id]/page.tsx`, `institutions/requests/page.tsx`, `institutions/names/page.tsx`, `delegations/page.tsx`, `tournaments/[id]/institutions/page.tsx`, `tournaments/[id]/delegations/[delegationId]/page.tsx`
- Portal pages in `src/app/(staff)/portal/`: `page.tsx`, `institutions/[id]/page.tsx`, `delegations/[id]/page.tsx`
- `src/app/(site)/institutions/join/page.tsx`
- APIs listed in L
- `prisma/migrations/02_institutions/migration.sql`
- Tests: `tests/unit/institutions.test.ts`, `tests/e2e/institutions.mjs`, `tests/tour-institutions.mjs`
- `docs/PART-2-INSTITUTIONS.md`

**Modified:**
- `prisma/schema.prisma`, `prisma/seed.ts` (guard and reset list)
- In `src/lib`: `permissions.ts` (new permissions and institution scope), `constants.ts` (Institution user role, audit actions), `accounts.ts` (self sign-up), `staff-home.ts`, `upgrade.ts` (name scan), `team-registration.ts`, `teams.ts`, `tournament-lifecycle.ts` (cancellation hook)
- `src/middleware.ts`, `src/components/layout/staff-shell.tsx` (navigation)
- `src/app/(staff)/admin/tournaments/[id]/page.tsx` (link)
- Tests: `tests/unit/access-control.test.ts`, `tests/e2e/run.mjs`

## L. APIs

| Route | Operations | Who |
|---|---|---|
| `GET /api/admin/institutions?similar=` | Duplicate suggestions | Platform administrators |
| `POST /api/admin/institutions` | create, update, status, alias, merge, rep (start review / request info / approve / reject / revoke), mapping-scan, mapping (map / create / ignore / undo), doc-review | Platform administrators (each operation re-checked) |
| `GET /api/admin/tournaments/[id]/institutions?q=` | Verified-institution directory (public details) | Tournament staff with `invitations.create` |
| `POST /api/admin/tournaments/[id]/institutions` | invite, resend, withdraw-invitation, review (8 actions), doc-review | That tournament's organisers |
| `GET /api/portal?search=` | Registry search to choose your institution (public details) | Institution users |
| `POST /api/portal` | request, update-request, submit-request, withdraw-request, update-institution, respond, start-delegation, update-delegation, submit-delegation, withdraw-delegation | Institution users (institution scope checked per id) |
| `POST /api/institution-docs` | Upload (multipart) | Signed-in staff; context permission checked |
| `GET /api/institution-docs/[id]` | Download | Permission-checked, recorded |
| `POST /api/institutions/signup` | Self sign-up (needs email delivery) | Public, rate-limited |

## M. Testing

- **Unit tests against a real database** (`npm run test:unit`): **65 / 65 passed**. 12 are new for this part, covering:
  - name similarity
  - create, plus duplicate warnings on create and rename
  - admin-only creation and aliases; affiliation loops refused
  - verification rules
  - the representative flow: nothing before approval, one open request, only institution users may ask, hidden from others, info loop, unverified institution blocks approval, rejection reason, proposal of a new institution, withdrawal
  - invitations: verified only, no duplicates, other tournament's organiser and representatives refused, B can't answer A's invitation, expiry, resend, decline
  - delegations: incomplete refused, wrong-tournament events refused, cross-institution and cross-tournament access refused, double submit refused, correction loop, approval locks edits, history, start twice returns the same one, reject then resubmit
  - suspended institution means read-only; revocation is immediate
  - documents: bad type 415, oversize 413, upload permissions, locked delegations, access matrix (own institution / other institution / organiser of this tournament / organiser of another tournament), replacement history, review rules, request evidence private, no file contents in audit
  - merge: references move, record kept as MERGED, alias added, clash refused
  - mapping: scan suggests but links nothing, link, undo, text unchanged
  - cancelling a tournament cancels its delegations
- **Browser and HTTP tests against a production build** (`npm run test:e2e`): **104 / 104 passed**. The new `institutions` suite has 11 steps:
  - the registry and duplicate warning over HTTP
  - organisers can't create institutions
  - invited institution users request; no access before approval; a requester can't approve themselves
  - **URL / id tampering refused**: B's page, profile, delegation start, admin pages and admin API
  - invitations limited to the tournament's own organisers; B can't answer A's invitation
  - delegation: incomplete refused, submit, double submit refused; B and the other tournament's organiser can't open or edit it
  - documents: locked when submitted; private document refused to the other institution, organisers and anonymous users; delegation document refused to the other organiser
  - correction loop; wrong tournament in the URL refused; reason required; approval
  - **revocation ends access in the same session**
  - all screens render: 9 profile tabs, tournament page, review page, requests page, names page
- **Typecheck, lint and production build:** clean.
- **Screenshots:** `docs/tour/14-…` to `19-….png`.

## N. Known limitations

- **Email isn't configured.** Invitations are portal-only, and this is shown as such. Self sign-up is disabled with an explanation, so representatives must be invited by an administrator for now. The sending-domain decision is still open.
- **Documents in production** need the private Supabase bucket configured (as athlete documents already do).
- **Managing other representatives:** representatives can see their colleagues but can't approve or remove them. That stays with platform administrators, by design for now.
- **Merging** is refused when both institutions take part in the same tournament. One of them has to be withdrawn first. There's no one-click "unmerge"; every moved id is recorded in `InstitutionMerge`, so a reversal can be scripted.
- **Delegation counts:** teams and participants are counted from records linked to the institution. Until older records are linked (section J) and the registration and teams modules set `institutionId`, those counts will be low.
- **Unchanged by design:**
  - Athlete registration still writes the typed university name, plus the old `College` record.
  - Linking new athletes to institution records belongs to the athlete registration module. The integration point is `Student.institutionId`.
  - The old `College.trusted` check stays until then.
- **Team managers:** their boundary uses the institution record once linked, with the typed text as fallback until then.
- **Registry search** uses simple contains-matching and in-memory similarity. That is fine for thousands of institutions; a search index would be needed for far more.
- **One intermittent warning seen once** in the older staff test suite: a hydration warning on `/admin/competition`, a page not changed in this part. It didn't recur in two later full runs. Not investigated further.

## O. Manual testing guide

These are local demo accounts. The commands come from section 14 of the Part 1 document.

1. Sign in as `admin@mitwpu.example` / `Admin@12345`.
2. Go to **Institutions → Add an institution**: "MIT World Peace University", short name "MIT-WPU", type University. Then type "MIT WPU Pune" in a second add form and watch the duplicate warning.
3. Open the institution → **Verify** (choose a method).
4. **Names in older records** → Scan → link "MIT World Peace University" to it. Check **Teams & participants** on the profile.
5. **Users → Invite** someone with role **Institution user**. Open the link in a private window, set a password and sign in. You land on **My institution**.
6. As that user, search for the institution → fill in your details → upload a PDF → Submit.
7. As admin, open **Representative requests** → Ask for more information. As the user, edit → Send again. As admin, **Approve**.
8. As admin, open a tournament: set it to "Open to other universities", move it to Registration open, add an event. Then go to **Institutions & delegations** → search → Invite (note "portal only").
9. As the representative, open the institution → **Accept** → fill in the delegation (event, manager, contact) → accept the declaration → **Save and submit**.
10. As admin or the tournament's organiser, open the delegation → **Request correction** (with a reason). As the representative, fix it and resubmit. As the organiser, **Approve**.
11. **Isolation check:** invite a second institution user for another institution. As them, paste the first institution's `/portal/institutions/<id>` or `/portal/delegations/<id>` URL: you get "not found".
12. **Revocation:** as admin, go to the institution → Representatives → **Revoke**. The representative's next click shows "not found".

## P. Completion status

| Feature | Status |
|---|---|
| Institution entity (identity, location, sports dept, verification, affiliation) | Fully implemented and tested |
| Registry: search, filters, pagination, create / edit | Fully implemented and tested |
| Verification workflow and history | Fully implemented and tested |
| Duplicate detection: normalisation, similarity, warnings on create and edit | Fully implemented and tested |
| Merge (reviewed, preserving) | Fully implemented and tested (no one-click unmerge) |
| Institution profile (9 sections) | Fully implemented and tested (all tabs render in the browser test) |
| Representative request / approval / info / reject / revoke | Fully implemented and tested |
| Institution user self sign-up | Implemented but not fully tested (needs email delivery; the disabled state is shown) |
| Invitations (multi-select, deadline, message, resend, withdraw, expire, accept / decline) | Fully implemented and tested |
| Email delivery of invitations | Not active (not configured); reported honestly |
| Delegations (create, edit, submit, review actions, resubmit, withdraw, cancel) | Fully implemented and tested |
| Documents (secure storage, validation, replace history, review, permission-checked download) | Fully implemented and tested (local storage; Supabase bucket path is the existing provider, not re-tested here) |
| Institution isolation and tournament scope (backend) | Fully implemented and tested, including id / URL tampering |
| Audit logging | Fully implemented and tested |
| Legacy-name migration (scan, review, link, undo) | Fully implemented and tested; production not yet scanned |
| Portal for representatives | Fully implemented and tested |
| Representatives managing other representatives | Not implemented (by design for now) |
| Production database migration | Written (additive); **not run** — needs your go-ahead |
