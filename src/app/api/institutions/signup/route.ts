import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { selfSignupInstitutionUser } from "@/lib/accounts";

const schema = z.object({ name: z.string().trim().min(2, "Enter your full name").max(120), email: z.string().trim().toLowerCase().email("Enter a valid email").max(160) });

/** Public: institution staff create an account (confirmed by an emailed link). Gives no authority by itself. */
export const POST = route(async (req) => {
  const ip = clientIp(req);
  const limit = rateLimit(`inst-signup:${ip}`, 5, 60 * 60_000);
  if (!limit.ok) throw new ApiError(429, "Too many sign-ups from here. Try again later.");
  const input = await parseJson(req, schema);
  return ok(await selfSignupInstitutionUser(input.name, input.email, ip));
});
