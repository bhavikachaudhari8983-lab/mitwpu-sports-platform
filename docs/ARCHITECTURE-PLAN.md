# Architecture plan: internal and inter-university tournaments

Status: **plan only, approved parts are implemented one at a time.** Updated 29 Nov 2026 after the inter-university
requirements review. Nothing in this document has been built yet unless marked "exists".

## 1. Principles

1. **One system, not two.** Internal MIT-WPU events and inter-university events use the same tournaments, entries,
   teams, fixtures and results. What differs is *configuration* (scope, rules, requirements), never separate code paths.
2. **Separate concepts stay separate.** Participation scope, event type, host institution, governing body and
   competition format are five independent settings.
3. **No hard-coded external rules.** No AIU (or federation) rule is built in. Organisers record the rulebook and version
   they apply and configure the requirements; officials verify them. Nothing states or implies affiliation with AIU.
4. **Institutions are records, not text.** Everyone and everything that represents an institution links to an
   Institution record.
5. **Access is decided on the server, by scope.** A person's access = their global role + their tournament roles + the
   institution(s) they represent. Every query for private data passes through the same scope filter.
6. **Additive, reversible migrations.** New tables and nullable links first; legacy text fields kept until validated.

## 2. The five tournament classifications

| Setting | Question | Where | Values |
|---|---|---|---|
| Participation scope | Who may take part? | Tournament | MIT-WPU only · open to other universities · inter-college · inter-university · invitational · university championship · governing-body competition |
| Event type | What kind of competition? | Tournament | e.g. championship, league, festival/meet, selection trials, friendly, invitational cup |
| Host institution | Who hosts? | Tournament → Institution | Any institution record (default: MIT-WPU) |
| Governing body | Whose rules? | Tournament | None · university · association · federation · AIU · other (named) |
| Competition format | How are matches organised? | Event (exists) | league, knockout, groups→knockout, double elimination, Swiss, ranked results |

Scope, event type and governing-body type are **admin-managed lists** (a `Classification` table: kind, value, label,
active), not code enums, so new types are added without a release. Format stays per event because one tournament can
mix formats.

## 3. New and changed entities

### New

| Entity | Purpose | Key fields |
|---|---|---|
| **Institution** | A university, college, school or other body | id, officialName, shortName, type (list value), parentInstitutionId (affiliating university), externalCodes (e.g. AISHE, AIU member code), address, city, state, country, officialEmail, officePhone, sports contact (name, email, phone), logo, verificationStatus (UNVERIFIED · PENDING · VERIFIED · REJECTED · MERGED), verifiedAt/By, verificationNotes, mergedIntoId, createdAt/By, updatedAt |
| **InstitutionAlias** | Other spellings that mean the same institution | institutionId, alias, normalizedAlias, source (legacy student / team / registry / manual) |
| **InstitutionDocument** | Supporting documents (recognition, authorisation letters) | institutionId, type, private file, uploadedBy, verifiedBy/At |
| **InstitutionRepresentative** | A person authorised to act for an institution | institutionId, staffUserId, role (REPRESENTATIVE · SPORTS_OFFICER · TEAM_MANAGER · COACH), tournamentId (optional: authorised for one tournament), status, authorisedBy/At, validUntil, revokedAt/reason |
| **Delegation** | An institution's participation in one tournament | tournamentId, institutionId, status (DRAFT · SUBMITTED · UNDER_REVIEW · CORRECTION_REQUESTED · CONFIRMED · REJECTED · WITHDRAWN), submittedBy/At, confirmedBy/At, declaration (text version + who accepted + when) |
| **DelegationHistory / DelegationDocument** | Every status change; eligibility proformas and letters | as for entries |
| **TournamentRulebook** | Rules applied to a tournament, versioned | tournamentId, version no., governingBodyType, governingBodyName, competitionType, rulebookName, rulebookVersion/year, official document file, organiser notes, lockedAt, createdBy, changeReason |
| **EligibilityRequirement** | One configured requirement | tournamentId (+ optional eventId), rulebookVersion, kind (AGE · DOB_CUTOFF · ENROLMENT · STUDENT_STATUS · INSTITUTION_TYPE · AFFILIATION · DOCUMENT · IDENTITY · TEAM_COMPOSITION · GENDER_CATEGORY · DECLARATION · FORM · INSTITUTION_CONFIRMATION · CUSTOM), parameters (JSON, validated per kind), required, verifiedByRole, label shown to athletes |
| **Classification** | Admin-managed lists (scope, event type, governing body, institution type) | kind, value, label, active, sortOrder |
| **MigrationCandidate / MigrationLog** | Institution migration review queue and per-record log | see §6 |

