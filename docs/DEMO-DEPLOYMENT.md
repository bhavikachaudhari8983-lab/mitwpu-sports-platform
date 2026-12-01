# Teacher demonstration deployment (1 Dec 2026)

**URL:** https://mitwpu-sports-platform.vercel.app (Vercel production, commit `0aeac32` on branch
`release/demo-2026-12-01`)

## What runs where
| | Before | Now |
|---|---|---|
| Code | 25-Nov version (pre-Part 1) | Parts 1–10 + UX phase + database audit fixes |
| Database | `mitwpu-sports-db` (34 tables: demo seed plus one possibly-real athlete record) | **`mitwpu-sports-demo-db`**: new Supabase project (Mumbai), 105 tables built from the versioned migrations `00`–`11`, **synthetic data only** |
| Old database | Connected to the site | **Disconnected, untouched, locked** (RLS on, no API access). Kept, not deleted. Backups in `~/mitwpu-db-backups/` |
| `DEMO_MODE` | `true` (sign-in codes shown on screen, simulated identity services) | **`false`**: no codes on screen; simulated services refuse |
| `PUBLIC_DEMONSTRATION` | — | `true`: every page shows "Demonstration site with synthetic data. Please don't enter real personal information." |
| Staff passwords | Seed passwords, published in the public repository and the login page's JavaScript | **New random passwords**, private (see "Demo accounts"). Removed from the browser bundle; the README marks the seed ones local-only |
| `CRON_SECRET` | missing (the hourly lifecycle job refused to run) | set (random) |
| `NEXTAUTH_SECRET`, `QR_SIGNING_SECRET` | old values | rotated |

## Demo accounts
- The credentials are in **`~/mitwpu-demo-private/demo-accounts.txt`** on the project owner's Mac (mode 600). They are
  **not** in the repository, in any document, or in the deployment.
- Give each teacher only the role they need, directly and privately.
- To issue new passwords at any time (this also signs everyone out):
  `CONFIRM_DEMONSTRATION_DB=yes DATABASE_URL=<demo database> npx tsx scripts/setup-demonstration.ts <private file>`.

| Account | Shows |
|---|---|
| Super admin | Everything: dashboard, all tournaments, users and roles, institutions, rulebooks, audit log, settings |
| Admin | Administrator (the second admin, for maker–checker approvals such as date-of-birth corrections) |
| Official (also Organiser of "MIT-WPU Inter-University Games 2026") | My work, the tournament workspace with its workflow guide, registrations, verification, teams, fixtures and draws, match day, live scoring |
| Team manager | Own teams, squads, fixtures |
| Institution representative ("Sahyadri Institute of Technology (demo)") | Institution portal, teams, fixtures, athlete confirmations |
| Medical, Coach | Fitness certificates; own players |
| Public (no account) | Tournament discovery, overview, schedule, brackets, standings, results, teams, announcements, venues, live centre, match pages, certificate verification |

## Verified on the live deployment
- **The site uses the demo database:** a demo-database certificate code verifies; an old-database code is "not found".
- **Public pages and APIs:** 25 of 25 return 200 with no error text. The demonstration notice is on every page.
- **No sign-in code shown anywhere:** athlete sign-in answers "SMS / email delivery is not connected yet" and returns
  no code.
- **No credentials in pages or JavaScript:** 19 JavaScript files checked, 0 contain a seed password.
- **Access control:**
  - Admin, scoring and lifecycle APIs refuse anonymous requests (401).
  - Staff pages redirect to the login.
  - The cron route refuses a missing or wrong secret (401).
- **Supabase Data API:** the anon key is refused on every demo table checked (401). The old database is still
  locked too.
- **Demo accounts** (checked in the database, not by signing in to the site):
  - each matches only its new private password;
  - no account accepts a published seed password;
  - the Organiser and representative roles are in place.
- **Athlete paths:** no "Register as an athlete" button anywhere. `/register` and `/status` explain that athlete
  sign-in isn't connected yet, and the home page offers "Browse tournaments".
- **Local tests on the deployed commit:** unit 175 / 175, browser 147 / 147.

## Not verified by the assistant
Signing in on the deployed site, which needs typing a password into production. **Please check this before showing
it:**
1. Sign in as the Official.
2. Open My work and the tournament.
3. Sign out, then sign in as the Super admin.

## Limitations to mention when demonstrating
- **Athlete self-service** (SMS sign-in, the self-registration wizard) is **not connected**: there is no SMS or
  email provider. Athletes, their registrations and verification are shown through the staff views. Connecting a
  provider enables it.
- **External identity checks** (university ERP, DigiLocker, passport) aren't connected, for the same reason.
- **Institution self sign-up** needs email delivery and politely refuses until it is configured.
- **Rate limits** are kept in memory per server instance.
- **Pull-request previews:** Preview deployments have no database configured. Only production is set up.

## Old database
- It still holds the 25-Nov data, including the possibly-real athlete record and the seed accounts with the
  published passwords.
- No site connects to it, and its API is locked.
- Before reusing it for anything, change or remove those accounts. Deleting it is a separate decision, to be taken
  after keeping the backups.
