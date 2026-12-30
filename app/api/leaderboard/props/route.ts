import { bad, deviceId, json, rateLimited } from "@/lib/http";
import { giveProps } from "@/lib/players";

/** Praise another player: { to: public player id } */
export async function POST(req: Request) {
  if (await rateLimited("props", 60, 60 * 60_000)) return bad("That's a lot of props. Try again later.", 429);
  const body = await req.json().catch(() => null);
  const to = String(body?.to || "");
  if (!/^[0-9a-f]{16}$/.test(to)) return bad("Bad request");
  const device = await deviceId();
  if (device.isNew) return bad("Report your first pothole, then you can give props.", 403);
  const why = await giveProps(device.id, to);
  return why ? bad(why, 403) : json({ ok: true });
}