### Changed (additive only; nothing removed)

| Existing | Change |
|---|---|
| Student | + `institutionId` (nullable). `universityName` kept as legacy text |
| Team | + `institutionId`. `collegeName` kept |
| StaffUser | + `institutionId` (via InstitutionRepresentative for authority). `institution` text kept |
| Tournament | + `participationScope`, `eventType`, `hostInstitutionId`; governing body/rulebook move to TournamentRulebook. `scope` and `hostInstitution` text kept and mapped |
| Registration | + derived link to Delegation via (tournament, institution) |
| School / Campus (exists) | become units of the MIT-WPU Institution record |
| College (exists) | becomes the source of Institution records; kept read-only until validated |
| Certificate (exists) | **unchanged**: names and institutions on issued certificates are frozen by design and are not rewritten |

## 4. Entity relationships

```mermaid
erDiagram
  Institution ||--o{ InstitutionAlias : "known as"
  Institution ||--o{ InstitutionDocument : has
  Institution ||--o{ InstitutionRepresentative : "authorises"
  Institution ||--o{ Student : "represents"
  Institution ||--o{ Team : "represents"
  Institution ||--o{ Delegation : sends
  Institution |o--o{ Institution : "affiliates (parent)"
  StaffUser ||--o{ InstitutionRepresentative : "acts as"
  Tournament }o--|| Institution : "hosted by"
  Tournament ||--o{ TournamentRulebook : "applies (versioned)"
  TournamentRulebook ||--o{ EligibilityRequirement : defines
  Tournament ||--o{ Delegation : receives
  Delegation ||--o{ Registration : "groups (by institution)"
  Delegation ||--o{ Team : "groups (by institution)"
  Tournament ||--o{ Event : contains
  Event ||--o{ Registration : entries
  Event ||--o{ Team : entries
```

## 5. Roles and data separation

| Who | Can see / do | Limited to |
|---|---|---|
| MIT-WPU global admin (exists) | Everything, including institution verification and merges | — |
| Tournament staff (exists: organiser, registration manager, verification officer, referee, scorer, venue coordinator) | What their tournament role grants | That tournament (and court, if limited) |
| Institution representative (new) | Their delegation: participants, teams, documents, entries, eligibility status, institution-wise reports; submit and confirm the delegation | Their institution × the tournaments they're authorised for |
| Team manager (exists, to be re-based) | Their teams, squads, replacements, documents, correction requests | Their institution × their teams |
| Athlete (exists) | Their own records | Themselves |
| Public | Public tournament pages | No private data |

**One server-side rule:** `scopeFor(user)` returns {global?, tournament roles, institution ids}. Every list or record
of participants, teams, delegations, documents, registrations, verification records, reports and exports is filtered
through it. Each module's tests include an "institution A cannot read institution B" case.

## 6. Institution migration plan (nothing destructive)

| Step | What happens | Reversible? |
|---|---|---|
| M0 | Backup of production (Supabase backup + CSV export of affected tables); dry run on a copy first | — |
| M1 | Add new tables and nullable `institutionId` columns (migration file, reviewed) | Yes (unused columns) |
| M2 | Create the MIT-WPU record; create Institution records from the existing registry (`College`). Previously "confirmed" colleges start as VERIFIED with a note "confirmed in the legacy registry"; others UNVERIFIED | Yes (log) |
| M3 | Collect every distinct institution name from athletes, teams, team-manager accounts, tournaments | Read-only |
| M4 | Match: exact match after normalising (case, punctuation, "University"/"Univ."…) → linked and logged. Anything fuzzier (abbreviations like "COEP" vs "COEP Technological University", typos) → **review queue, never merged automatically** | Yes |
| M5 | Review screen: admin confirms "same as", "new institution" or "leave unlinked". Merges set `mergedIntoId` and add aliases; no row is deleted | Yes |
| M6 | Link athletes/teams/managers (`institutionId`); legacy text untouched; every change written to MigrationLog (record, before, after, batch, who) | Yes: undo by batch |
| M7 | Screens and rules read `institutionId`, falling back to legacy text for anything unlinked (shown as "unverified institution") | Yes |
| M8 | Only after validation and your approval: stop writing legacy text fields. Dropping them is a separate, later decision | — |

**Risks and how they're handled**

