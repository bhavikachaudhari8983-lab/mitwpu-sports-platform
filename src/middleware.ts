import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";
import { roleSatisfies, type Role } from "@/lib/constants";

// First line of defence. Every page and API route ALSO checks roles server-side (src/lib/rbac.ts).
const RULES: Array<{ prefix: string; roles: Role[]; pattern?: RegExp }> = [
  // These admin APIs check tournament-scoped permissions themselves (src/lib/permissions.ts), so tournament staff
  // with a narrower global role (e.g. an official who is a tournament organiser) can reach them.
  { prefix: "/api/admin/tournaments", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  { prefix: "/api/admin/competition", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  { prefix: "/api/admin/certificates", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  // Rulebook files and status: the routes check the library permission or uploader / tournament scope themselves.
  { prefix: "/api/admin/rulebooks", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  { prefix: "/api/admin/students", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"], pattern: /^\/api\/admin\/students\/[^/]+\/entries$/ },
  // One tournament's dashboard and one event's competition screen: tournament staff (any global staff role) may open
  // them; the pages then check the tournament-scoped permission.
  { prefix: "/admin/tournaments", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"], pattern: /^\/admin\/tournaments(\/[^/]+(\/(institutions|edit|manage|settings|registrations(\/(entry|team)\/[^/]+)?|verification(\/[^/]+)?|teams(\/[^/]+)?|fixtures(\/[^/]+)?|public|delegations\/[^/]+))?)?$/ },
  { prefix: "/admin/competition", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"], pattern: /^\/admin\/competition\/[^/]+$/ },
  // Part 9: match pages and the match-day dashboard (the pages and APIs check tournament / match permissions).
  { prefix: "/admin/matches", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  // "My work": tournament staff and officials (shows only their own tournaments and duties).
  { prefix: "/work", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  { prefix: "/admin/match-day", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  { prefix: "/api/matches", roles: ["ADMIN", "OFFICIAL", "MEDICAL", "COACH"] },
  { prefix: "/portal/matches", roles: ["REPRESENTATIVE", "TEAM_MANAGER"] },
  // Applicant pages for a registration: institution representatives and team managers (ownership checked by the page).
  { prefix: "/portal/registrations", roles: ["REPRESENTATIVE", "TEAM_MANAGER"] },
  { prefix: "/portal/teams", roles: ["REPRESENTATIVE", "TEAM_MANAGER"] },
  { prefix: "/portal/fixtures", roles: ["REPRESENTATIVE", "TEAM_MANAGER"] },
  { prefix: "/portal", roles: ["REPRESENTATIVE"] },
  { prefix: "/api/portal", roles: ["REPRESENTATIVE"] },
  { prefix: "/manager", roles: ["TEAM_MANAGER"] },
  { prefix: "/api/manager", roles: ["TEAM_MANAGER"] },
  { prefix: "/admin", roles: ["ADMIN"] },
  { prefix: "/api/admin", roles: ["ADMIN"] },
  { prefix: "/desk", roles: ["ADMIN", "OFFICIAL"] },
  { prefix: "/api/desk", roles: ["ADMIN", "OFFICIAL"] },
  { prefix: "/scan", roles: ["ADMIN", "OFFICIAL"] },
  { prefix: "/api/scan", roles: ["ADMIN", "OFFICIAL"] },
  { prefix: "/score", roles: ["ADMIN", "OFFICIAL"] },
  { prefix: "/api/score", roles: ["ADMIN", "OFFICIAL"] },
  { prefix: "/medical", roles: ["MEDICAL"] },
  { prefix: "/api/medical", roles: ["MEDICAL"] },
  { prefix: "/coach", roles: ["COACH"] },
  { prefix: "/api/coach", roles: ["COACH"] },
];

export default withAuth(
  function middleware(req) {
    const path = req.nextUrl.pathname;
    const rule = RULES.find((r) => (path === r.prefix || path.startsWith(`${r.prefix}/`)) && (!r.pattern || r.pattern.test(path)));
    const role = req.nextauth.token?.role;
    if (rule && !roleSatisfies(role, rule.roles)) {
      if (path.startsWith("/api/")) {
        return role
          ? NextResponse.json({ error: "You do not have permission to do this." }, { status: 403 })
          : NextResponse.json({ error: "Please sign in." }, { status: 401 });
      }
      return NextResponse.rewrite(new URL("/forbidden", req.url), { status: 403 });
    }
    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token, req }) => {
        // Not signed in: pages redirect to the staff login; APIs get 401 from the route itself.
        if (req.nextUrl.pathname.startsWith("/api/")) return true;
        return !!token;
      },
    },
    pages: { signIn: "/staff/login" },
  },
);

export const config = {
  matcher: ["/admin/:path*", "/work", "/work/:path*", "/desk/:path*", "/scan/:path*", "/medical/:path*", "/coach/:path*", "/api/admin/:path*", "/api/desk/:path*", "/api/scan/:path*", "/api/medical/:path*", "/api/coach/:path*", "/score/:path*", "/api/score/:path*", "/manager/:path*", "/manager", "/api/manager/:path*", "/portal", "/portal/:path*", "/api/portal/:path*", "/api/matches/:path*"],
};
