# Project-wide phase: UI/UX, functionality audit and workflow integration

Status: implemented and tested on the development (SQLite) database.

- No database changes in this phase: no schema change, no migration.
- Nothing is committed.
- Part 11 has not been started.

---

## 1. Initial audit findings

### How the audit was done
The audit was run against the real, running application, not inferred from file names.

`tests/audit/crawl.mjs` is a new, repeatable crawler. It signs in as each seeded role:
- anonymous visitor;
- platform admin;
- organiser (Official + organiser assignment);
- medical;
- coach;
- team manager;
- institution representative;
- student (OTP).

As each role, it opens every page reachable through links (255 pages) and records:
- HTTP status;
- JavaScript and console errors;
- dead links (`href="#"`, empty, `javascript:`) and link targets that return 404 or 500;
- **buttons with no handler** — no React `onClick`, not a submit button inside a form, not a `<summary>` or popover control, and no click-handling parent;
- placeholder text ("lorem", "coming soon", "TODO", "undefined", "NaN", "[object Object]", "no data found");
- the number of `<h1>` headings;
- unlabelled form controls;
- links and buttons with no accessible name;
- sideways scrolling at 390 px.

Actions (create, save, approve, publish, score, export…) were checked by the existing browser suites. Those 161 steps really submit, persist, reload and check the database. They are listed in §15.

### Functionality inventory (first crawl)
| Element | Current behaviour | Problem | Required behaviour | Category | Status |
|---|---|---|---|---|---|
| Buttons, all pages, all roles | Every visible button has a working handler or is a form submit | — | — | Functional | No dead buttons found |
| Placeholder / fake text | None found on any page | — | — | — | OK |
| Links shown to organisers: Institutions, Venues, Competition, Rulebooks, athlete profile | Led to "Access denied" (403) | Links shown regardless of permission | Show only to people who can open them; otherwise explain or link to the tournament | Broken | **Fixed** |
| Certificate download links (event page, organisers) | 404 | Download route allowed only admins and owners, though organisers may issue certificates | Allow staff holding `certificates.issue` in that tournament | Broken | **Fixed** |
| Staff sidebar | Flat list of 22 links from the old single role | Tournament assignments ignored: an organiser had no link to their tournaments and landed on the verification desk | Grouped, permission-aware navigation | Poor UX / missing | **Fixed** |
| Team manager / representative navigation | Only "My teams" / "My institution" | Their Teams, Fixtures and Confirm-athletes pages existed but had no navigation | Show them | Missing | **Fixed** |
| Tournament pages | 8 header buttons as navigation on the overview; every sub-page repeated "← name" | No sense of place; no single tournament workspace | Breadcrumb + permission-aware tabs | Poor UX | **Fixed** |
| Tournament process | Status badge plus a "needs attention" list | No view of where the tournament is in the process, who is responsible, what is waiting, what blocks the next stage | Workflow guide | Missing | **Implemented** |
| Organiser / official dashboard | None (officials landed on the verification desk) | Phase 10 requirement | Role dashboard | Missing | **Implemented** (`/work`) |
| Admin dashboard | Athlete-registration focused | No tournament overview | Tournament section | Partially functional | **Improved** |
| Venue scoreboard | Showed "0–0" when no score was published, even with public live scores switched off | Fake score | "vs" until a score is published | Fake data | **Fixed** |
| Public match page | No `<h1>` | Accessibility | Heading "Home v Away" | Accessibility | **Fixed** |
| Match day filters, event competition form, institution requests, scoreboard | Sideways scrolling on phones | Long `<select>` options, long unbroken text, fixed widths | No horizontal overflow | Responsive | **Fixed** |
| Management tables on phones | Seven columns squeezed into 390 px | Unreadable | Readable columns, contained scrolling | Responsive | **Fixed** |
| Filter forms on phones | Filled the first screen | List below the fold | Collapsible filters | Poor UX | **Fixed** |
| Representative document upload "Document type" | Select without a label link | Accessibility | Labelled | Accessibility | **Fixed** |
| Running match clock (public) | Computed from `Date.now()` during render | Hydration mismatch | Same first render on server and client | Broken | **Fixed** (in Part 10 follow-up) |
| Settings forms | "Unsaved changes" text only | Leaving lost changes silently; no undo | Warn before leaving; discard button | Missing | **Fixed** |
| Slow page clicks | Nothing happened until the page arrived | Looked unresponsive | Immediate feedback | Poor UX | **Fixed** (progress bar) |

