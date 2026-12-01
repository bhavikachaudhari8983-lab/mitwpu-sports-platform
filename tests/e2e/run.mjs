// Browser tests. Start the app first (any port), reseed, then:
//   npm run db:seed && BASE=http://localhost:3000 npm run test:e2e
// Pass suite names to run only some: npm run test:e2e -- signin student
import { launch, report } from "./helpers.mjs";
import { signinSuite } from "./signin.mjs";
import { studentSuite } from "./student.mjs";
import { adminSuite } from "./admin.mjs";
import { accessSuite } from "./access.mjs";
import { institutionsSuite } from "./institutions.mjs";
import { lifecycleSuite } from "./lifecycle.mjs";
import { settingsSuite } from "./settings.mjs";
import { registrationsSuite } from "./registrations.mjs";
import { verificationSuite } from "./verification.mjs";
import { squadsSuite } from "./squads.mjs";
import { fixturesSuite } from "./fixtures.mjs";
import { matchesSuite } from "./matches.mjs";
import { portalSuite } from "./portal.mjs";

const SUITES = { signin: signinSuite, student: studentSuite, admin: adminSuite, access: accessSuite, institutions: institutionsSuite, lifecycle: lifecycleSuite, settings: settingsSuite, registrations: registrationsSuite, verification: verificationSuite, squads: squadsSuite, fixtures: fixturesSuite, matches: matchesSuite, portal: portalSuite };
const pick = process.argv.slice(2).filter((a) => a in SUITES);
const browser = await launch();
const all = [];
// The registrations and verification suites sign athletes in with OTP codes; the earlier suites use up the per-IP OTP limit (15 per
// 10 minutes), so it runs on its own after a server restart: `node tests/e2e/run.mjs registrations verification` (npm run test:e2e:registrations).
const DEFAULT = Object.keys(SUITES).filter((n) => n !== "registrations" && n !== "verification");
for (const name of pick.length ? pick : DEFAULT) {
  try {
    all.push([name, await SUITES[name](browser)]);
  } catch (e) {
    all.push([name, [{ ok: false, label: "suite crashed", note: String(e?.stack ?? e).split("\n").slice(0, 6).join(" | ") }]]);
  }
}
await browser.close();
process.exitCode = report(all) ? 1 : 0;
