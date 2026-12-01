# Part 9: Match operations & live scoring (implementation report)

**Status.** Part 9 is implemented and tested on the local and e2e databases.
- Nothing is committed.
- The live Supabase database has not been touched. Migrations 4–9 and `npm run tms:upgrade` wait for your backup.
- Part 10 has not been started.

## 1. What was implemented

**Match lifecycle**
- One controlled match-operation state machine (16 statuses). Every change writes a history row.
- Officials can be assigned per sport duty. They confirm or decline; replacements keep the history.
- Match-day check-in includes eligibility flags and an exception workflow.
- Team sheets are versioned and checked against the approved squad.
- Readiness checks run before a match can be marked Ready.

**During the match**
- Live scoring stays event-sourced, and now also covers:
  - operation events: start, pause, resume, suspend, end;
  - player attribution;
  - substitutions, validated by sport;
  - incidents;
  - corrections with reasons.
- Pause, suspension and rescheduling never lose events.

**After the match**
- Results are versioned, approved independently, can be sent back for correction, and can be finalised.
- Formal corrections apply after approval.
- Walkover, forfeit, disqualification and abandonment are supported.
- Approved results drive progression.

**Supporting pieces**
- Protests follow a full workflow, with evidence upload.
- Offline sync is fully event-based. Conflicts are persisted, and organisers review them with a recorded decision.
- An optional multi-device scoring mode is available.
- Notifications are de-duplicated, and there is a "match approaching" job.
- A public live-score API is ready for Part 10.
- Organisers configure the match-day rules on a settings screen.

**New pages**
- match page;
- match-day dashboard;
- team manager match page;
- match-day rules form.

## 2. Existing functionality reused

| Existing | How it is used now |
|---|---|
| `Match` (Part 8) | Still the only match record. New columns only: `opStatus`, `opStatusReason`, `reminderSentAt`. The old `status` is kept in step automatically. |
| `ScoreEvent` + `sport-rules.ts` engines + reversal-based undo | Source of every score. New columns: player, match clock, reason, source. |
| IndexedDB outbox, device ids and sequence numbers, service worker | The offline client, extended with more sync states and a storage-persistence request. |
| Primary-device lock, `SyncBatch` | Kept. Refused events now become `SyncConflict` rows instead of a note in `SyncBatch`. |
| `MatchOfficial` | Gained status, response, notes and end reason. History rows are never deleted. |
| `Attendance` | Used for check-in. Old `checkIn()` calls are routed through the new check-in. |
| `Dispute` | Extended rather than duplicated. |
| Part 8 `advance`, `standings`, `findClashes`, `scheduleMatch`, `setMatchStatus` | Progression, standings, clash checks and rescheduling. |
| Part 7 squads, Part 6 `isEligible` | Team sheet and check-in checks. |

## 3. Sport scoring engines (pure, shared by server and device)

| Model | Sports | What it handles |
|---|---|---|
| SETS | badminton, table tennis, volleyball, tennis (games) | Points; set targets with win-by-two and caps; a different deciding-set target (volleyball 15); best-of-N |
| PERIODS | football, futsal, basketball (1/2/3), kabaddi, handball, hockey | Allowed score values; periods; extra time; shoot-out; draws only where allowed; fouls, cards, timeouts |
| CRICKET | cricket | Balls, runs, wides and no-balls, byes, wickets, overs, two innings, target, super over; batting and bowling figures (see below) |
| GAMES | chess, e-sports | Game results; half points; deciding game |
| BOUT | wrestling, judo, boxing, taekwondo, karate | Scored points, penalties, rounds, win by finish |

Cricket batting and bowling figures, built by the engine from balls that name the striker and the bowler:
- **Batting:** runs, balls, 4s, 6s, how out, strike rate.
- **Bowling:** overs, runs, wickets, wides, no-balls, economy.
- **Counting rules:** no-ball runs count to the batter; byes and leg byes don't; wides aren't a ball faced. Run outs (and other non-bowler dismissals) aren't the bowler's wicket.
- **Undo:** removes the ball from the figures.
- **Balls with no names:** still count for the team. The scorecard says how many runs aren't attributed.
- **Server checks:** the striker must be on the batting side's approved sheet, and the bowler on the fielding side's.
- **Where it shows:** the scorer has "On strike" and "Bowling" pickers, a wicket dialog (how out), and a scorecard. The match page shows the scorecard too.