The admin dashboard and every role home show only counts computed from the database. No fake statistics were found or added.

## 2. Outdated pages redesigned
- **Staff shell, every staff page:**
  - grouped sidebar with section headings;
  - accent bar on the current item;
  - avatar block;
  - public-site and collapse controls in the footer;
  - wider sidebar so the brand lock-up keeps its minimum size.
- **Tournament workspace, all 8 sections and their detail pages:** a shared header (breadcrumb, stage badge, public-page link) and tab bar.
- **Tournament overview:** the cluttered header button row is gone. A workflow guide and a single primary next action replace it. Other lifecycle actions are outline buttons.
- **Admin dashboard:** new Tournaments section with stage counts and tournament cards. Athlete and competition content moved under its own heading.
- **New My work page** for tournament staff and officials.
- **Venue scoreboard:** responsive sizes.
- **Public match page:** proper title.

## 3. Broken buttons / actions fixed
1. Five links that led organisers to 403 pages:
   - Competition (back link);
   - Venues & courts (two places);
   - Institution registry;
   - Rulebook library;
   - athlete profile (registration and verification detail).
2. Certificate PDF links returned 404 for organisers who issue certificates.
3. The tournament overview's primary action was "Complete" (an administrator skip) during registration. It is now the natural next step ("Close registration", "Publish", "Move on: …").
4. The scoreboard's fake "0–0".

No button without a handler was found anywhere.

## 4. New or improved components
| Component | Purpose |
|---|---|
| `components/layout/staff-shell.tsx` | Grouped navigation; focus-managed drawer (focus in, Escape, scroll lock, focus back); badges |
| `lib/staff-nav.ts` | Builds the navigation on the server from base role + active tournament assignments |
| `components/tournaments/workspace-tabs.tsx` | Tournament section tabs with waiting counts, `aria-current` |
| `app/(staff)/admin/tournaments/[id]/layout.tsx` | Tournament workspace header (breadcrumb, stage, public link, tabs) |
| `components/tournaments/workflow-guide.tsx` | Process stepper with current step, responsible role, waiting tasks, next-stage blocker, next action |
| `lib/work-dashboard.ts` | Tournament cards, platform tournament overview, the viewer's match duties (real counts, permission-filtered) |
| `components/staff/tournament-cards.tsx` | Tournament cards and duty list used by the dashboards |
| `components/ui/filter-panel.tsx` | Collapsible filters (folded on phones unless a filter is active; works without JavaScript) |
| `components/ui/nav-progress.tsx` | Top progress bar for in-app navigation (announced to screen readers) |
| `lib/use-unsaved.ts` | One shared unsaved-changes guard (tab close and in-app links) |

Global CSS rules:
- selects never widen the layout;
- grid cells and filter labels can shrink;
- long tokens wrap;
- management tables keep a readable minimum width and scroll in their own box with the first column pinned on phones (`table-fluid` opts small tables out);
- reduced-motion support for the progress bar.

## 5. Navigation improvements
- **Sections:**
  - Home (role home: Dashboard, My work, Medical, My players, My teams, My institution);
  - Tournaments: All / My tournaments, up to 4 of the person's own tournaments, Match day, Live scoring;
  - Athletes: Ready to approve (with count), Athletes, Verification desk, Eligibility review, QR scanner;
  - Participation (representatives and managers): Teams & squads, Fixtures, Confirm athletes;
  - Competition, Institutions (with waiting representative requests), Administration — admins only;
  - My access.
- **Permissions:** every item is shown only when its page opens for that person. The crawl confirms no navigation item or link leads to "Access denied" for any role.
- **Current page:** the most specific matching item is marked current, so a tournament link wins over "My tournaments".
- **Breadcrumbs and tabs** in the tournament workspace. Back links remain on detail pages.
- **Phones:** a focus-managed drawer. Collapse/expand still works on desktop.
- **Landing page:** officials now start at **My work** instead of the verification desk. The sign-in landing rules were updated so their tournament pages are valid callback targets.

