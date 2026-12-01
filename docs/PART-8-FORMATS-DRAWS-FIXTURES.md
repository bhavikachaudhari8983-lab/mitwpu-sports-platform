# Part 8: Tournament formats, draws and fixtures (implementation report)

Status: implemented and tested on the local and e2e databases. **Nothing is committed and nothing has touched the live Supabase database.** Migration 8 and `npm run tms:upgrade` wait for your backup, the same as migrations 4–7.

## 1. Audit: what already existed and what was reused

Parts 1–7 already contained a working fixture system. Part 8 builds on it and does not duplicate it.

| Existing piece | Reused for |
|---|---|
| `src/lib/fixtures.ts`: pure generators for round robin (circle method), knockout (bracket order, byes for top seeds), groups, groups→knockout, double elimination and Swiss | All fixture generation. New pure helpers were added beside them. |
| `Match` model: entrants, round, slot, group, bracket, `nextMatchId`/`loserNextMatchId`, bye, status, court, scheduled time | The fixture record. New columns were added; no second table was created. |
| `competition.ts`: generation, `advance`, standings, tie-breakers | Generation now runs through draws. Progression and standings are unchanged. |
| `match-management.ts`: venues, courts, clash checks, schedule history (`ScheduleChange`), postpone/cancel/reinstate, officials | Scheduling. It gained venue rules, rest time, and notices only for published fixtures. |
| `Team.seed` / `Registration.seed` | The only source of seeds. |
| Part 7 squad status; Part 6 `isEligible` | Readiness checks. |
| Tournament postponement (Part 3) | Already kept fixtures. A test now proves it. |

**Gaps that were filled:**
- versioned draws with a recorded random seed, plus approve / lock / publish;
- publication gating;
- readiness with reasons and overrides;
- extra format options: N encounters, third-place match, best third places, unequal groups, group names, custom round names, institution separation;
- unresolved-tie handling;
- "Winner of Match N" placeholders;
- venue type, capacity, sports, hours and unavailability;
- rest-time checks;
- automatic scheduling with an explanation;
- heats and lanes;
- the 13 fixture statuses;
- views, exports and permissions.

## 2. Formats

The catalogue is `FORMAT_CATALOGUE` in `src/lib/draws.ts`, and it is shown on each event page.

- **Single elimination:** any number of entrants, with byes going to the top seeds. Options: a third-place match (needs 4 or more entrants) and custom round names.
- **Double elimination:** 4, 8, 16 or 32 entrants. Any other count is refused with an explanation.
- **Round robin / league:** 1, 2 (home and away) or up to 4 encounters. Points for win and draw come from the event, tie-breakers are ordered, and odd numbers get byes rather than fake matches.
- **Groups then knockout:**
  - named groups, which may be unequal only if the event allows it;
  - top N per group, plus the best (N+1)th-placed entrants across groups;
  - optional institution separation;
  - entrants can be moved between groups by hand before the draw is locked.
- **Swiss:** rounds are paired from standings with no repeat pairings where possible, and byes rotate.
- **Ranked results (heats and lanes):** individuals are spread across heats in serpentine order, and seeds get the centre lanes. Results belong to Part 9.
- **Custom:** listed as **unavailable**, with the reason. It is never shown as if it worked.

`validateFormat()` checks the settings against the number of ready entrants before any draw. It catches:
- wrong counts for double elimination;
- groups that are too small;
- too many Swiss rounds;
- options that don't apply to the event's format;
- group names that don't match the group count.

## 3. Per-event configuration

- The main format, points, tie-breakers, seeding default, group count, qualifiers, Swiss rounds and rest time stay on the existing match management form.
- New options are stored in `Event.formatOptions` (JSON, validated by a strict zod schema). The event page edits them through a pre-filled form.
- Options can't change once matches have been played.

## 4. Readiness checklist

`drawReadiness(eventId)` returns ready entrants and excluded entrants, each with a coded reason.

