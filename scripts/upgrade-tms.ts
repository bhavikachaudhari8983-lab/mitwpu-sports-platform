// Upgrades an existing database to the tournament system (run once after `prisma db push`; safe to re-run).
//   npx tsx --tsconfig tsconfig.json scripts/upgrade-tms.ts
import { prisma } from "../src/lib/prisma";
import { upgradeToTms } from "../src/lib/upgrade";

upgradeToTms((s) => console.log(s)).finally(() => prisma.$disconnect());
