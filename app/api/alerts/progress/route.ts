import { bad, json, rateLimited } from "@/lib/http";
import { alertDb } from "@/lib/alerts";

export const dynamic = "force-dynamic";

/** Save this device's progress under the email key: { key, progress } */
export async function POST(req: Request) {
  if (await rateLimited("progress", 60, 10 * 60_000)) return bad("Slow down", 429);
  const body = await req.json().catch(() => null);
  const key = String(body?.key || "");
  if (!/^[\w-]{20,40}$/.test(key) || !body?.progress || JSON.stringify(body.progress).length > 20_000) return bad("Bad request");
  return (await alertDb().saveProgress(key, body.progress)) ? json({ ok: true }) : bad("Not found", 404);
}