- **Teams:** registration approved; squad approved or locked; not withdrawn, disqualified, rejected or eliminated; not flagged for squad re-review; at least `rosterMin` eligible players (Part 6).
- **Individuals:** entry approved; eligible after verification; a weight category where the sport needs one; not withdrawn or waitlisted.
- **Overrides:**
  - require the `fixtures.override` permission and a reason of at least 10 characters;
  - are audited;
  - can be revoked;
  - never cover *hard* problems (withdrawn, disqualified, rejected, eliminated).

## 5. Draw management

There is one `Draw` row per version. Each version records:
- method: RANDOM, SEEDED, MANUAL, INSTITUTION_AWARE, or LEGACY for upgraded data;
- the **random seed**;
- the format settings at the time;
- the entrants in draw order, with seed and group;
- excluded entrants and why;
- draw notes, e.g. "these two share an institution because no swap could separate them";
- created, approved, locked and published by whom and when.

Lifecycle: **Draft → Approved → Locked → Published**.

- **Reproducible:** entering an earlier seed reproduces exactly the same order. A unit test checks this.
- **Drafts:** an entrant can be moved to another group or another draw position. The fixtures are rebuilt, the change is audited, and any approval is cleared.
- **Locked:** a locked draw can't be edited or redrawn. A tournament administrator can unlock it with a reason.
- **Redraw after publication:** needs a tournament administrator and a reason. The old version is kept as SUPERSEDED with a full snapshot of its fixtures (times, courts, officials), and the affected people are told.
- **After play starts:** once any match has been played or scored, a redraw is refused.

## 6. Seeding

- Seeds come only from organisers (`Team.seed`, `Registration.seed`). Changes are audited with the old and new value and who made them.
- A SEEDED or institution-aware draw with no seeds is **refused** ("Seeds are never made up").
- Unseeded entrants are drawn at random, using the recorded seed.
- Bracket order keeps seeds 1 and 2 in opposite halves, and byes go to the top seeds.

## 7. Group allocation

- Snake allocation, so the top seeds are spread across groups.
- Group names can be custom.
- Unequal groups are refused unless allowed.
- Institution separation places an entrant in the nearest group with nobody from the same institution. If that's impossible, a draw note says so.
- Manual moves are possible before the draw is locked.

## 8. Fixture generation and progression

- **Round robin:** byes are skipped; no fake matches.
- **Knockout:**
  - fields that aren't a power of two get recorded byes (a walkover with "Bye" as the reason, and `bye = true`, never a played result);
  - third-place match fed by the semi-final losers;
  - custom round names.
- **Progression and placeholders:** links are `nextMatchId` and `loserNextMatchId`. Lists and brackets show "Winner of Match 4" and "Loser of Match 7".
- **Groups → knockout:** top N plus the best thirds. Ordered tie-breakers decide places. A tie that no tie-breaker can separate at a qualification place **stops** generation. The organiser decides the order on the page, with a reason, which goes into the audit record.
- **Later stages** (knockout after groups, next Swiss round) join the current draw *unpublished* and are published separately.

## 9. Fixture records

`Match` now also stores:
- `drawId`, `stage`;
- `publishedAt`, `publishedById`;
- `notes` (staff only);
- `createdById`.

Approval is recorded on the draw. History comes from `ScheduleChange`, which gained a new `ENTRANT_CHANGED` kind, and from the audit log. Every field the brief lists is now stored.

## 10. Scheduling and conflicts

`findClashes` (used by every manual schedule) now refuses:
- the same court at the same time;
- a team or athlete in two places;
- an official in two places;
- **rest-time** violations (`Event.breakMinutes`);
- **venue rules:**
  - closed court;
  - a sport the venue isn't set up for;
  - outside opening hours (IST);
  - an unavailability window.

**Automatic scheduling** (`autoSchedule`):
- places unscheduled fixtures round by round, at the earliest legal slot;
- puts later rounds after their feeder matches plus rest;
- never moves fixtures that already have a time;
- returns, and shows on the page, a report: what was placed, what couldn't be and the most common reason, plus a summary of the rules used.

Every placement writes a schedule-history row. Manual changes afterwards use the existing match management screen.

## 11. Venues

`Venue` now has type, capacity, sports (JSON list, empty = any), opening and closing times, and `VenueUnavailability` periods for the whole venue or one court. Adding a period lists the fixtures already in that window; they are not moved silently. All of this is edited on `/admin/venues` and audited.

