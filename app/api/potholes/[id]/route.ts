import { getStore } from "@/lib/store";
import { bad, deviceId, json, parseId, withDevice } from "@/lib/http";
import { STATUSES, Status } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return bad("Bad id");
  const device = await deviceId();
  const p = await getStore().get(id, device.id);
  return p ? withDevice(json(p), device) : bad("Not found", 404);
}

/** Admin only: set a status the community can't set itself (scheduled, funded). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const token = process.env.ADMIN_TOKEN;
  if (!token || req.headers.get("authorization") !== `Bearer ${token}`) return bad("Unauthorized", 401);
  const id = parseId((await params).id);
  const body = await req.json().catch(() => ({}));
  if (!id || !STATUSES.includes(body.status)) return bad("Bad request");
  await getStore().setStatus(id, body.status as Status);
  return json({ ok: true });
}
