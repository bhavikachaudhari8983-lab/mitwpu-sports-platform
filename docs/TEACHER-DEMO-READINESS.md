# Teacher demonstration readiness (1 Dec 2026)

**Status:** implemented and tested **locally** (commit `cf37dd8`, branch `release/demo-2026-12-01`).
- The live site and the hosted demonstration database are **unchanged**: deploying needs your approval.
- Screenshots are in `docs/tour/demo-readiness/`: `before-*` is the live site today, `after-*` is the new version
  running locally with production settings.

## 1. Issues discovered (on the live site)
**Content and data**
- **Scope contradiction:** "MIT-WPU Inter-*University* Games 2026" was labelled "MIT-WPU internal", and every team
  was an MIT-WPU school.
- **Impossible dates:** registration was "open until 30 Jan 2027" for a tournament running 1–10 Dec 2026.
- **Results from the future:**
  - "Final" badminton results were dated 8 Dec and football results 4 Dec (today is 1 Dec);
  - 11 results were dated in the future;
  - several events fell outside the tournament's dates.
- **Wrong order:** a match was frozen "live" (Matchday 3) while Matchday 2 was dated 4 Dec. Its live clock grew for
  hours.
- **A tournament in progress still had "6 registrations to review".**
- **Approved squads showed "Verification pending".**
- **Placeholder content:**
  - contact `sports.office@mitwpu.example` / `+91 20 5550 0100` and "Pavilion Building (demo address)";
  - venue "Main Campus Sports Complex (demo)" at "Main Campus (fictional)";
  - names inconsistently tagged "(demo)";
  - a real university (COEP) named on a fictional manager;
  - "Hoop It Up 2027 (demo)".
- **Old branding:** the footer still mentioned "Sports Sphere".

**Experience**
- The home page explained athlete registration as if it worked here ("Sign in with OTP…", what to upload, FAQ),
  and gave teachers no guidance at all.
