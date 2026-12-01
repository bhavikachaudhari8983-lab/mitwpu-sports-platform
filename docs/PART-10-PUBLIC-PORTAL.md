# Part 10: Public Tournament Portal

Status: implemented and tested on the development (SQLite) database. Migration 10 has **not** been applied to the
live Supabase database: that waits for your confirmed backup, together with migrations 4–9. Nothing is committed.

Part 11 (Results & Rankings as a separate module) has not been started.

---

## 1. Initial audit findings

What already existed (reused, not duplicated):

- A basic public tournament list (`/tournaments`) and detail page.
- Public event pages (`/events`, `/events/[eventId]`).
- A venue scoreboard (`/tournaments/[slug]/scoreboard`).
- A public live feed (`/api/public/live`).
- Lifecycle stages (Part 3).
- The `visibility` field (PUBLIC / INVITATION_ONLY / INTERNAL / PRIVATE).
- Published configuration versions (Part 4).
- Published draws and fixtures with change history (Part 8).
- Match operations, result approval and `publicLiveScores` (Part 9).
- Announcements (global / student / staff).

Gaps:

- Discovery had no search, filters, sorting or paging.
- No schedule, bracket, standings, results, teams or venue views per tournament.
- No real-time updates.
- No SEO (canonical, Open Graph, structured data, sitemap, robots).
- No slug history.
- Announcements had no tournament link, no draft/schedule workflow, no edit history and no attachment.
- No organiser controls for what the public sees.

**Privacy leaks found and fixed:**

- The home page and `/events` listed matches and medal tallies from **private and internal tournaments**.
- `/events/[eventId]` showed events of draft and private tournaments.
- The team-logo route served logos of non-public tournaments to anonymous visitors.
- Draft announcements could reach students and staff.

## 2. Pages

| Page | What it shows |
|---|---|
| `/tournaments` | Discovery: search; filters for sport, event/category, status, who can take part, governing body (e.g. AIU), institution, venue and date range; sort (upcoming first, recently updated, recent results, name); paging; empty and loading states. |
| `/tournaments/[slug]` | Overview: lifecycle status and notice; a registration box with Part 5 actions; live, coming up and latest results; rules and policies from the published configuration; key dates; events grouped by sport; venues; announcements; sponsors; contact; WhatsApp share. |
| `…/schedule` | By day (day navigation, "Today"), by venue and court, or the full list; filters for event, venue, round, group and "changed only"; matches without a time; changed fixtures flagged. |
| `…/fixtures` | Per event: knockout bracket (byes, double elimination), groups, round lists, and the bracket as an accessible list. |
| `…/live` | Live centre: live and next matches with connection state. |
| `…/results` | Podiums, medal table, match results, event filter. |
| `…/standings` | Group and league tables using the event's configured tie-breakers, with qualifiers marked and complete/provisional shown. |
| `…/teams`, `…/teams/[teamId]` | Approved teams by event or institution, plus individual entrants; a team page with record, squad (only if made public) and matches. |
| `…/announcements` | Published announcements, urgent first, with attachments. |
| `…/venues` | Venue name, address, map link, courts in use. Access notes are never shown. |
| `/matches/[id]` | Public match page: scoreboard, period/set table, ticking clock, cricket innings, scoring timeline. |
| `/admin/tournaments/[id]/public` | Organiser page: preview and public links, visibility, portal settings, announcements workflow. |

## 3. Routes and clean URLs

- Every public URL is `/tournaments/<slug>/<section>`.
- When a tournament is renamed (settings or wizard), the old slug is kept in `TournamentSlug` and **permanently redirects** (308 for pages, 301 for the API). New slugs never reuse an old one.
- Malformed slugs are rejected before any query runs.
- Preview: `?preview=1` works only for staff who hold `tournaments.view` on that tournament. Preview pages always carry `noindex` and a preview banner, and robots.txt disallows them.

## 4. Endpoints

**Public:** read-only, rate limited (300 weighted requests per minute per IP), short `Cache-Control`, private data never included.

- `GET /api/public/tournaments`: discovery list with the same filters as the page; paged.
- `GET /api/public/tournaments/[slug]`: detail.
- `GET /api/public/tournaments/[slug]/{fixtures|results|standings|teams|announcements|venues}`.
- `GET /api/public/tournaments/[slug]/live` and `…/live/stream` (SSE).
- `GET /api/public/matches/[id]` and `…/stream` (SSE).
- `GET /api/public/tournaments/[slug]/og`: share image. Non-indexable tournaments get a generic card.
- `GET /api/public/tournaments/[slug]/documents/[id]`: rulebook downloads, only when documents are made public and the rulebook is VERIFIED or APPROVED.
- `GET /api/public/announcements/[id]/attachment`: only while the announcement is published and its tournament is visible.

**Organiser:** `POST /api/admin/tournaments/[id]/public` with these ops:

- `portal`: settings (`tournaments.manage_visibility`).
- `announce`, `announce-edit`, `announce-status`: announcements (`announcements.publish`).
- multipart attachment upload.

