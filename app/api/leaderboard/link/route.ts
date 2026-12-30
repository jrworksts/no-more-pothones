import { bad, deviceId, json, rateLimited } from "@/lib/http";
import { linkDevice, linkKeyFor } from "@/lib/players";

/**
 * Keeps one score across a player's devices. {} returns this player's private key;
 * { key } joins this device to the player who has that key (e.g. the installed iPhone app, which gets its own cookies).
 */
export async function POST(req: Request) {
  if (await rateLimited("player_link", 30, 60 * 60_000)) return bad("Slow down", 429);
  const body = await req.json().catch(() => null);
  const device = await deviceId();
  if (device.isNew) return bad("Not ready yet", 409);
  if (body?.key === undefined) return json({ key: await linkKeyFor(device.id) });
  const key = String(body.key);
  if (!/^[0-9a-f-]{36}$/.test(key)) return bad("Bad key");
  return (await linkDevice(device.id, key)) ? json({ ok: true }) : bad("Couldn't join that score", 404);
}