- "Register" and "My account" in the header and phone bar led to a dead end (athlete sign-in isn't connected).
- **Bug:** when nothing was live, the hero showed a white circle. The white MIT-WPU logo was drawn on white.
- Match rows on phones spent three lines on metadata and squeezed team names.
- The tournament overview had no summary and a very long events list.
- The visiting team manager had no team, so squad management couldn't be shown.

## 2. What was fixed
| Area | Change |
|---|---|
| **Synthetic dataset** | New seed profile `SEED_PROFILE=demonstration` (`prisma/demonstration.ts`): one coherent story dated from the day it runs |
| ↳ Inter-School Championship 2026 | Internal (MIT-WPU schools). Dates D-3 … D+5; registration closed D-10. Badminton and the 100 m finished in the past with medals and certificates; football matchdays 1–2 played; matchday 3 **scheduled, not frozen live**, so it can be started and scored live during the demo. Other events are still to come. Lifecycle history recorded. Leftover entries declined with a reason. Every approved entry verified |
| ↳ Inter-University Games 2027 | Inter-university, registration open (D-5 … D+25), games D+40 … D+44. Three fictional universities invited (2 accepted). A **submitted squad awaiting approval** (Konkan Coast Mariners, managed by the demo team manager) and an **approved squad** (Sahyadri Spikers) with verification to match |
| ↳ Names and places | Realistic synthetic names (no "(demo)" tags); institutions marked "(fictional)"; venue "University Sports Complex, MIT World Peace University, Kothrud, Pune"; the draft renamed; the old tournament address redirects (308) |
| **Guided tour** | `/explore`: a 10-minute tour, a module map (13 modules: what, who, where), staff roles, how demo logins work (credentials only from the presenter, never on the site), and what isn't connected. Home-page "Explore the platform" section |
| **Registration walkthrough** | `/explore/registration`: the real athlete flow in 9 steps. For each: what the athlete does, what the system checks, where staff see it. Labelled "Walkthrough — nothing is submitted or saved"; its buttons only move between steps |
| **Navigation** | In the demonstration, header and phone bar show **Explore** (and **Staff**) instead of Register / My account. The open-tournament card opens the tournament page ("Details & registration") |
| **Honest content** | Footer, home contact and privacy notice say no helpline or grievance officer is staffed on the demonstration. "Sports Sphere" removed. The registration explanation is labelled as such and links to the walkthrough |
| **Match cards** | Redesigned everywhere (overview, schedule, results, team pages): time and status column; each side on its own line with its score; winner emphasised; one venue line; phone friendly; screen readers still hear "Score 2–1" |
| **Tournament overview** | "At a glance" strip from real counts (sports · events, approved teams · athletes, matches played of total, medals awarded); collapsible sports list |
| **Home hero** | Logo fixed (colour logo on the white badge) |
| **Staff** | Plural labels ("1 squad to approve") and readable dates on tournament cards; tighter workspace tabs |
| **Tools** | `tests/audit/demo-consistency.mjs` checks a demonstration database before a demo. It passes on the new data and reports 19 problems on the old live data. The crawler is parameterised for the demonstration |

## 3. Screenshots (in `docs/tour/demo-readiness/`)
- **Home:** `before-1280-home.png` → `after-1280-home.png` (tour section, honest registration section, fixed logo).
- **Overview:** `before-1280-tournaments-mitwpu-inter-university-games-2026.png` →
  `after-1280-tournaments-mitwpu-inter-school-championship-2026.png` (coherent dates, at a glance, match cards).
- **Phone schedule:** `before-390-…-schedule.png` → `after-390-…-schedule.png`.
- **New pages:** `after-1280-explore.png`, `after-1280-explore-registration.png`,
  `after-1280-tournaments-mitwpu-inter-university-games-2027.png`.
- **Staff:** `after-staff-organiser-my-work.png` (two tournaments, real work waiting),
  `after-staff-organiser-squads.png`, `after-staff-team-manager.png` (a real squad to manage),
  `after-staff-admin-dashboard.png`.

## 4. Routes that are fully functional (tested in the demonstration setup, demo mode off)
- **Public:** `/`, `/tournaments` (search and filters), the overview and its Schedule, Fixtures & brackets, Live,
  Results, Standings, Teams, Announcements and Venues tabs, plus the venue scoreboard, for both tournaments. Also
  `/matches/[id]`, `/events`, `/explore`, `/explore/registration`, `/privacy`, `/verify` (certificate check),
  `/staff/login`, `/sitemap.xml`, `/robots.txt` and the public APIs.
- **Staff**, each limited to its role:
  - Administrator: dashboard, tournaments (workspace, progress guide, settings, registrations, verification,
    teams, fixtures, institutions, public page), sports, competition, venues, institutions, rulebooks,
    announcements, users and roles, audit log, settings.
  - Organiser: My work and their tournaments.
  - Official: match day, live scoring, verification desk, QR scanner, eligibility review.
  - Team manager: my teams, squads, fixtures.
  - Representative: institution portal, teams, fixtures, confirmations.
  - Medical, coach: their pages.

## 5. Routes that are incomplete or intentionally limited
- **`/register` and `/status` (athlete self-service):** these say clearly that athlete sign-in isn't connected (no
  SMS or email delivery). The walkthrough explains the process instead.
- **`/institutions/join`:** institution self sign-up politely refuses because it needs email delivery.
- **External checks:** ERP, DigiLocker and passport verification aren't connected.
- **Live scores:** nothing is live until someone starts a match. This is intentional: start matchday 3 as the
  Official to show live scoring.

## 6. Tests and results (local, on commit `cf37dd8`)
| Test | Result |
|---|---|
| Unit | **175 / 175** |
| Browser suites (test profile) | **147 / 147** |
| Registrations browser suite | **14 / 14** |
| Crawl of the demonstration setup (7 roles, phone overflow, dead links / buttons, JS errors, labels) | **253 pages, 0 findings** |
| Content scan of all 31 public pages ("(demo)", Sports Sphere, placeholder contacts, sign-in codes, seed passwords, COEP, errors) | **0 problems** |
| Demonstration data consistency | **Consistent** (0 future results, 0 frozen live matches, 0 events or matches outside tournament dates, 0 waiting entries in the running tournament, 0 approved squads with unverified players) |
| TypeScript, ESLint | Clean (1 pre-existing unused-constant warning) |