## 12. Fixture statuses

`fixtureStatus()` derives all 13 statuses from stored facts, so they can't drift from what live scoring records:

| Status | Comes from |
|---|---|
| Draft, Scheduled | draft draw, unpublished; with no time / with a time |
| Pending Confirmation | draw approved or locked, fixture not yet published |
| Published | published, but time or court missing |
| Ready | published, both sides known, time and court set |
| Rescheduled | moved after publication |
| In Progress, Completed, Walkover, Postponed, Cancelled | stored match status |
| Bye | bye fixture |
| Awaiting Participants | a side not known yet |

Stored status changes stay controlled (`STORED_MOVES`, enforced in `setMatchStatus`). Completion and live play remain with Part 9.

## 13. Manual changes

- **Change entrant:** only on an unplayed, unscored fixture; with a reason; validated against approved entrants of the event; recorded as an `ENTRANT_CHANGED` history row; old and new sides are told.
- **Notes:** staff only.
- All changes need `fixtures.manage`, or `schedule.manage` for times.

## 14. Postponement and rescheduling

- Per fixture: the existing postpone / reinstate / reschedule, with history.
- Tournament postponement: a test confirms every fixture's time, entrants and publication are unchanged afterwards.

## 15. Views

- **`/admin/tournaments/[id]/fixtures`:**
  - per-event overview: format, draw version and status, fixture counts by status, unscheduled, unpublished;
  - schedule-conflict alert;
  - status chips;
  - filters: search, event, status, date, venue, team/athlete, published;
  - views: list, calendar (by day), by venue/court, by team or athlete;
  - printable list.
- **`/admin/tournaments/[id]/fixtures/[eventId]`:**
  - format catalogue and options;
  - readiness with seeds and overrides;
  - draw (versions, moves, approve, lock, unlock, publish, history);
  - bracket (knockout, third place, winners'/losers' brackets), group and league tables, heats with lanes;
  - next stage, with tie decisions;
  - automatic scheduling and its last report;
  - fixture list with actions.
- A "Fixtures & draws" button was added to the tournament dashboard. The match management page links to the draw page.

## 16. Publication

Only published fixtures appear in:
- the public tournament page and its schedule-change list;
- the home page live, upcoming and results lists;
- the public events list and event page (brackets included);
- the athlete's own matches;
- the team manager's fixtures page.

Organisers see everything. Migration 8 marks existing fixtures as published, because they were already public.

## 17. Individual competitions

- Athlete-vs-athlete fixtures use `homeStudentId`/`awayStudentId`.
- Ranked-results events get **heats with lanes** (`Heat`, `HeatLane`), with a time and track/pool set through court-clash checks.
- No athlete is ever put into a team.

## 18. Notifications

`affectedOf()` collects the athletes in the fixtures (individual entrants and team members) and their team managers. Each person gets **one** notice:
- when a draw is published;
- when a published draw is replaced;
- when a published fixture is rescheduled, moved, postponed, cancelled, reinstated or changes entrant.

Unpublished (draft) fixtures notify **nobody**. Tests check that bystanders get nothing.

## 19. Exports

- **CSV:** filtered list, formula-safe, opens in Excel, staff columns included, audited as a data export.
- **Printable / PDF:** a print view (save as PDF from the print dialog), plus the existing tournament PDF fixtures report, which gained a "Published" column.
- **Native .xlsx:** not generated. The CSV is offered for Excel instead.

## 20. Database

**Migration `prisma/migrations/08_formats_draws_fixtures`:**
- additive only: no DROP, RENAME or ALTER COLUMN;
- 5 new tables;
- nullable columns on Event, Match and Venue;
- foreign keys: draw → event cascades; match/heat → draw is SET NULL;
- unique constraints: `(eventId, version)` on Draw, which also guards against two organisers drawing at the same moment; lane and heat numbers are unique;
- one data step: existing fixtures marked published.

**Upgrade:** `upgradeFixtures()` (part of `npm run tms:upgrade`) records a LEGACY published draw per event that already has fixtures. Safe to run twice; no seed is invented.

