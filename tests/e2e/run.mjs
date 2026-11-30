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

const SUITES = { signin: signinSuite, student: studentSuite, admin: adminSuite, access: accessSuite, institutions: institutionsSuite, lifecycle: lifecycleSuite };
const pick = process.argv.slice(2).filter((a) => a in SUITES);
const browser = await launch();
const all = [];
for (const name of pick.length ? pick : Object.keys(SUITES)) {
  try {
    all.push([name, await SUITES[name](browser)]);
  } catch (e) {
    all.push([name, [{ ok: false, label: "suite crashed", note: String(e?.stack ?? e).split("\n").slice(0, 6).join(" | ") }]]);
  }
}
await browser.close();
process.exitCode = report(all) ? 1 : 0;