## 7. Remaining security risks
1. The hosted demonstration's passwords are in a private file on your Mac. If you share a login, anyone with it can
   act in that role, on synthetic data. They can be re-issued at any time with `scripts/setup-demonstration.ts`.
2. Rate limits are kept in memory per server instance.
3. The old database (disconnected, locked) still contains the seed accounts with the published passwords and one
   possibly-real athlete record. Decide whether to delete it, after keeping the backups.
4. The `service_role` key is server-only by design. It was checked to be absent from the browser bundle.

## 8. Ready to demonstrate?
**Locally, yes.** On the live site, **after deployment**, which needs your approval. The deployment would:
1. Take a verified backup of the hosted demonstration database. It holds synthetic data only.
2. Re-seed it with `SEED_PROFILE=demonstration`. This **replaces its synthetic data**; no real data is involved.
3. Run `scripts/setup-demonstration.ts`. This **issues new demo passwords** (the private file is updated).
4. Deploy commit `cf37dd8`.
5. Run the live checks: public routes, content scan, consistency check, security checks.

**Timing:** the story is dated from the day the seed runs. Re-run it the day before or the morning of the demo,
so "today's" matches and "in progress" stay true. The consistency check says when it's needed.

## 9. Before a real university deployment
- Connect real services: SMS / email for athlete sign-in and notifications; the university ERP and SSO;
  DigiLocker / Aadhaar Offline; passport checks.
- Then switch `PUBLIC_DEMONSTRATION` off and publish the real sports-office and grievance-officer contacts.
- Load real reference data (schools, venues, sports, rules) through the admin screens; no seed.
- Fix the remaining audit items:
  - foreign keys for the soft references (after an orphan check);
  - a shared rate-limit store;
  - finding the intermittent hydration warning.
- Get a security review and university approval of the decisions in `docs/PART-10-PUBLIC-PORTAL.md` §17 (roster
  visibility, provisional results, indexing, contact visibility).
- Decide what happens to the old database.

## Deployment record (1 Dec 2026, approved)
1. **Backup** of the hosted demonstration database (synthetic only): 106 tables, 756 rows, verified (0 mismatches).
   Saved in `~/mitwpu-db-backups/demo-20261201-*-before-reseed/` (owner-only).
2. **Re-seed:** `SEED_PROFILE=demonstration` on the hosted database. The migration history was already up to date
   (no schema change). New demo passwords were issued **in the same step**, so the seed's published passwords were
   never left active.
   - The consistency check passes.
   - All 7 accounts work only with their new private passwords (`~/mitwpu-demo-private/demo-accounts.txt`, mode
     600); none accepts a published seed password.
3. **Deployed** commit `ec4cc57` to Vercel production (https://mitwpu-sports-platform.vercel.app).
4. **Live checks:**

| Check | Result |
|---|---|
| Content scan, 31 public pages | 0 problems |
| Public pages and APIs | 25 / 25 OK, notice on every page |
| JavaScript files with a seed password | 0 of 19 |
| Old tournament address | 308 redirect to the renamed tournament |
| Phone (390 px): home, schedule, tour | No sideways scrolling, no JS errors |
| Supabase REST with the anon key | 401 on every table tried |
| Cron without secret; admin and scoring APIs anonymous | 401 |
| Staff pages anonymous | Redirect to the login |
| Athlete sign-in | "Not connected yet", no code shown |

   **Not completed:** a full anonymous browser crawl against the live site. This machine's network kept dropping
   connections to Vercel during the run (Node's `fetch` couldn't connect; Chrome navigations timed out), while
   `curl` worked. The same code passed the full crawl in production settings locally (253 pages, 0 findings). The
   crawler was made resilient to slow reloads.

**Before each demonstration:** re-run the demonstration seed (and `scripts/setup-demonstration.ts`, which issues new
passwords) the day before or on the morning, so that "today's" matches and "in progress" stay true.
`tests/audit/demo-consistency.mjs` says when it's needed.
