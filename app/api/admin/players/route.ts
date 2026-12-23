import { bad, isAdmin, json } from "@/lib/http";
import { adminPlayers, moderatePlayer } from "@/lib/players";

export const dynamic = "force-dynamic";
const ACTIONS = ["clear_name", "hide", "show"] as const;

export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  return json(await adminPlayers());
}

/** { id, action: "clear_name" | "hide" | "show" } */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const body = await req.json().catch(() => null);
  const id = String(body?.id || "");
  if (!/^[0-9a-f]{16}$/.test(id) || !ACTIONS.includes(body?.action)) return bad("Bad request");
  await moderatePlayer(id, body.action);
  return json({ ok: true });
}