Unrelated staff get 404. Staff with access but without the permission get 403, and the refusal is audited.

Visibility changes reuse the Part 3 lifecycle `visibility` operation (audited, with a reason).

## 5. Database and migrations

`prisma/migrations/10_public_portal/migration.sql` only **adds**: no drops, renames or type changes.

- `Announcement`: tournamentId, status (DRAFT / SCHEDULED / PUBLISHED / UNPUBLISHED, default PUBLISHED so existing announcements keep showing), category, priority, publishAt, publishedAt, updatedAt, updatedBy, attachment fields; index (tournamentId, status).
- New `AnnouncementRevision`: every create, edit and status change, with actor.
- New `TournamentSlug`: old slugs, unique.
- `TournamentSettings.publicPortal`: JSON settings, default `{}` (safe defaults apply).

`docs/PRODUCTION-MIGRATION-PLAN.md` is updated.

## 6. Visibility rules (enforced on the server, in one place)

`resolveTournament`, `publicWhere` and `PUBLIC_EVENT_WHERE` in `src/lib/public-portal.ts` are used by every page, API, stream, the sitemap, the share image, attachments and logos.

- **Lifecycle:** DRAFT, UNDER_REVIEW and APPROVED tournaments don't exist publicly. Everything from "Published" onwards is public, including cancelled and archived tournaments, which are clearly labelled.
- **Visibility:**
  - PUBLIC and INVITATION_ONLY: everyone.
  - INTERNAL: signed-in MIT-WPU students and staff only, never indexed.
  - PRIVATE: nobody (preview only).
- **Fixtures:** only published matches. Draft draws are invisible.
- **Results:** approved only by default. "Provisional" is an organiser option and is labelled. Disputed and under-review results are never shown.
- **Live scores:** shown only if the Part 9 `publicLiveScores` setting allows it.
- **People:**
  - Never exposed: DOB, email, phone, IDs (sports/AIU/student), documents, medical data, verification or internal notes, referee notes, device IDs, incidents or cards.
  - Names of players: only if rosters are made public.
  - Captains: only if enabled.
  - Officials: only if enabled.
  - Withdrawn and rejected teams: never listed.
- **Portal settings and defaults:** teams on; rosters off; captains off; participants on; results approved-only; match events on; officials off; contact on; documents off; noindex off.

## 7. Integration with Parts 1–9

- **Part 1:** `can()` permissions, audit records, 404/403 pattern.
- **Part 2:** institution names from the registry, verified or not, labelled as given.
- **Part 3:** lifecycle labels, visibility changes, lifecycle notices.
- **Part 4:** published configuration (rules, criteria, policies, deadlines) and governing-body links. Rulebooks are shown only when approved and when documents are made public.
- **Part 5:** registration window, modes and limits decide the registration actions shown.
- **Part 7:** approved teams and squads.
- **Part 8:** published draws, brackets, groups, schedule-change history ("changed after publication" flag), placeholders and byes.
- **Part 9:**
  - match operation states and status reasons;
  - score events (public kinds only);
  - clock;
  - result approval and versions;
  - disputes hide scores;
  - `publicLiveScores`.

## 8. Live mechanism

- **Server-Sent Events** (`sseStream`): a snapshot is sent only when something changes (timestamps are ignored in the comparison), with a heartbeat, `retry: 5000`, an `end` event when the tournament or match stops being visible, and a `reconnect` event after 4 minutes (serverless duration).
- **Client** (`useLive`): EventSource. After 3 failures it falls back to **polling every 10 s**. It reacts to going offline and online, and has a manual Refresh.
- **Live status bar:** connection state (live / polling / reconnecting / offline / not live), "last updated", and a **stale warning** after 30 s without fresh data.
- **Match clock:** ticks locally from the server's snapshot time. The first render matches the server, so there is no hydration mismatch.
- **Schedule page:** refreshes every 30 s while a match is live.

## 9. Search

- Case-insensitive name, short name and code search on SQLite and PostgreSQL, capped at 80 characters.
- Filters combine with AND.
- Filter options come only from public tournaments, so private ones can't leak through the option lists.
- "Upcoming first": unfinished upcoming, then unfinished past, then finished (newest first).
- The governing-body filter lists whichever bodies public tournaments are linked to in the Part 4 registry. **AIU is not hard-coded**: the Part 4 regression test caught an early hard-coded AIU filter, and it was replaced.

## 10. Announcements

- **Statuses:** draft, scheduled (goes live at `publishAt`), published, unpublished.
- **Fields:** categories (general, schedule, venue, results, registration, safety), priorities (normal, important, urgent; urgent shown first), one attachment (image or PDF; size and type checked; stored with the Part 5 evidence storage).
- Every change writes a revision and an audit record. The history is visible to organisers.
- Drafts never reach anyone, including the student and staff announcement lists.

## 11. SEO