New in Part 9:
- Substitution rules per sport: whether substitutions are allowed, whether rolling substitutions are allowed, and the maximum per team.
- A `supported` flag on each rule set.
- Operation events, which never change the score.

## 4. Sports genuinely supported for live scoring

**Supported:** badminton, table tennis, volleyball, tennis (games), football, futsal, basketball, kabaddi, handball, hockey, cricket (team totals plus batting and bowling figures), chess, e-sports, wrestling, judo, boxing, taekwondo, karate.

**Not live-scored:**
- Athletics and swimming use marks and placings.
- Any sport not in the catalogue (for example kho-kho) is labelled "Live scoring isn't available". Sync is refused, and readiness shows the reason. Results for these come from the paper scoresheet.

Before Part 9, unlisted sports silently got a generic one-point scorer. That fallback is now marked unsupported.

## 5. Match operations workflow

**Statuses and allowed moves (`OP_MOVES`):**

| From | Can move to |
|---|---|
| Scheduled | Check-in open, Postponed, Cancelled, Walkover |
| Check-in open, Awaiting team sheets, Awaiting officials | Each other (set automatically from readiness), Ready, Postponed, Cancelled, Walkover |
| Ready | In progress, back to an awaiting status if readiness is lost, Postponed, Cancelled, Walkover |
| In progress, Period break | Each other, Paused, Suspended, Completed |
| Paused | In progress, Suspended |
| Suspended | In progress, Postponed (rescheduled in Part 8), Completed |
| Completed | Result pending review |
| Result pending review | Result approved, Completed (sent back), Disputed |
| Result approved | Disputed, Result pending review (correction) |
| Disputed | Result approved, Result pending review, Completed |
| Postponed | Scheduled, Cancelled |
| Cancelled | Scheduled |
| Walkover | Result pending review |

**How changes happen**
- Every change goes through `moveOp`, with an optimistic guard so two devices can't apply the same change twice.
- Each change writes a `MatchStatusChange` row (who, source WEB / SYNC / SYSTEM, reason) and an audit record.
- Period break is set and cleared automatically from the events.

**Match day, step by step**
1. The fixture is published (Part 8).
2. Officials are assigned.
3. Check-in opens (at the configured minutes before the start, or any time by an organiser).
4. Teams, managers and players are checked in.
5. Team sheets are submitted and approved.
6. An official marks the match Ready. This is refused, with the missing items, until everything is in place. An organiser can start early with a recorded reason.
7. The match starts.
8. Scoring, periods, substitutions and incidents are recorded. Play can be paused, resumed or suspended.
9. The match ends, and the result is submitted and reviewed.
10. The result is approved, then finalised.

## 6. Team sheets and check-in

**Team sheets**
- Players must be in the team's approved or locked squad (Part 7).
- Each player is checked for Part 6 eligibility, or an approved exception.
- The number of starters must match the sport's "players on the field".
- Substitutes are capped at squad size minus starters, and are refused where the sport has none.
- Shirt numbers must be unique. Captain and vice-captain must be on the sheet and be different players.
- Every submission is a new version; earlier ones become SUPERSEDED.
- Officials approve, or reject with a reason.
- Changes are allowed until the start if the tournament permits.
- After the start, changes happen only through substitutions.

**Check-in**
- Subjects: team, team manager, athlete.
- Statuses: Checked in, Present, Late, Absent (needs a note), Not eligible, Exception requested / approved / rejected.
- An ineligible athlete is recorded as **Not eligible**, never silently admitted.
- Exceptions are decided by `fixtures.override`, and not by the person who asked.
- Team managers confirm their own team's arrival; officials confirm presence.
- Each check-in records who did it, when, and how (QR or manual).

## 7. Officials assignment

- **Duties:** referee, umpire, chief referee, assistant referee, scorer, timekeeper, line judge, match supervisor, technical official, match administrator, other.
- **Per sport:** each sport has defaults by scoring model. Organisers override them per sport in the match-day rules.
- **Who can be assigned:** active officials, admins, or the tournament's referees and scorers. They must be free at that time (clash check).
- **Assignment record:** staff, match, duty, status (assigned, confirmed, declined, replaced, removed), assigned by, date, response time, notes, end reason.
- **Responding:** only the assigned person can confirm or decline. Declining needs a reason and notifies organisers.
- **Replacing:** the old row is kept as REPLACED with its reason.
- **Permissions:**
  - only *active* assignments count;
  - scoring duties: scorer, referee, umpire, chief referee;
  - approval duties: referee, umpire, chief referee, match supervisor;
  - organisers and tournament admins can run any match in their tournament;
  - a scorer of one match can't touch another (tested).

