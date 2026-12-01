// Part 10: helpers for the public read-only API — per-IP rate limit, cache headers, and a Server-Sent Events stream
// that re-checks visibility on every tick (a tournament made private mid-stream stops streaming at once).
import { ApiError, clientIp } from "./api";
import { rateLimit } from "./rate-limit";

/** 300 public reads per minute per IP (pages poll every 10–15 s, so a visitor uses ~6). */
export function publicRateLimit(req: Request, weight = 1) {
  const ip = clientIp(req);
  for (let i = 0; i < weight; i++) {
    const r = rateLimit(`public:${ip}`, 300, 60_000);
    if (!r.ok) throw new ApiError(429, `Too many requests. Try again in ${r.retryAfterSec} s.`);
  }
}
/** Public JSON: short shared cache for anonymous data, never cached when the viewer's session mattered. */
export const publicHeaders = (seconds: number, personal: boolean) => ({ "Cache-Control": personal ? "private, no-store" : `public, max-age=${seconds}, s-maxage=${seconds}`, "X-Robots-Tag": "noindex" });

/**
 * Streams `load()` as SSE every `everyMs` (only when it changed), with a heartbeat, for up to `maxMs` (serverless time
 * limits), then ends so the browser reconnects. `load` returning null = not visible any more: an "end" event is sent.
 */
export function sseStream(req: Request, load: () => Promise<unknown | null>, opts: { everyMs?: number; maxMs?: number } = {}) {
  const every = opts.everyMs ?? 3000, max = opts.maxMs ?? 240_000;
  const enc = new TextEncoder();
  let last = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const started = Date.now();
      let beat = 0;
      const send = (s: string) => { try { controller.enqueue(enc.encode(s)); } catch { /* closed */ } };
      const tick = async () => {
        if (req.signal.aborted) return controller.close();
        try {
          const data = await load();
          if (data === null) { send("event: end\ndata: {}\n\n"); return controller.close(); }
          // Compare without timestamps that change every tick, so only real changes are pushed.
          const key = JSON.stringify(data, (k, v) => (k === "updatedAt" || k === "asOf" || k === "elapsedMs" ? undefined : v));
          if (key !== last) { last = key; send(`data: ${JSON.stringify(data)}\n\n`); }
          else if (++beat % 5 === 0) send(": keep-alive\n\n");
        } catch {
          send("event: error\ndata: {}\n\n");
        }
        if (Date.now() - started > max) { send("event: reconnect\ndata: {}\n\n"); return controller.close(); }
        timer = setTimeout(() => void tick(), every);
      };
      send("retry: 5000\n\n");
      await tick();
    },
    cancel() { if (timer) clearTimeout(timer); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