- Per-page titles, descriptions and canonical URLs.
- Open Graph and Twitter cards with a generated share image.
- `SportsEvent` JSON-LD on the overview.
- `sitemap.xml`: public, indexable tournaments and their sections only.
- `robots.txt`: disallows staff, portal, API and preview URLs; allows the share image.
- `noindex` on internal tournaments, previews and tournaments the organiser marks noindex.

## 12. Security checks

- **Visibility:** every endpoint resolves visibility on the server. There is no client-side hiding of private data. Public match JSON is checked in e2e for private fields.
- **Organiser actions:** permission-checked and audited; unrelated staff get 404.
- **Rate limits and caching:** rate limiting on public APIs and streams. Public responses are `public, max-age` short; personalised (internal-tournament) responses are `private`.
- **Slugs:** validated.
- **Attachments and logos:** served only when the owning tournament is visible.
- **Robots:** previews are `noindex` and disallowed.

## 13. Tests and results (final run, fresh seed)

| Suite | Result |
|---|---|
| Unit (`npm run test:unit`) | **173 / 173** (10 new Part 10 tests) |
| Main e2e (`npm run test:e2e`) | **147 / 147** (new `portal` suite: 7 steps) |
| Registrations e2e | **14 / 14** |
| Venue-laptop round trip (`npm run test:venue`) | OK |
| TypeScript | clean |

The portal e2e covers:

- discovery and the API;
- draft 404s everywhere;
- preview only for staff with access;
- sitemap, robots, share image and SEO tags;
- making a tournament private hides page, matches, APIs, live feed, sitemap entry and home-page matches at once;
- the announcements workflow and attachment visibility;
- SSE stream;
- no private fields;
- the roster toggle;
- one `h1`, image alt text, no sideways scrolling on a phone across all 10 portal pages;
- no JavaScript or hydration errors.

Screenshots are in `docs/tour/50–55`.

## 14. Bugs fixed during Part 10

- The privacy leaks listed in §1 (home, `/events`, event pages, team logos, draft announcements).
- The share image route got a hashed URL under the file convention. Moved to a stable `/api/public/…/og` route.
- A scoresheet-entered result showed "0–0" on the public match page. Event-based summaries now appear only when score events exist.
- The SSE stream pushed every tick. Timestamps are now excluded from change detection.
- The running clock rendered with `Date.now()` on the server, causing a hydration mismatch. Fixed.
- A hard-coded AIU filter broke the Part 4 rule. Replaced with a registry-driven governing-body filter.
- The Part 8 e2e test expected a draft tournament's event page to be public. The test now asserts it is hidden, then opens the tournament.

## 15. Known limitations

- **Real-time** uses SSE with polling fallback, not WebSockets. On serverless hosting the stream reconnects every 4 minutes, which is invisible to viewers.
- **Rate limits** are in memory, per server instance. A shared store (e.g. Redis) is needed for a strict global limit.
- **Caching** uses short `max-age`, not tag-based invalidation, so changes can take up to about 30 s to appear on cached API responses. Pages are rendered fresh.
- **Scheduled announcements** go live when first read after `publishAt`. No notification is sent at that moment.
- **Sponsors** are text only (no logos). Venues have address only: there are no campus or building fields.
- **Individual athletes** have no public profile page beyond entrant lists. This belongs to Part 11 / rankings.
- **Old intermittent failure:** a hydration warning on the staff `/admin` page has appeared occasionally in earlier parts and in the first run today. It was not reproducible and the final run was clean. It is unrelated to the portal pages, which now have their own hydration check.

## 16. Manual testing guide

1. Open `/tournaments` and try search, each filter, sorting and paging, on a phone and on a desktop.
2. Open a tournament and visit every tab. Check that registration buttons match the tournament's window and modes.
3. As an organiser, open **Admin → tournament → Public page & announcements**:
   - preview a draft;
   - change visibility to Private and confirm the public page returns 404;
   - change it back.
4. Toggle "Show squads" and confirm player names appear and disappear on a team page.
5. Create a draft announcement with an attachment, then publish, unpublish and schedule it. Check the public page and the history.
6. Start a match in the scorer (Part 9) and watch `/matches/[id]` and the live centre update. Turn the network off to see the offline warning and the polling fallback.
7. Rename a tournament and confirm the old URL redirects.
8. Check `/sitemap.xml` and `/robots.txt`, and paste a tournament link into WhatsApp to see the share card.

## 17. Decisions that need university approval

1. **Default roster visibility.** Currently off: only team names are public. Should squad names be public by default for inter-university events?
2. **Provisional results.** Currently approved-only. Should organisers be allowed to show provisional results publicly?
3. **Search indexing.** Should public tournaments be indexed by search engines by default (currently yes)?
4. **Contact details.** The sports office contact is public by default.
5. **Rulebook publication.** Are approved rulebooks allowed to be published (copyright of governing bodies' documents)? Currently off.
6. **Officials' names.** Currently hidden by default.
7. **Internal tournaments.** Is it acceptable that signed-in MIT-WPU students see internal tournaments?
8. **Governing-body wording.** The portal only says a tournament is "linked" to a governing body, as recorded by organisers. It never claims AIU approval or affiliation. Please confirm the wording.
