// Demonstration profile of the seed (SEED_PROFILE=demonstration): turns the synthetic seed into one coherent story,
// dated from the day it runs (D), for the hosted teacher demonstration. All people, teams and institutions are
// fictional; nothing here describes a real person.
//
//   MIT-WPU Inter-School Championship 2026 — INTERNAL (MIT-WPU schools), D-3 … D+5, registration closed D-10,
//     in progress: badminton women's singles (D-2) and 100 m men (D-1) finished with medals and certificates;
//     football league played on D-2 and D-1, matchday 3 scheduled next (not started: start and score it live in the
//     demo); every other event is still to come (D+1 … D+5).
//   MIT-WPU Inter-University Games 2027 — INTER-UNIVERSITY, registration open D-5 … D+25, games D+40 … D+44,
//     fictional universities invited.
//   Basketball 3x3 Open 2027 — a DRAFT (staff only), to show the set-up wizard.
//
// Re-run the whole seed with this profile to re-date the story (e.g. on the morning of a demonstration).
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const IST = 5.5 * 3600_000;
const istDay = (offset: number) => new Date(Date.now() + IST + offset * 86_400_000).toISOString().slice(0, 10);
const at = (offset: number, hhmm: string) => new Date(`${istDay(offset)}T${hhmm}:00+05:30`);
const MAIN_NAME = "MIT-WPU Inter-School Championship 2026";
const NEXT_NAME = "MIT-WPU Inter-University Games 2027";