## 8. Scoring event architecture

**What an event stores**
- client id (unique), match, side, player, kind, value;
- period, match clock, device time, recorded by;
- device id and sequence number;
- source: device, web, resolution, correction or import;
- reason;
- `reversesId`.

**How the score is derived**
- The score is always replayed from the events by the same engine the device runs.
- The stored headline score is only a cache.

**Undo and corrections**
- Undo or correction adds a reversal event. The original stays.
- Corrections of older events need a reason in the scorer.
- After a result is sent back for correction, every correcting event must carry a reason.
- After approval, changes go only through a formal correction, which applies new reversal and added events (source CORRECTION).

**Match clock**
- Built from clock start and stop events plus period ends, using device times.
- Survives refreshes and device changes.

## 9. Substitutions

- Substitutions are recorded as SUBSTITUTION events (offline-safe) and checked by the server against:
  - the sport (allowed, rolling, maximum per team);
  - the approved team sheet;
  - who is on the field;
  - players who came off (no return unless rolling);
  - red cards.
- A valid substitution creates a `MatchSubstitution` row.
- Undoing it marks the row reversed; it is kept.
- The scorer offers only legal choices and hides substitution controls for sports without them.

## 10. Incidents

- **Types:** injury, disciplinary, yellow card, red card, technical foul, protest, equipment, weather, venue, safety, official decision, interruption, other.
- **Recorded from:** the scorer (offline-safe INCIDENT and CARD events) or the match page.
- **Stored fields:** team or side, athlete, period, clock, description, recorded by, official, review status, resolution.
- **Sensitive incidents** (injury, safety, disciplinary, or anything marked sensitive) are hidden from staff who don't run the match, and never appear publicly.
- Red cards, injuries, safety incidents and protests notify the match staff.
- **Review flow:** under review → resolved or dismissed, with a reason.
- **Documents:** match staff attach a photo, medical note or report (image or PDF, up to 5 MB, checked by its bytes) to any incident from the match page. Files are kept in private storage and served only to match staff; replacements are audited.

## 11. Result approval

- **Result versions** (`MatchResult`) move through: submitted → approved / rejected / correction required → finalised. A replaced version becomes superseded.
- **Result types:** normal, draw, tie-breaker, walkover, forfeit, disqualification, abandoned.
- **Submission:**
  - Checks completion under the sport's rules: sets, periods or innings decided; shoot-out settled; draws only where allowed.
  - Refused while undecided, and the match stays open.
- **Approval:**
  - Independent approval by default: the approver can't be the submitter.
  - Refused while a protest is open.
  - Refused for a draw or abandonment in a knockout match.
  - On approval, standings count the result and winners (and double-elimination losers) advance.
- **Rejected or sent back:** the match returns to Completed so a corrected version can be submitted.
- **Finalise:** tournament administrator only. After that, changes only through a formal correction.
- **Formal correction:** requested with a reason; decided by `results.correct` (not the requester). It is refused if the next round has started. When applied, the score is rebuilt, a new version is created, and progression is redone.
- **Organiser paper entry:** an organiser's existing entry from the paper scoresheet is recorded as an approved version marked "Entered by the organiser from the scoresheet".

## 12. Disputes (protests)

- **Who can lodge one:** match officials, the team's manager or its institution's representative (for their own team only), or athletes in the match. Anyone else gets 403/404.
- **Athletes** lodge and follow their own protests from **My account → Match details & protests** (`/status/matches/[id]`), with an evidence file. They can answer the organisers' questions there and see only their own protests.
- **Rules:** a configurable window after submission (default 60 minutes). Can be turned off per tournament. Refused once the next round has started.
- **Statuses:** submitted, pending review, under review, more information needed, accepted, rejected, resolved. Every step is kept in history with who, when and a note.
- **Fields:** requester and representative, reason, details, evidence file (private storage, image or PDF up to 5 MB, served only to match staff), assigned reviewer, decision and reason.
- **Effect on the result:**
  - A protest never changes the score.
  - While it is open, the result doesn't count in standings and the score is hidden publicly.
  - Accepted: the result goes back to review and must be fixed through a correction.
  - Rejected: the earlier approved result stands. An unreviewed result goes back to review.
