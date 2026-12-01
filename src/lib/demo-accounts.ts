// Server-only. The LOCAL development seed's staff accounts (prisma/seed.ts), offered as "tap to fill" on the staff
// login page in demo mode only. Production and the hosted demonstration run with DEMO_MODE=false and use different,
// private passwords, so these are never shown or shipped there.
import "server-only";

export const LOCAL_DEMO_ACCOUNTS = [
  { role: "Super admin", email: "admin@mitwpu.example", password: "Admin@12345" },
  { role: "Admin", email: "admin2@mitwpu.example", password: "Admin2@12345" },
  { role: "Official", email: "official@mitwpu.example", password: "Official@12345" },
  { role: "Medical", email: "medical@mitwpu.example", password: "Medical@12345" },
  { role: "Coach", email: "coach@mitwpu.example", password: "Coach@12345" },
];
