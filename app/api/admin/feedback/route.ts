import { bad, isAdmin, json } from "@/lib/http";
import { feedbackDb } from "@/lib/feedback";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const { items, ...counts } = await feedbackDb().list(200);
  return json({ ...counts, items: items.map(({ device: _d, ...f }) => f) });
}

/** {id, done} files a note away or reopens it; {id, remove: true} deletes it. */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const body = (await req.json().catch(() => null)) as { id?: number; done?: boolean; remove?: boolean } | null;
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id < 1) return bad("Bad id");
  if (body?.remove) await feedbackDb().remove(id);
  else await feedbackDb().setDone(id, Boolean(body?.done));
  return json({ ok: true });
}