## 6. Dashboard improvements
| Role | Dashboard | Shows (all from the database) |
|---|---|---|
| Platform administrator | `/admin` | **New:** tournaments in progress / registration open / upcoming / awaiting approval / drafts; the most active tournaments with what is waiting. Kept: attention list, live and upcoming matches, athlete pipeline, medals, students table |
| Organiser / tournament staff | `/work` (new) | Their tournaments: stage, their role, registrations to review, open verification cases, squads to approve (only those they may see), live and today's matches, what blocks the next stage. Their match duties. Tools |
| Official / scorer | `/work` | The above plus assigned matches (live first) with Match sheet and Score buttons |
| Team manager | `/manager` (kept) + navigation to Teams & squads and Fixtures | Teams dashboard, squad status, corrections, fixtures |
| Institution representative | `/portal` (kept) + navigation to Teams, Fixtures, Confirm athletes | Institution, invitations, delegations, confirmations |
| Medical, coach | `/medical`, `/coach` (kept); My work appears when they hold a tournament role | — |

## 7. Forms improved
- **Settings section forms** (every Part 4 section):
  - warning before leaving with unsaved changes (closing the tab or clicking a link);
  - "Discard changes" button;
  - "Unsaved changes" announced as a status.
- **Tournament wizard:** now uses the same shared guard; its local draft and autosave are unchanged.
- **Filter forms** (registrations, verification, teams, match day): collapsible with an active-filter count.
- Document-type select labelled.
- Selects and labels no longer overflow on phones.

## 8. Workflows integrated
The guide follows the stages switched on for that tournament (no approval stage, no registration).

| Step | Stages | Responsible | Waiting tasks shown (real counts) | Links to |
|---|---|---|---|---|
| Set up | Draft | Organiser | — | Edit wizard |
| Approval | Under review, Approved | Platform administrator | — | Overview (review action) |
| Publish | Published | Organiser | — | Public page settings |
| Registration | Registration open / closed | Registration officer | Entries and team registrations waiting | Registrations |
| Verification & squads | Verification, Participants confirmed | Verification officer | Open cases, squads to approve | Verification |
| Draws & fixtures | Fixtures published | Organiser | Events without fixtures, unpublished fixtures | Fixtures & draws |
| Matches | In progress | Officials & scorers | Live, still to play, results to approve, open protests | Match day |
| Results & certificates | Completed → Certificates issued | Organiser | Events without final positions, certificates issued | Fixtures |
| Archive | Archived | Platform administrator | — | — |

**Next stage:** the guide shows the Part 3 blocker for it (`stageBlocker`), so nobody is told "ready" when something blocks it.

**Pause / postpone:** the guide shows where the tournament will resume.

**Next action:** the main button is the next lifecycle action that this person is actually allowed to take. Skipping still needs the existing administrator rules.

## 9. Backend / API changes
- `GET /api/certificates/[code]` also allows staff holding `certificates.issue` in the certificate's tournament.
- `/work` added to the middleware rules: ADMIN, OFFICIAL, MEDICAL, COACH. It shows only the person's own data.
- New read models in `lib/work-dashboard.ts` and `lib/staff-nav.ts`. No new write endpoints.

## 10. Database changes
None.

## 11. Security and permission fixes
- Navigation and links are now permission-aware. Server checks are unchanged and still enforced on every page and API.
- The tournament workspace layout renders nothing about a tournament (name, counts) for anyone without `tournaments.view`.
- Dashboard counts are shown only for sections the viewer may open (e.g. no registration count without `registrations.view`).
- The certificate route is widened only to holders of the matching tournament permission. The owner and admin rules are unchanged.
- No permission was weakened. No role gains access to pages it couldn't open before; it only gains links to pages it could already open.

## 12. Responsive improvements
- Phone overflow fixed on match day, the event competition page, institution requests and the venue scoreboard. The final crawl found no sideways scrolling on any of the 255 pages.
- Management tables: readable minimum width, contained scrolling, pinned first column.
- Filters fold away on phones.
- Tournament tabs scroll sideways instead of wrapping.
- The workflow stepper uses 2, 4 or 8 columns depending on width.
- Drawer navigation on phones and tablets.

