import { z } from "zod";
import { route, ok, parseJson, clientIp, ApiError } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { completeToken, requestPasswordReset } from "@/lib/accounts";

const schema = z.union([
  z.object({ op: z.literal("forgot"), email: z.string().trim().toLowerCase().email("Enter a valid email").max(120) }),
  z.object({ op: z.literal("set-password"), token: z.string().min(20).max(200), password: z.string().max(100) }),
]);

/** Public: "forgot password" and using an invite / reset link. Rate-limited per address. */
export const POST = route(async (req) => {
  const ip = clientIp(req);
  const input = await parseJson(req, schema);
  const limit = rateLimit(`account-token:${input.op}:${ip ?? "?"}`, 10, 15 * 60_000);
  if (!limit.ok) throw new ApiError(429, `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`);
  if (input.op === "forgot") return ok(await requestPasswordReset(input.email, ip));
  const r = await completeToken(input.token, input.password, ip);
  return ok({ ok: true, activated: r.activated });
});
