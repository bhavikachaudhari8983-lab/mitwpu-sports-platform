// Athlete self-service is offered only when athlete sign-in can actually work on the deployment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { athleteSignInAvailable } from "../../src/lib/athlete-access";

test("athlete sign-in: available in demo mode, not in a demonstration without SMS/email or university SSO", () => {
  const saved = { ...process.env };
  try {
    process.env.DEMO_MODE = "true";
    assert.equal(athleteSignInAvailable(), true);
    process.env.DEMO_MODE = "false";
    delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; delete process.env.UNIVERSITY_EMAIL_DOMAIN;
    assert.equal(athleteSignInAvailable(), false, "no code delivery and no SSO: not offered");
    Object.assign(process.env, { GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", UNIVERSITY_EMAIL_DOMAIN: "mitwpu.edu.in" });
    assert.equal(athleteSignInAvailable(), true, "university SSO makes it available");
  } finally {
    for (const k of ["DEMO_MODE", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "UNIVERSITY_EMAIL_DOMAIN"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});