- The person who lodged a protest can't decide it.

## 13. Offline functionality

**What works offline**
- Every scorer action is an event saved to IndexedDB before anything else: start, scores, clock, periods, substitutions, cards, incidents, pause, resume, suspend, end of match.
- The device then shows the score replayed locally.
- The service worker caches the scorer page and score reads (never documents). An assigned match can be reopened with no network after one visit online.
- The device keeps a snapshot of names, shirt numbers and rules only.

**Event queue**
- Each queued event holds: unique id, match, device, local sequence number, kind, payload, local time, player, clock, reason.
- Sync states: pending, syncing, synced, failed, refused, needs organiser review.

**What is shown and protected**
- The scorer always shows the true connection and upload state, plus per-action state in the timeline.
- The browser is asked for persistent storage, and the screen says plainly if that wasn't granted.
- Unsent actions survive refresh, a closed tab or a crash, and are retried on reconnect, on a timer, and when the page becomes visible again.

**Verified in a real browser** (e2e step "Offline scoring"):
1. The browser was taken offline.
2. The match was started and two points recorded.
3. The page reloaded offline, served by the service worker.
4. The actions were still in IndexedDB, and nothing had reached the server.
5. The browser reconnected and the actions synced exactly once.
6. A full replay of the queue was de-duplicated.

## 14. Synchronization architecture

- `POST /api/score/[id]` `{kind: "sync"}` takes events in device-sequence order. For each event:
  - Duplicate id with the same content: ignored.
  - Same id with different content: conflict; the server copy is kept.
  - Otherwise checked for:
    - device rules;
    - the server's match status (closed, not started, paused);
    - the correction-window reason;
    - player on the approved sheet;
    - substitution rules;
    - possible duplicate from another device (multi-device mode).
- Operation events run the same state-machine functions as the web, with source SYNC.
- An end-of-match event submits the result once every earlier event is applied.
- The response includes: accepted, duplicates, conflicts (with kind), engine-ignored actions, the server's operation status, and the server time.
- Every upload is a `SyncBatch` row.
- Permissions are checked per match on every upload.

## 15. Conflict resolution

**Conflict kinds:** not primary device, different content, match closed, not in progress, invalid player, substitution rule, possible duplicate, invalid undo, other.

**What happens to a conflict**
- Each one is stored once as a `SyncConflict` row: device event, reason, server state at the time, device, staff. It stays open until decided.
- Re-sending an open or rejected event doesn't create duplicates.
- Organisers with `matches.resolve_conflicts` see conflicts on the match page:
  - Accept applies the event. Device rules are waived, but match state and sport rules still apply.
  - Reject keeps it on record.
  - The decision and reason are audited.
- Accepting is refused when it can't apply (for example, the match is finalised). The page doesn't offer Accept for those.
- The device shows such actions as "needs organiser review" and marks them uploaded if they are accepted later.
- Match staff are notified of conflicts, de-duplicated per batch.

## 16. Database changes

**New tables:** `MatchStatusChange`, `MatchTeamSheet`, `MatchTeamSheetPlayer`, `MatchSubstitution`, `MatchIncident`, `MatchResult`, `ResultCorrection`, `SyncConflict`.

**New columns**

| Table | New columns |
|---|---|
| Match | `opStatus`, `opStatusReason`, `reminderSentAt` |
| ScoreEvent | `studentId`, `clockMs`, `reason`, `source` |
| MatchOfficial | `status`, `respondedAt`, `notes`, `endedAt`, `endedById`, `endReason` |
| Dispute | requester fields, `description`, evidence, reviewer, information request and answer, decision reason, `history` |
| Notification, StaffNotification | `dedupeKey` |
| TournamentSettings | `matchOps` |

**Constraints and safety**
- Unique: `(matchId, version)` on sheets and results; client event id on substitutions, incidents and score events; `(matchId, clientEventId)` on conflicts.
- Foreign keys cascade from the match.
- Indexes on match and status.
- Idempotency via client ids.
- Optimistic guards on status changes, primary-device claims and reminders.