## 13. Accessibility improvements
- Public match page `<h1>`.
- Labelled document-type select.
- Drawer: focus moves in and back, Escape closes, the background doesn't scroll.
- `aria-current` on navigation, tabs and the current workflow step.
- Step states spelled out for screen readers.
- Badges include "waiting" text.
- The progress bar announces "Loading page…".
- The stepper doesn't rely on colour alone: ticks, numbers and text.
- The crawler now checks headings, labels and accessible names on every page.

## 14. Performance improvements
- Navigation is built in one server pass (at most 3 small queries) instead of a client-side role list.
- Tournament cards query only the counts the viewer may see, at most 8–12 tournaments.
- Plain `<details>` and server components were used instead of new client libraries. No dependencies were added.
- One shared document listener for the unsaved-changes guard and one for navigation progress.

## 15. Tests performed
- **Unit tests** (`npm run test:unit`).
- **Main browser suites** (`npm run test:e2e`, 147 steps): sign-in, student registration, admin, access, institutions, lifecycle, settings, squads, fixtures, matches, portal…
- **Registrations e2e** (`npm run test:e2e:registrations`).
- **Venue-laptop round trip** (`npm run test:venue`).
- **Audit crawler**, before and after (`node tests/audit/crawl.mjs`).
- TypeScript and ESLint.
- Screenshot review at 1280 px and 390 px (`docs/tour/60–64`).

**Functionality test matrix**

| # | Page / feature | Action | Expected | Actual | Status |
|---|---|---|---|---|---|
| 1 | Login | Staff and student sign-in, lockout, wrong OTP | Correct landing, errors | signin suite | Pass |
| 2 | Navigation | Crawl every link for 8 roles | No 403/404, no dead links | 0 findings | Pass |
| 3 | Create tournament | Wizard steps | Saved draft | lifecycle / fixtures suites | Pass |
| 4 | Edit tournament | Wizard edit, slug history | Saved, old URL redirects | lifecycle / portal | Pass |
| 5 | Tournament settings | Section save, publish version | Persisted, versioned | settings suite | Pass |
| 6 | Publish tournament | Lifecycle publish / visibility | Public only when published | lifecycle / portal | Pass |
| 7 | Search tournament | Public discovery, admin list filters | Real results | portal / admin | Pass |
| 8 | Registration | Athlete and team registration, review | Persisted, history | registrations suite | Pass |
| 9 | Verification | Cases, decisions, institution confirmation | Persisted | verification (in registrations run) | Pass |
| 10 | Institution management | Registry, representatives, delegations | Persisted | institutions suite | Pass |
| 11 | Team creation | Team and squad | Persisted | squads suite | Pass |
| 12 | Squad submission | Submit / approve / lock | Persisted | squads suite | Pass |
| 13 | Draw generation | Draft, approve, publish | Recorded, private until published | fixtures suite | Pass |
| 14 | Fixture publication | Publish, schedule | Public sees it | fixtures / portal | Pass |
| 15 | Match assignment | Officials | Scoped permissions | matches suite | Pass |
| 16 | Live scoring | Score events, sync, conflicts | Event-sourced | matches suite | Pass |
| 17 | Match completion | Result submit / approve | Independent approval | matches suite | Pass |
| 18 | Public visibility | Draft / private / internal | Hidden everywhere | portal suite | Pass |
| 19 | Result display | Approved only | Correct | portal suite | Pass |
| 20 | Export | CSV / PDF reports | Real data, audited | admin / fixtures / squads | Pass |
| 21 | Permissions | Unrelated staff 404, missing permission 403 audited | Correct | access + every suite | Pass |
| 22 | Mobile navigation | Drawer at 390 px | Opens, focus managed | Screenshot 63; crawler at 390 px | Pass |
| 23 | Forms | Validation, unsaved guard | Errors, warning | settings / student suites | Pass |
| 24 | Error handling | Refused actions show reasons | Messages | All suites | Pass |
| 25 | Refresh persistence | Reload after actions | Data kept | student / matches / settings | Pass |
| — | Workflow guide | Overview shows step, tasks, blocker, next action | Correct for stage | Screenshot 61, checked by hand | Pass (no automated test yet) |
| — | My work | Organiser sees own tournament and duties | Real counts | Screenshot 62, checked by hand | Pass (no automated test yet) |

