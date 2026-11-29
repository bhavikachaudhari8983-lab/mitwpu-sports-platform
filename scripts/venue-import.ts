// Venue laptop: load a venue pack into this laptop's (empty) local database.
//   DATABASE_URL=file:./venue.db npx prisma db push && DATABASE_URL=file:./venue.db npx tsx --tsconfig tsconfig.json scripts/venue-import.ts venue-pack.json
// Then start the app on the venue Wi-Fi:  DATABASE_URL=file:./venue.db NEXTAUTH_URL=http://<laptop-ip>:3000 npm run start -- -H 0.0.0.0
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/prisma";
import { importVenuePack, type VenuePack } from "../src/lib/venue";

const file = process.argv[2];
if (!file) { console.error("Usage: venue-import.ts <venue-pack.json>"); process.exit(1); }
const pack = JSON.parse(readFileSync(file, "utf8")) as VenuePack;
importVenuePack(pack)
  .then((r) => console.log(`Loaded ${r.tournament}: ${r.matches} matches, ${r.students} athletes. Officials sign in with their usual accounts.`))
  .catch((e) => { console.error(String(e?.message ?? e)); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
