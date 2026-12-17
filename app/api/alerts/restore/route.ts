import { bad, json, rateLimited } from "@/lib/http";
import { alertDb } from "@/lib/alerts";

export const dynamic = "force-dynamic";

/** Progress saved under an email key, for the "open on another phone" link. */
export async function GET(req: Request) {
  if (await rateLimited("restore", 20, 10 * 60_000)) return bad("Slow down", 429);
  const key = new URL(req.url).searchParams.get("key") || "";
  if (!/^[\w-]{20,40}$/.test(key)) return bad("Bad key");
  const p = await alertDb().person(key);
  return p ? json({ progress: p.progress ?? null }) : bad("Not found", 404);
}
