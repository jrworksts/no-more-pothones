import { bad, isAdmin, json } from "@/lib/http";
import { PRIZE, prizeDb } from "@/lib/prize";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const list = await prizeDb().list();
  return json({ name: PRIZE.name, limit: PRIZE.limit, claims: list.map(({ device: _d, ip: _i, ...c }) => c) });
}

/** {id, sent} marks a card sent; {id, remove: true} frees the slot (e.g. a test claim). */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const body = (await req.json().catch(() => null)) as { id?: number; sent?: boolean; remove?: boolean } | null;
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id < 1) return bad("Bad id");
  if (body?.remove) await prizeDb().remove(id);
  else await prizeDb().setSent(id, Boolean(body?.sent));
  return json({ ok: true });
}