## 17. Migrations

**`prisma/migrations/09_match_operations`**
- Additive. No DROP or RENAME.
- The only ALTER COLUMN changes the default for new protest rows (OPEN → SUBMITTED).
- Data steps:
  - set existing matches' operation status from their current status;
  - rename protest statuses OPEN → SUBMITTED and UPHELD → ACCEPTED.

**Upgrade:** `npm run tms:upgrade` now also runs `upgradeMatchOps`, which does the same and writes history rows. Safe to run twice.

**Production plan:** `docs/PRODUCTION-MIGRATION-PLAN.md` is updated through migration 9.

## 18. APIs created or modified

| Route | What it does |
|---|---|
| `GET/POST /api/matches/[matchId]` (new) | Match detail plus 30 operations, covering every match-day action. Each is permission-checked per match. Unrelated staff get 404; a missing right gets a 403 that is audited. |
| `GET /api/matches/[matchId]/files/dispute\|incident/[id]` (new) | Evidence and documents, for match staff only. Never cached. |
| `POST /api/matches/[matchId]/files/incident/[id]` (new) | Attach or replace an incident document (match staff). |
| `GET/POST /api/match-portal/[matchId]` (new) | Team managers and representatives (own team only) and athletes: sheet submission, arrival, exception request, protest (with file), answer to an information request. |
| `GET /api/public/live` (new) | Public live feed. `?tournament=` and `?match=` filters. |
| `/api/score/[matchId]` (modified) | Accepts player, clock and reason on events. Uses the new submit, approve and protest functions. |
| `/api/admin/tournaments/[id]/fixtures` (modified) | Op `match-ops` saves the match-day rules. |
| `/api/admin/venues`, `/api/score/[id]/checkin` | Unchanged routes. Check-in now runs through Part 9 logic. |

## 19. Pages and components created or modified

**New pages**
- `/admin/matches/[id]`: overview and controls, readiness, officials, check-in and team sheets, timeline, substitutions, incidents, result and corrections, protests, devices and conflicts, status history.
- `/admin/match-day`: dashboard (see 25 in the brief) with all requested counts and filters.
- `/portal/matches/[id]`: team manager match page.
- `/status/matches/[id]`: an athlete's own match with protests (linked from My account).

**Rewritten**
- `LiveScorer`: start, pause with reason, suspend, resume, end and submit, player picker, substitution dialog, card dialog, incident dialog, correct-with-reason, per-action sync state, storage warning.

**Updated**
- Scorer page: passes the operation status and the approved-sheet players.
- Scorer list: shows the operation status and links to the match page; fixed the filter bug (see 24).
- Fixture lists link to the match page.
- Navigation gains "Match day".
- The match-day rules form sits on the fixtures overview page.

**New components**
- `SheetEditor`, `DisputeForm`, `IncidentUpload`, `CricketScorecard`.

## 20. Permissions

**New permissions**
- `matches.operate` (match level): assigned officials of any active duty; tournament-wide referees, scorers and organisers.
- `results.finalize` and `results.correct`: tournament administrator.
- `matches.resolve_conflicts`: organiser and tournament admin.

**Match-level checks** now use only active assignments with the right duty.

**What is enforced on the server**
- No scoring of unassigned matches.
- No approving your own result (when independent approval is on).
- No deciding your own protest, exception or correction.
- No changing approved or finalised results except by a formal correction.
- No acting on another match's rows (every row id is checked against the match in the URL).
- Team managers act only for their own team.
- The public sees only published, public-tournament data.
- Private team sheets, sensitive incidents and officials' notes are restricted to match staff.

## 21. Integration with Parts 1–8

| Part | Integration |
|---|---|
| Part 1 | Audit log for every action, permission catalogue, staff notifications. |
| Part 3 | Paused, postponed or cancelled tournaments block match operations (`assertMatchOperable`). |
| Part 4 | Match-day rules live in tournament settings. |
| Part 6 | Eligibility at check-in and on team sheets. |
| Part 7 | Approved squads for team sheets. |
| Part 8 | Published fixtures only; Postpone, Cancel and Reschedule keep the operation status in step; a suspension hands the match to rescheduling; approved results drive `advance`, standings and qualification; organisers are told when a new pairing clashes with the next match's schedule or when a group stage is complete; byes and organiser entries are recorded as approved. |