**Production plan:** `docs/PRODUCTION-MIGRATION-PLAN.md` is updated through migration 8.

## 21. Permissions

| Role | Fixtures |
|---|---|
| Platform admin, tournament administrator | Everything, including `fixtures.approve` (approve / lock / unlock / redraw a published draw) and `fixtures.override` |
| Organiser | `fixtures.manage`, `fixtures.view`, `fixtures.publish`, `schedule.manage`. Cannot approve, lock or override. |
| Venue coordinator | `fixtures.view`, `schedule.manage` |
| Referee / scorer | Only the fixtures they are assigned to (scoring screens; the `OFFICIAL` audience) |
| Team manager / institution representative | Published fixtures of their teams (`/portal/fixtures`) |
| Athlete | Their own published fixtures |
| Public | Published fixtures only |

- Staff with no role in the tournament get **404**.
- Staff with a role but missing the permission get **403**, and the refusal is audited (`ACCESS_DENIED`).
- The middleware allowlist was extended for the new pages. Without that change, organisers holding only a tournament role were blocked; the e2e test caught it.

## 22. Tests

**Unit tests:** `tests/unit/fixtures-draws.test.ts`, 15 tests. They cover:
- round robin byes and double round robin;
- knockout byes, seeds kept apart, third-place match;
- refusing double elimination for unsupported counts;
- unequal groups, group and bracket institution separation;
- heats and lanes;
- seed reproducibility;
- readiness reasons and overrides (individual and team);
- the full draw lifecycle;
- format validation;
- group moves, best third places, unresolved ties and their resolution;
- venue sport, hours and maintenance;
- rest time;
- automatic scheduling (feeder order, explained failures, no double booking);
- notifications only to affected people;
- entrant change with history;
- postponement without reset;
- permissions;
- audiences (athlete, official);
- CSV formula safety;
- all 13 statuses;
- the upgrade.

**E2E:** `tests/e2e/fixtures.mjs`, 6 steps over real HTTP:
- 404 for unrelated staff;
- readiness page;
- seeds refused when none are set;
- draft hidden from the public event page;
- organiser refused approval (403, audited);
- admin approves and locks;
- a locked draw can't be redrawn;
- organiser publishes and people are notified;
- the public sees the fixtures;
- automatic scheduling report;
- CSV;
- all four views;
- print view;
- team manager portal;
- screenshots.

**Results:**
- Unit: **145/145 pass** (130 earlier + 15 new).
- Main e2e: **131/131 pass**, including the fixtures suite.
- Registrations/verification e2e, run separately after a restart: **14/14 pass**.
- `tsc`: clean.
- ESLint: no errors.
- Production build: succeeds.

**Screenshots:** `docs/tour/44-fixtures-overview.png`, `45-event-draw.png`, `46-fixtures-calendar.png`.

## 23. Fixes, known limits and what was not done

**Fixed along the way:**
- **Group-stage draws:** group-stage matches in a groups-then-knockout event could not end in a draw, because the server treated them as knockout matches. Group matches now allow draws; knockout matches still need a winner.
- **Middleware:** the routes for the new pages were missing (see point 21).
- **Demo seed:** it now makes, approves and publishes real draws (teams' squads marked approved, entries approved), instead of generating fixtures directly.

**Changed behaviour you should know about:**
- New fixtures start **without a time**. Before, they got automatic times by round from the event date. Times now come from manual or automatic scheduling, with clash checks.
- New fixtures are **private until published**.

**Limits:**
- The match management screen still hides "cancel" for group matches in a groups-then-knockout event. The server allows it; only the button is missing.
- Best-third ranking across groups of unequal size compares raw points; the draw notes don't adjust for it.
- With best thirds, the knockout avoids same-group meetings only through seeding order, with no explicit check.
- Venues are global, so details and unavailability are edited by platform admins only.
- Heats use a fixed 30-minute slot for clash checks.

**Not done, by design:**
- No results, times or podiums for heats, and no completing matches: that is Part 9.
- No fake fixtures, seeds or rankings.
- No commits, no changes to the live database, and Part 9 has not been started.