## 16. Test results (final runs, fresh seed each)
| Suite | Result |
|---|---|
| Unit | **173 / 173** |
| Main browser suites | **147 / 147** on the run after the navigation / workspace changes. The last run (after the sidebar-width and stepper polish) was **146 / 147**: the one failure is the intermittent hydration warning in §17 |
| Registrations e2e | **14 / 14** |
| Venue round trip | OK |
| Audit crawler | **255 pages, 0 findings** (first run: 37 pages with findings, 13 broken targets) |
| TypeScript | clean |
| ESLint | 1 warning (unused constant in `competition.ts`, pre-existing) |

Rate limit: running the student OTP flows in several suites back to back on one server hits the OTP limit (15 per 10 minutes per IP). Suites were rerun after a restart, as before.

## 17. Remaining broken functionality
1. **Intermittent React hydration warning (#418).**
   - Seen once per few full runs, each time on a different page (`/admin`, `/tournaments/…/results`, `/status`), and only during fast test navigation or reloads.
   - Not reproducible on 25 consecutive clean loads.
   - No time- or browser-dependent rendering was found in client components.
   - It doesn't break the page (React re-renders on the client), but the cause is unknown.
2. **Student registration test typing flake.** Once, the address field received only part of the typed text in the full run. The suite passes on its own (55/55).

## 18. Remaining design issues
- Many detail pages still use the earlier card-and-definition-list styling. It is consistent with the design tokens, but not redesigned page by page.
- The tournament overview "Overview" card uses a two-column definition list that wraps long sport lists. A single column or chips would read better.
- The admin dashboard is long. The athlete table could move to its own page; `/admin/students` currently redirects to the dashboard.
- There are no per-page loading skeletons beyond the existing ones. The global progress bar covers navigation feedback, because route-group loading files hang same-page filter navigation in this Next.js version.

## 19. Features not implemented
- Bulk actions on the registrations, verification and teams tables (bulk approve exists only for athletes).
- Sortable column headers on management tables (sorting is offered through the filter forms).
- Automated tests for the workflow guide and My work page (checked by hand and by screenshot).
- An organiser "schedule conflicts" panel on My work. Conflicts are shown on match day and in the fixtures tools.
- Unsaved-changes guard on every form: it covers the settings sections and the wizard. Short single-action forms submit immediately.

## 20. Manual testing guide
1. Sign in as `admin@mitwpu.example`.
   - Check the sidebar sections and the Tournaments section on the dashboard.
   - Open the Inter-University Games: breadcrumb, tabs (Registrations shows the waiting count), Tournament progress.
2. On the overview, check that the main button is the next step ("Close registration"), not a skip.
3. Assign `official@mitwpu.example` as Organiser (Settings and staff), then sign in as the official:
   - you land on **My work**, with the tournament card, your match duties and tools;
   - the sidebar shows My tournaments and the tournament itself;
   - no item leads to "Access denied".
4. As the organiser, open the event competition page and the fixtures page: no links to admin-only pages; certificate PDFs open.
5. Open Settings, change a field, then click another tab: you are asked before leaving. "Discard changes" restores the values.
6. On a phone (390 px):
   - open the menu: focus is in the drawer and Escape closes it;
   - open Registrations: filters are folded, the table scrolls inside its box with names pinned.
7. Open the venue scoreboard for a live match without a published score: it shows "vs", not "0–0".
8. Rerun the audit: `BASE=http://localhost:3000 node tests/audit/crawl.mjs`.

### Prioritised remaining issues
1. Find the cause of the intermittent hydration warning (§17.1): run the suites against a development build to get the unminified message.
2. Add e2e checks for the workflow guide and My work.
3. Bulk actions and column sorting for the registration and verification tables.
4. Move the athlete table off the admin dashboard to a real `/admin/students` page.
5. Redesign the remaining detail pages to the workspace pattern.
