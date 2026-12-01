import { isDemoMode } from "./env";
import { universitySso } from "./university-sso";

/**
 * Can athletes sign in on this deployment? Athlete sign-in needs either a delivered one-time code (only in demo mode
 * today: SMS / email delivery isn't connected) or the university's single sign-on. When neither works, athlete
 * self-service is not offered at all instead of showing forms that can only fail.
 */
export function athleteSignInAvailable(): boolean {
  return isDemoMode() || universitySso() !== null;
}
