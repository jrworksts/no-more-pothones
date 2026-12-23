import { bad, deviceId, json, rateLimited, withDevice } from "@/lib/http";
import { checkName } from "@/lib/leaderboard";
import { leaderboard, setPlayerName } from "@/lib/players";

export const dynamic = "force-dynamic";

/** ?period=week (default) or all */
export async function GET(req: Request) {
  if (await rateLimited("leaderboard", 240, 10 * 60_000)) return bad("Slow down", 429);
  const device = await deviceId();
  const period = new URL(req.url).searchParams.get("period") === "all" ? "all" : "week";
  return json(await leaderboard(period, device.isNew ? null : device.id));
}

/** Pick the name other players see: { name } */
export async function POST(req: Request) {
  if (await rateLimited("player_name", 15, 60 * 60_000)) return bad("That's a lot of name changes. Try again later.", 429);
  const body = await req.json().catch(() => null);
  const res = checkName(body?.name);
  if ("error" in res) return bad(res.error);
  const device = await deviceId();
  if (!(await setPlayerName(device.id, res.name))) return bad("Another player has that name. Try a different one.", 409);
  return withDevice(json({ name: res.name }), device);
}