export async function applyDemonstrationProfile(ids: { tournamentId: string; footballId: string; badmintonId: string; sprintId: string; adminId: string; adminName: string }) {
  const { tournamentId, footballId, badmintonId, sprintId, adminId, adminName } = ids;

  // ---- 1. Main tournament: an internal inter-school championship, in progress.
  await prisma.tournament.update({
    where: { id: tournamentId },
    data: {
      name: MAIN_NAME, shortName: "Inter-School 2026", slug: "mitwpu-inter-school-championship-2026", scope: "INTERNAL", visibility: "PUBLIC",
      startDate: istDay(-3), endDate: istDay(5), registrationOpensAt: at(-45, "09:00"), registrationClosesAt: at(-10, "18:00"),
      status: "TOURNAMENT_IN_PROGRESS", category: "CHAMPIONSHIP", edition: null, hasRegistration: true, requiresApproval: false,
      description: "The annual championship between the schools of MIT World Peace University: 15 sports, team and individual events, played at the University Sports Complex on the Kothrud campus.",
      venueText: "University Sports Complex, Kothrud campus", organisingCommittee: "MIT-WPU Sports & Gymkhana",
      contactName: "Sports & Gymkhana office", contactEmail: null, contactPhone: null,
      rulesText: "Each school enters at most one team per team event and two athletes per individual event. Results are confirmed by the referee and approved by the tournament organiser before they are published.",
      withdrawalPolicy: "Withdrawals are accepted until the end of verification; after that the place is left empty.",
    },
  });
  // The tournament's earlier public address keeps working (the app's slug history redirects it).
  await prisma.tournamentSlug.upsert({ where: { slug: "mitwpu-inter-university-games-2026" }, update: { tournamentId }, create: { slug: "mitwpu-inter-university-games-2026", tournamentId } });
  await prisma.setting.upsert({ where: { key: "meetName" }, update: { value: MAIN_NAME }, create: { key: "meetName", value: MAIN_NAME } });
  const path = [["REGISTRATION_OPEN", "REGISTRATION_CLOSED", -10, "Registration deadline reached"], ["REGISTRATION_CLOSED", "VERIFICATION", -9, "Entries under verification"], ["VERIFICATION", "PARTICIPANTS_CONFIRMED", -6, "All entries decided"], ["PARTICIPANTS_CONFIRMED", "FIXTURES_GENERATED", -5, "Draws approved and fixtures published"], ["FIXTURES_GENERATED", "TOURNAMENT_IN_PROGRESS", -3, "Opening day"]] as const;
  for (const [from, to, d, reason] of path) await prisma.tournamentStatusChange.create({ data: { tournamentId, fromStatus: from, toStatus: to, reason, actorId: adminId, actorName: adminName, actorRole: "SUPER_ADMIN", createdAt: at(d, "18:30") } });

  // ---- 2. Event dates inside the tournament: played events in the past, the rest still to come.
  const events = await prisma.event.findMany({ where: { tournamentId }, orderBy: [{ eventDate: "asc" }, { name: "asc" }] });
  const played: Record<string, number> = { [badmintonId]: -2, [sprintId]: -1, [footballId]: -2 };
  let k = 0;
  for (const e of events) await prisma.event.update({ where: { id: e.id }, data: { eventDate: istDay(played[e.id] ?? 1 + (k++ % 5)) } });

  // ---- 3. Match times that fit the story.
  const dated = async (eventId: string, dayOf: (round: number) => number, first: string, slotMin: number) => {
    for (const m of await prisma.match.findMany({ where: { eventId }, orderBy: [{ round: "asc" }, { slot: "asc" }] })) {
      const start = new Date(at(dayOf(m.round), first).getTime() + (m.slot - 1) * slotMin * 60_000 + (dayOf(m.round) === dayOf(1) ? (m.round - 1) * slotMin * 2 * 60_000 : 0));
      const done = m.status === "COMPLETED" || m.status === "WALKOVER";
      await prisma.match.update({ where: { id: m.id }, data: { scheduledAt: start, ...(done ? { startedAt: start, endedAt: new Date(start.getTime() + 50 * 60_000), confirmedAt: new Date(start.getTime() + 70 * 60_000) } : {}), publishedAt: at(-5, "17:00") } });
    }
  };
  await dated(badmintonId, () => -2, "09:00", 45);
  // Football: matchday 1 on D-2, matchday 2 on D-1, matchday 3 next (today 16:00 / 17:30 IST, or tomorrow morning if
  // that has already passed when the data is prepared).
  const lateNow = new Date(Date.now() + IST).getUTCHours() >= 15;
  for (const m of await prisma.match.findMany({ where: { eventId: footballId }, orderBy: [{ round: "asc" }, { slot: "asc" }] })) {
    const start = m.round === 1 ? at(-2, m.slot === 1 ? "10:00" : "11:30") : m.round === 2 ? at(-1, m.slot === 1 ? "10:00" : "11:30") : lateNow ? at(1, m.slot === 1 ? "10:00" : "11:30") : at(0, m.slot === 1 ? "16:00" : "17:30");
    const done = m.status === "COMPLETED";
    await prisma.match.update({ where: { id: m.id }, data: { scheduledAt: start, roundLabel: `Matchday ${m.round}`, publishedAt: at(-5, "17:00"), ...(done ? { startedAt: start, endedAt: new Date(start.getTime() + 50 * 60_000), confirmedAt: new Date(start.getTime() + 75 * 60_000) } : {}) } });
  }

  // ---- 4. Announcements in the same timeline.
  const anns = await prisma.announcement.findMany({ orderBy: { createdAt: "asc" } });
  const text = [
    { title: "Welcome to the Inter-School Championship 2026", body: `The championship opened on ${istDay(-3)}. Approved athletes: carry your QR Sports ID to every venue; the desk scans it at check-in.`, at: at(-3, "08:00") },
    { title: lateNow ? "Football: matchday 3 tomorrow at 10:00" : "Football: matchday 3 today at 16:00", body: "Captains: submit your team sheet in the portal at least 30 minutes before kick-off. Ground allocation is on the schedule page.", at: at(0, "08:30") },
    { title: "Officials briefing", body: "Scorers and referees: a short walkthrough of the scoring app before matchday 3, in the pavilion meeting room. Bring a charged phone.", at: at(0, "08:00") },
  ];
  for (let i = 0; i < anns.length && i < text.length; i++) await prisma.announcement.update({ where: { id: anns[i].id }, data: { title: text[i].title, body: text[i].body, createdAt: text[i].at, publishedAt: text[i].at, tournamentId, status: "PUBLISHED" } });

  // ---- 5. Fictional universities (clearly marked) for the inter-university games and the institution portal.
  const INSTITUTIONS: Array<[string, string, string]> = [
    ["Sahyadri Institute of Technology (fictional)", "INSTITUTE", "Pune"],
    ["Konkan Coast University (fictional)", "UNIVERSITY", "Ratnagiri"],
    ["Western Ghats University (fictional)", "UNIVERSITY", "Kolhapur"],
  ];
  const inst: string[] = [];
  for (const [name, type, city] of INSTITUTIONS) {
    const found = await prisma.institution.findFirst({ where: { officialName: name } });
    inst.push((found ?? await prisma.institution.create({ data: { officialName: name, normalizedName: name.toLowerCase(), type, status: "VERIFIED", city, state: "Maharashtra", verifiedAt: at(-30, "12:00"), verificationMethod: "DOCUMENT_REVIEW", verifiedById: adminId } })).id);
  }

  // ---- 6. The next tournament: inter-university games with registration open.
  const next = await prisma.tournament.create({
    data: {
      name: NEXT_NAME, shortName: "Inter-University 2027", slug: "mitwpu-inter-university-games-2027", season: "2026-27", edition: null, category: "CHAMPIONSHIP",
      scope: "INTER_UNIVERSITY", visibility: "PUBLIC", hasRegistration: true, requiresApproval: false, status: "REGISTRATION_OPEN",
      startDate: istDay(40), endDate: istDay(44), registrationOpensAt: at(-5, "09:00"), registrationClosesAt: at(25, "18:00"),
      description: "MIT-WPU hosts universities from across Maharashtra for five days of basketball, volleyball, athletics and badminton. Institutions register through their delegation; team managers submit squads.",
      venueText: "University Sports Complex, Kothrud campus", organisingCommittee: "MIT-WPU Sports & Gymkhana", contactName: "Sports & Gymkhana office", code: "MWS-2027-IUG", createdById: adminId,
    },
  });
  await prisma.tournamentStatusChange.create({ data: { tournamentId: next.id, fromStatus: "PUBLISHED", toStatus: "REGISTRATION_OPEN", reason: "Registration opened", actorId: adminId, actorName: adminName, actorRole: "SUPER_ADMIN", createdAt: at(-5, "09:00") } });
  const sport = async (name: string) => (await prisma.sport.findFirstOrThrow({ where: { name } })).id;
  const NEXT_EVENTS: Array<[string, string, "MALE" | "FEMALE" | "MIXED", number, string]> = [
    ["Basketball", "5x5 — Men", "MALE", 40, "Indoor Court 1"], ["Basketball", "5x5 — Women", "FEMALE", 40, "Indoor Court 1"],
    ["Volleyball", "Indoor — Men", "MALE", 41, "Indoor Court 2"], ["Volleyball", "Indoor — Women", "FEMALE", 41, "Indoor Court 2"],
    ["Athletics", "100 m — Men", "MALE", 42, "Athletics Track"], ["Athletics", "100 m — Women", "FEMALE", 42, "Athletics Track"],
    ["Badminton", "Singles — Men", "MALE", 43, "Badminton Hall"], ["Badminton", "Singles — Women", "FEMALE", 43, "Badminton Hall"],
  ];
  const sportIds = new Set<string>();
  for (const [s, name, gender, d, venue] of NEXT_EVENTS) {
    const sportId = await sport(s);
    sportIds.add(sportId);
    await prisma.event.create({ data: { sportId, tournamentId: next.id, name, gender, eventDate: istDay(d), venue } });
  }
  for (const sportId of sportIds) await prisma.tournamentSport.create({ data: { tournamentId: next.id, sportId } });
  const statuses = ["ACCEPTED", "ACCEPTED", "INVITED"];
  for (let i = 0; i < inst.length; i++) {
    await prisma.tournamentInvitation.create({ data: { tournamentId: next.id, institutionId: inst[i], status: statuses[i], invitedById: adminId, invitedAt: at(-5, "10:00"), lastSentAt: at(-5, "10:00"), deadline: at(20, "18:00"), message: "MIT-WPU invites your university to the Inter-University Games 2027.", ...(statuses[i] === "ACCEPTED" ? { respondedAt: at(-3 + i, "15:00"), responseNote: "We will send a delegation." } : {}) } });
  }

  // ---- 6b. The championship is past "participants confirmed": no entry may still be waiting. Entries of athletes whose
  // profile wasn't verified by the deadline were declined (their profiles are still in the sports office's queue).
  const WAITING = ["SUBMITTED", "PENDING_REVIEW", "PENDING_DOCUMENTS", "CORRECTION_REQUESTED", "RESUBMITTED", "PENDING_VERIFICATION", "INCOMPLETE", "DRAFT", "STARTED"];
  await prisma.registration.updateMany({ where: { tournamentId, status: { in: WAITING } }, data: { status: "REJECTED", statusReason: "Athlete profile was not verified before the registration deadline.", closedAt: at(-6, "17:00") } });
  await prisma.registration.updateMany({ where: { event: { tournamentId }, tournamentId: null, status: { in: WAITING } }, data: { status: "REJECTED", statusReason: "Athlete profile was not verified before the registration deadline.", closedAt: at(-6, "17:00") } });

  // ---- 7. The draft (staff only) and the visiting team manager, both fictional.
  await prisma.tournament.updateMany({ where: { slug: "hoop-it-up-2027-demo" }, data: { name: "Basketball 3x3 Open 2027", slug: "basketball-3x3-open-2027", startDate: istDay(90), endDate: istDay(92), registrationOpensAt: at(60, "09:00"), registrationClosesAt: at(80, "18:00") } });
  const bcrypt = (await import("bcryptjs")).default;
  await prisma.staffUser.upsert({
    where: { email: "manager@konkan-demo.example" }, update: {},
    create: { email: "manager@konkan-demo.example", name: "Meera Kulkarni", role: "TEAM_MANAGER", institution: INSTITUTIONS[1][0], institutionId: inst[1], passwordHash: await bcrypt.hash(`unused-${Date.now()}-${Math.random()}`, 10) },
  });
  // ---- 8. Squads for the inter-university games (fictional athletes of fictional universities):
  //   Konkan Coast University — basketball men, squad submitted, waiting for the organiser's approval (managed by the
  //   demo team manager); Sahyadri Institute — volleyball women, approved.
  const manager = await prisma.staffUser.findUniqueOrThrow({ where: { email: "manager@konkan-demo.example" } });
  const evOf = async (name: string) => prisma.event.findFirstOrThrow({ where: { tournamentId: next.id, name } });
  const FIRST_M = ["Aditya", "Rohit", "Sanket", "Parth", "Omkar", "Tejas", "Akash", "Nikhil", "Sahil"], FIRST_F = ["Gauri", "Shruti", "Pooja", "Neha", "Rutuja", "Sneha", "Ketaki", "Mrunal"];
  const LAST = ["Sawant", "Naik", "Gawde", "Parab", "Salvi", "Rane", "Kadam", "Mhatre", "Dalvi"];
  const squad = async (cfg: { inst: number; event: string; team: string; short: string; gender: "MALE" | "FEMALE"; names: string[]; status: string; squadStatus: string; managerId: string | null; at: Date }) => {
    const ev = await evOf(cfg.event);
    const team = await prisma.team.create({ data: { eventId: ev.id, tournamentId: next.id, name: cfg.team, shortName: cfg.short, institutionId: inst[cfg.inst], managerId: cfg.managerId, status: cfg.status, squadStatus: cfg.squadStatus, submittedAt: cfg.at, squadSubmittedAt: cfg.at } });
    for (let i = 0; i < cfg.names.length; i++) {
      const st = await prisma.student.create({ data: { studentType: "OUTSIDE_INDIAN", status: "APPROVED", fullName: `${cfg.names[i]} ${LAST[(i * 4 + cfg.inst) % LAST.length]}`, gender: cfg.gender, dob: `${2003 + (i % 3)}-${String((i % 12) + 1).padStart(2, "0")}-${String(10 + i).padStart(2, "0")}`, universityName: INSTITUTIONS[cfg.inst][0], institutionId: inst[cfg.inst], declarationAccepted: true, privacyAccepted: true, submittedAt: at(-4, "11:00"), approvedAt: at(-3, "12:00") } });
      await prisma.registration.create({ data: { studentId: st.id, eventId: ev.id, tournamentId: next.id, institutionId: inst[cfg.inst], status: cfg.status === "APPROVED" ? "APPROVED" : "PENDING_REVIEW" } });
      await prisma.teamMember.create({ data: { teamId: team.id, studentId: st.id } });
      if (i === 0) await prisma.team.update({ where: { id: team.id }, data: { captainId: st.id } });
    }
  };
  await squad({ inst: 1, event: "5x5 — Men", team: "Konkan Coast Mariners", short: "KCU", gender: "MALE", names: FIRST_M.slice(0, 8), status: "PENDING_REVIEW", squadStatus: "PENDING_REVIEW", managerId: manager.id, at: at(-1, "16:20") });
  await squad({ inst: 0, event: "Indoor — Women", team: "Sahyadri Spikers", short: "SIT", gender: "FEMALE", names: FIRST_F.slice(0, 7), status: "APPROVED", squadStatus: "APPROVED", managerId: null, at: at(-3, "13:00") });

  // ---- 9. Verification that matches the entries: every APPROVED entry has a completed, eligible case; the squad still
  // waiting for approval has its cases open (so the verification queue shows real work).
  const approved = await prisma.registration.findMany({ where: { status: "APPROVED", OR: [{ tournamentId: { in: [tournamentId, next.id] } }, { event: { tournamentId } }] }, select: { studentId: true, tournamentId: true, institutionId: true, event: { select: { tournamentId: true } } } });
  const seen = new Set<string>();
  for (const r of approved) {
    const tid = r.tournamentId ?? r.event.tournamentId; if (!tid || seen.has(`${tid}:${r.studentId}`)) continue; seen.add(`${tid}:${r.studentId}`);
    await prisma.verificationCase.upsert({ where: { tournamentId_studentId: { tournamentId: tid, studentId: r.studentId } }, update: { status: "VERIFIED", eligibility: "ELIGIBLE", evaluatedAt: at(tid === tournamentId ? -7 : -2, "15:00") }, create: { tournamentId: tid, studentId: r.studentId, institutionId: r.institutionId, status: "VERIFIED", eligibility: "ELIGIBLE", reasons: JSON.stringify(["Identity, age and institution verified."]), evaluatedAt: at(tid === tournamentId ? -7 : -2, "15:00") } });
  }
  for (const r of await prisma.registration.findMany({ where: { tournamentId: next.id, status: "PENDING_REVIEW" }, select: { studentId: true, institutionId: true } }))
    await prisma.verificationCase.upsert({ where: { tournamentId_studentId: { tournamentId: next.id, studentId: r.studentId } }, update: {}, create: { tournamentId: next.id, studentId: r.studentId, institutionId: r.institutionId, status: "UNDER_REVIEW", eligibility: "PENDING", reasons: JSON.stringify(["Waiting for the institution's confirmation of student status."]) } });

  console.log(`Demonstration profile applied: "${MAIN_NAME}" in progress (${istDay(-3)} – ${istDay(5)}), "${NEXT_NAME}" registration open.`);
}
