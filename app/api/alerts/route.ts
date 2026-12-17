import { getStore } from "@/lib/store";
import { bad, json, rateLimited } from "@/lib/http";
import { alertDb, mailEnabled, sendWelcome } from "@/lib/alerts";

export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i;

/** Whether email alerts are switched on. */
export async function GET() {
  return json({ enabled: mailEnabled() });
}

/** Follow a pothole by email: { email, potholeId, progress? } -> { key } */
export async function POST(req: Request) {
  if (!mailEnabled()) return bad("Email updates aren't switched on yet.", 503);
  if (await rateLimited("alerts", 12, 10 * 60_000)) return bad("Too many requests. Try again in a few minutes.", 429);
  const body = await req.json().catch(() => null);
  const email = String(body?.email || "").trim().toLowerCase();
  const id = Number(body?.potholeId);
  if (!EMAIL.test(email)) return bad("That email doesn't look right.");
  if (!Number.isInteger(id) || id <= 0) return bad("Bad pothole");
  const p = (await getStore().list()).find((x) => x.id === id);
  if (!p) return bad("Not found", 404);
  const db = alertDb();
  if ((await db.count(email)) >= 100) return bad("That email already follows 100 potholes.");
  const { sub, person, isNew } = await db.subscribe(email, p);
  if (body?.progress && JSON.stringify(body.progress).length < 20_000) await db.saveProgress(person.key, body.progress);
  if (isNew) {
    try {
      await sendWelcome(sub, person.key, p);
    } catch (e) {
      console.error("[alerts] welcome failed", (e as Error).message);
      await db.unsubscribe(sub.token);
      return bad("Couldn't send to that address. Check it and try again.", 502);
    }
  }
  return json({ key: person.key, isNew });
}
