import { bad, deviceId, json, rateLimited } from "@/lib/http";
import { bountiesOf } from "@/lib/players";

export const dynamic = "force-dynamic";

/** Bug bounties this player has earned. The browser remembers which ones it has already celebrated. */
export async function GET() {
  if (await rateLimited("bounty", 120, 10 * 60_000)) return bad("Slow down", 429);
  const device = await deviceId();
  return json({ ids: device.isNew ? [] : await bountiesOf(device.id) });
}