## 22. Preparation for Part 10

- `publicLiveMatches()` and `GET /api/public/live` return only:
  - match id, event, round, sides and institutions, venue, time;
  - a public status word (internal steps show as "Scheduled");
  - score (never a disputed one);
  - period and server-computed clock;
  - a live flag.
- The feed is cacheable for 5 seconds.
- Public display of live scores can be switched off per tournament.
- No portal UI was built.

## 23. Tests performed and results

**Unit tests:** `tests/unit/match-ops.test.ts`, 15 new tests. They cover:
- the state machine;
- officials and permissions;
- check-in, eligibility flags and exceptions;
- team sheets and readiness;
- an offline device's batch with operation events, invalid player, substitution rules, incidents, pause and replay;
- conflict review;
- suspension, rescheduling and resuming;
- draw, independent approval, correction required, finalise and formal correction;
- knockout progression and walkover;
- protests;
- multi-device duplicates;
- an unsupported sport;
- the public feed;
- notification de-duplication;
- the upgrade;
- abandoned and disqualification results.

Existing live-scoring and tournament-flow tests were updated to the stricter rules: matches must start before scoring; independent approval; rejecting a protest doesn't approve an unreviewed result.

**E2E:** `tests/e2e/matches.mjs`, 8 steps over real HTTP and Chrome:
- match-day rules;
- 404 for unrelated staff, 403 + audit for missing rights, no cross-match scoring;
- check-in and readiness;
- real offline scoring with an offline reload and reconnect sync, and replay de-duplication;
- ending on the device, independent approval and finalisation;
- a late offline action held as match-closed;
- public feed privacy;
- screens.

