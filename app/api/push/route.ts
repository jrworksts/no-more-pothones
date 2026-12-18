import { bad, json, rateLimited } from "@/lib/http";
import { currentStates, publicKey, pushDb, sendPush } from "@/lib/push";

export const dynamic = "force-dynamic";

/** The public VAPID key the browser needs to subscribe. */
export async function GET() {
  return json({ publicKey: await publicKey() });
}

/** Save or refresh a device's subscription and the potholes it follows: { subscription, follows, welcome? } */
export async function POST(req: Request) {
  if (await rateLimited("push", 30, 10 * 60_000)) return bad("Too many requests.", 429);
  const body = await req.json().catch(() => null);
  const sub = body?.subscription;
  if (!sub || typeof sub.endpoint !== "string" || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth)
    return bad("Bad subscription");
  if (JSON.stringify(sub).length > 4000) return bad("Bad subscription");
  const follows = (Array.isArray(body.follows) ? body.follows : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
  const { map } = await currentStates();
  await pushDb().save({ endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } }, follows, map);
  if (body.welcome)
    await sendPush(sub, {
      title: "🔔 Pothole alerts are on",
      body: follows.length
        ? `We'll ping you when any of your ${follows.length} pothole${follows.length === 1 ? "" : "s"} gets fixed.`
        : "Follow a pothole and we'll ping you the moment it changes.",
      url: "/",
      tag: "welcome",
    });
  return json({ ok: true });
}

export async function DELETE(req: Request) {
  const body = await req.json().catch(() => null);
  if (typeof body?.endpoint === "string") await pushDb().remove(body.endpoint);
  return json({ ok: true });
}
