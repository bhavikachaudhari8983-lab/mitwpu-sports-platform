// The staff sidebar: grouped sections built from the person's base role AND their active tournament assignments
// (Part 1). Items appear only when the page behind them would open for this person, so nobody is sent to "Access
// denied" from the navigation. Pages and APIs still check permissions themselves.
// (Relative imports only.)
import { prisma } from "./prisma";
import { activeAssignments, isGlobalAdmin, TOURNAMENT_ROLES } from "./permissions";
import { roleSatisfies, type StaffRole } from "./constants";
import { staffHomeFor } from "./staff-home";
import { studentWhere } from "./admin-queries";

export type NavIcon = "dashboard" | "work" | "trophy" | "check" | "calendar" | "radio" | "users" | "shield" | "scan" | "medal" | "map" | "building" | "book" | "megaphone" | "usercog" | "scroll" | "settings" | "key" | "heart" | "flag";
export type NavItem = { href: string; label: string; icon: NavIcon; exact?: boolean; badge?: number };
export type NavSection = { title: string | null; items: NavItem[] };

export async function staffNav(user: { id: string; role: StaffRole }): Promise<NavSection[]> {
  const admin = isGlobalAdmin(user);
  const official = roleSatisfies(user.role, ["ADMIN", "OFFICIAL"]);
  const assignments = admin ? [] : await activeAssignments(user.id);
  const tournamentIds = [...new Set(assignments.filter((a) => a.tournamentId && (TOURNAMENT_ROLES as readonly string[]).includes(a.role)).map((a) => a.tournamentId as string))];
  const tournamentStaff = tournamentIds.length > 0;
  const staffArea = roleSatisfies(user.role, ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"]);
  const [ready, repRequests, mine] = await Promise.all([
    admin ? studentWhere({ view: "ready" }).then((where) => prisma.student.count({ where })) : Promise.resolve(0),
    admin ? prisma.institutionRepresentative.count({ where: { status: { in: ["SUBMITTED", "PENDING_REVIEW"] } } }) : Promise.resolve(0),
    tournamentStaff ? prisma.tournament.findMany({ where: { id: { in: tournamentIds }, status: { not: "ARCHIVED" } }, select: { id: true, name: true, shortName: true }, orderBy: { updatedAt: "desc" }, take: 4 }) : Promise.resolve([]),
  ]);
  const home = staffHomeFor(user.role);
  const homeLabel: Record<string, string> = { "/admin": "Dashboard", "/work": "My work", "/medical": "Medical", "/coach": "My players", "/manager": "My teams", "/portal": "My institution" };
  const sections: NavSection[] = [
    { title: null, items: [
      { href: home, label: homeLabel[home] ?? "Home", icon: home === "/medical" ? "heart" : home === "/manager" || home === "/coach" ? "users" : home === "/portal" ? "building" : "dashboard", exact: true },
      ...(staffArea && home !== "/work" && (tournamentStaff || admin) ? [{ href: "/work", label: "My work", icon: "work" as const, exact: true }] : []),
    ] },
  ];
  if (admin || tournamentStaff || official) {
    sections.push({ title: "Tournaments", items: [
      ...(admin || tournamentStaff ? [{ href: "/admin/tournaments", label: admin ? "All tournaments" : "My tournaments", icon: "trophy" as const, exact: true }] : []),
      ...mine.map((t) => ({ href: `/admin/tournaments/${t.id}`, label: t.shortName || t.name, icon: "flag" as const })),
      ...(official ? [{ href: "/admin/match-day", label: "Match day", icon: "calendar" as const }, { href: "/score", label: "Live scoring", icon: "radio" as const }] : []),
    ] });
  }
  // Institution representatives and team managers: their teams, fixtures and (representatives) athlete confirmations.
  if (roleSatisfies(user.role, ["REPRESENTATIVE", "TEAM_MANAGER"]) && !staffArea) {
    sections.push({ title: "Participation", items: [
      { href: "/portal/teams", label: "Teams & squads", icon: "users" },
      { href: "/portal/fixtures", label: "Fixtures", icon: "calendar" },
      ...(roleSatisfies(user.role, ["REPRESENTATIVE"]) ? [{ href: "/portal/verification", label: "Confirm athletes", icon: "shield" as const }] : []),
    ] });
  }
  const people: NavItem[] = [
    ...(admin ? [{ href: "/admin/ready", label: "Ready to approve", icon: "check" as const, badge: ready }, { href: "/admin/students", label: "Athletes", icon: "users" as const }] : []),
    ...(official ? [{ href: "/desk", label: "Verification desk", icon: "check" as const }] : []),
    ...(staffArea ? [{ href: "/verification", label: "Eligibility review", icon: "shield" as const }] : []),
    ...(official ? [{ href: "/scan", label: "QR scanner", icon: "scan" as const }] : []),
  ];
  if (people.length) sections.push({ title: "Athletes", items: people });
  if (admin) {
    sections.push(
      { title: "Competition", items: [
        { href: "/admin/sports", label: "Sports & events", icon: "trophy" },
        { href: "/admin/competition", label: "Competition", icon: "medal" },
        { href: "/admin/venues", label: "Venues & courts", icon: "map" },
      ] },
      { title: "Institutions", items: [
        { href: "/admin/institutions", label: "Institutions", icon: "building", badge: repRequests },
        { href: "/admin/rulebooks", label: "Rulebooks & bodies", icon: "book" },
        { href: "/admin/announcements", label: "Announcements", icon: "megaphone" },
      ] },
      { title: "Administration", items: [
        { href: "/admin/users", label: "Users & roles", icon: "usercog" },
        { href: "/admin/audit", label: "Audit log", icon: "scroll" },
        { href: "/admin/settings", label: "Settings", icon: "settings" },
      ] },
    );
  }
  sections.push({ title: null, items: [{ href: "/account", label: "My access", icon: "key" }] });
  return sections.filter((s) => s.items.length);
}