**Results**
- Unit: **160/160 pass**.
- Main e2e: **139/139 pass**, all suites including fixtures and matches.
- Registrations/verification e2e (separate run): **14/14 pass** (run before the final rules-form change, which doesn't affect it).
- `tsc`: clean.
- ESLint: no errors.
- Production build: succeeds.

**Screenshots:** `docs/tour/47-match-page.png`, `48-match-day.png`, `49-scorer-phone.png`.

**Venue-laptop round trip:** `npm run test:venue` runs it on two real databases, with the main server running:
1. Export a pack from the main database.
2. Load it into an empty venue database.
3. Check in, start, score, submit and approve at the venue.
4. Upload to the main server.
5. Compare: result, events and check-in all match.
6. Upload again: nothing is added.

It passes.

**Final run:** unit **163/163**, main e2e **140/140**, registrations e2e **14/14**, venue round trip **OK**. Lint, `tsc` and the build are clean.

## 24. Bugs found and fixed

- **Officials' scoring list:** a duplicated `AND` key in the query meant officials saw every match, not only their assigned ones. Fixed.
- **Undecided submission:** submitting an undecided match would have closed it before refusing. Now it is refused while still in progress.
- **Unlisted sports:** they got a generic one-point scorer, which amounted to fake support. They are now labelled unsupported.
- **Abandoned results:** a result with no winner would have counted as a draw in standings. It is now excluded.
- **Protest moves:** a submitted protest couldn't be sent straight to "more information needed". Now allowed.
- **Result history:** rejected and sent-back result versions were overwritten as superseded. They now keep their status.
- **Match page:**
  - showed Accept on conflicts that can't be accepted;
  - showed official actions on closed matches;
  - showed meaningless "0" values on start and end events.
  All fixed.

- **Venue pack import:** importing a venue pack failed on a foreign key since Part 8 added draw links. The venue copy now has no draw link. The pack also carries approved team sheets, and the upload carries substitutions, incidents and the new event fields. Open protest statuses are recognised.
- **Empty protest details:** lodging a protest with the optional "Details" field left empty was refused as if the reason were missing. Found while testing the athlete page; fixed, with a regression test.

## 25. Remaining limitations


**Scoring detail not modelled**
- Cricket figures cover runs, balls, boundaries, dismissal, overs, wickets and extras. They don't cover fielders (who took the catch), partnerships or fall of wickets. Balls recorded without naming the striker or bowler count for the team only.
- Sport-specific limits (timeouts per period, player foul-outs) are shown as counts but not enforced.

**Timing and sync**
- The match clock uses device times. Two devices with skewed clocks would disagree slightly.
- "Possible duplicate" in multi-device mode is a heuristic: same action within 8 seconds from another device. These are held for review, never dropped.
- The server can't see a device that is offline. The dashboard reports devices that have gone quiet during a live match, but not devices it has never heard from.
- "Match approaching" notices come from the hourly job, so they can arrive up to an hour early within the configured window.

**Browser limits**
- If the browser refuses persistent storage and the device runs very low on space, the browser itself may clear unsynced actions. The scorer warns about this.

**Other**
- The demo seed's live match is moved to Ready by the organiser to keep the demo data simple.

## 26. Supported and unsupported sports

- **Supported for live scoring:** see 4.
- **Unsupported for live scoring** (results from the paper scoresheet or marks):
  - athletics and swimming (marks and placings);
  - every sport without an engine, such as kho-kho and other unlisted sports.

## 27. Manual configuration needed

**Before a tournament** (fixtures page → "Match-day rules"):
- independent approval (on by default);
- provisional progression (off);
- scoring devices (primary device);
- team sheets required (on);
- officials must confirm (off);
- lineup changes before the start (on);
- public live scores (on);
- protests and their window (60 minutes);
- check-in and reminder minutes (60);
- official duties per sport.

**Per event:**
- Sport rule overrides, such as players on the field, substitutes and set targets, go in the event's rules (match management page).
- Venues and courts.

**Officials:**
- Need OFFICIAL accounts, or tournament REFEREE / SCORER roles, before they can be assigned.

**Production:**
- `CRON_SECRET` must be set for the hourly job (reminders).
- Persistent storage (Supabase bucket) is needed for protest evidence.

## 28. Step-by-step manual testing guide

1. **Setup**
   1. Reseed: `npm run test:e2e:db`.
   2. Build and start the e2e server.
   3. Sign in as `admin@mitwpu.example`.
2. **Tournament**
   1. Create a tournament.
   2. Add a badminton event.
   3. Assign `official@mitwpu.example` as organiser.
   4. Approve two entries.
   5. Make, approve and publish the draw (Part 8).
   6. Set the match's time in match management.
3. **Officials and check-in**
   1. Open the match from Fixtures (match number) → match page.
   2. Assign the official as Scorer.
   3. Open check-in, then try "Mark ready": it is refused with the reasons.
   4. Mark both athletes Present, then Mark ready.
4. **Offline scoring (phone)**
   1. On a phone, sign in as the official and open **Live scoring** → the match.
   2. Load the page once online, then switch on airplane mode.
   3. Tap **Start match**, then **Point** a few times.
   4. The banner says Offline, and the timeline shows "on device".
   5. Reload the page while still offline: the score and timeline are still there.
5. **Sync**
   1. Switch airplane mode off. Within seconds the banner shows "all saved".
   2. The match page timeline shows the events with the device id.
6. **Pause and incidents**
   1. Pause with a reason, then resume.
   2. Record an incident (injury → marked staff only).
7. **Result**
   1. Score to the end and tap **End match & submit**.
   2. As the official, "Approve result" is disabled (you submitted it).
   3. As admin, approve. Then finalise (tournament administrator).
8. **Correction**
   1. On the finalised match, request a formal correction (choose an event to undo).
   2. Approve it as a different administrator. The result becomes "Corrected" and history shows every version.
9. **Team sports**
   1. Use a team event with approved squads.
   2. As `manager@coep.example`, open Portal → Fixtures → the match.
   3. Submit a team sheet. A player outside the squad, or the wrong number of starters, is refused with the reason.
   4. Confirm arrival.
   5. An official approves the sheet; substitutions in the scorer offer only legal players.
10. **Protest**
    1. After submission, the team manager lodges a protest with a photo.
    2. The match shows Disputed, and standings exclude the result.
    3. The organiser asks for information, the manager answers, and the organiser accepts or rejects.
11. **Conflicts**
    1. Score from a second phone (another device).
    2. Its actions show "needs organiser review".
    3. On the match page, Devices → accept or reject each one with a reason.
12. **Dashboard and public feed**
    1. Check **Match day** for the counts and filters.
    2. Open `/api/public/live?tournament=<slug>`. A published, public tournament's live match shows score, period and clock only.