| Risk | Mitigation |
|---|---|
| Wrong merge joins two different colleges | No automatic fuzzy merges; review with record counts shown; merges are soft and reversible |
| Team managers lose access if their typed institution doesn't match | Keep legacy matching until their account is linked; migration report lists unlinked managers |
| MIT-WPU's own students | Linked by `isOurUniversity`/ERP school, not by typed name |
| Issued certificates show old spellings | Intentional: certificates are historical records and stay as issued |
| Existing "AIU" tournaments change behaviour | Converted to governing body = AIU plus requirement rows that reproduce today's behaviour, marked "migrated defaults: please review"; organisers confirm or change them |
| Production is PostgreSQL, development SQLite | Reviewed migration files (exists: `db:migration:new`, `db:migrate:deploy`) and a dry run on a copy |
| Two dev servers sharing one build folder | Environment note: use `NEXT_DIST_DIR` for any second server |

## 7. Workflows affected (designed in their own parts)

- **Tournament configuration:** five classifications; rulebook (versioned, document attached); eligibility requirements
  → a generated verification checklist; the configuration in force is locked when registration opens; changes after
  that create a new version with a reason.
- **Registration:** the form asks only what the tournament's requirements need; athletes pick an institution from the
  registry (or propose a new one → UNVERIFIED, reviewed).
- **Delegations (inter-institution tournaments):** representative builds the delegation (participants, teams,
  documents, declaration) → submits → organiser reviews → correction requests → confirmed. Internal tournaments skip
  delegations unless configured.
- **Verification:** checklist items come from the tournament's requirements; institution-level items (institution
  verified, delegation confirmed) are checked once per delegation, not per athlete.
- **Teams:** bound to the manager's institution; exceptions (e.g. a guest player) only with an organiser-approved,
  recorded exception; replacements follow the tournament's configured rules.
- **Fixtures/draws:** optional institution-aware draw rules (e.g. keep same-institution entries apart in early rounds).
- **Results, rankings, certificates, reports:** institution comes from the record; institution-wise lists, medal
  tables and statistics; exports filtered by scope.

## 8. Revised roadmap

| # | Part | Original screen | Why here |
|---|---|---|---|
| 1 | **Roles, permissions and institution scope** (review + `scopeFor`) | — | Every later part relies on it |
| 2 | **Institutions & Delegations (a): institution registry, verification, migration + review** | — | Registration, teams, verification and reports all need institution records |
| 3 | **Institutions & Delegations (b): representatives, delegations, declarations** | — | Inter-university registration flows through delegations |
| 4 | Tournament lifecycle | 01 | Adds the delegation-aware stage checks |
| 5 | Tournament configuration: classifications, rulebook, eligibility requirements (replaces hard-coded AIU) | 02 | Defines what registration and verification require |
| 6 | Registration (tournament-specific forms) | — (existing form) | Uses 2 and 5 |
| 7 | Entries & verification (generated checklist) | 05 | Uses 3, 5, 6 |
| 8 | Team management (institution-bound) | 10 | Uses 2, 3, 7 |
| 9 | Events, formats, draws & fixtures | 04 | Needs confirmed entries and teams |
| 10 | Live scoring & check-in | 06 | Needs fixtures |
| 11 | Results, rankings, brackets (incl. institution-wise) | 07 | Needs results |
| 12 | Public tournament page | 08 | Shows 9–11 |
| 13 | Venue scoreboard | 09 | Shows 10 |
| 14 | Organiser dashboard | 03 | Reads every module, so it's reviewed after them |
| 15 | Certificates | — | Needs verified results |
| 16 | Notifications (email waits for a sending domain; SMS/WhatsApp need a provider) | — | Used by all; channel work is separate |
| 17 | Reports, exports, audit & institution-wise reporting | — | Needs the data of all parts |
| 18 | Venue mode (screens for the existing offline tooling) | — | Needs 10 |
| 19 | Go-live (GitHub, production migration, deployment) | — | Needs your approval |
| — | Payments | — | On hold |

## 9. Module dependencies

```mermaid
flowchart LR
  P1[1 Roles & scope] --> P2[2 Institutions]
  P2 --> P3[3 Delegations]
  P1 --> P4[4 Lifecycle]
  P2 --> P5[5 Configuration & rulebook]
  P4 --> P5
  P5 --> P6[6 Registration]
  P2 --> P6
  P3 --> P7[7 Entries & verification]
  P6 --> P7
  P7 --> P8[8 Teams]
  P3 --> P8
  P7 --> P9[9 Fixtures]
  P8 --> P9
  P9 --> P10[10 Scoring & check-in]
  P10 --> P11[11 Results & rankings]
  P11 --> P12[12 Public page]
  P10 --> P13[13 Scoreboard]
  P11 --> P14[14 Dashboard]
  P11 --> P15[15 Certificates]
  P7 --> P16[16 Notifications]
  P11 --> P17[17 Reports]
  P2 --> P17
  P10 --> P18[18 Venue mode]
```
