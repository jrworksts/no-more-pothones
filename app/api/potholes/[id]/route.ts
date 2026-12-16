import { getStore } from "@/lib/store";
import { bad, deviceId, isAdmin, json, parseId, withDevice } from "@/lib/http";
import { AdminUpdate, STATUSES, TICKET_STATUSES } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  if (!id) return bad("Bad id");
  const device = await deviceId();
  const p = await getStore().get(id, device.id);
  return p ? withDevice(json(p), device) : bad("Not found", 404);
}

/** Admin only: 311 ticket tracking, scheduling, funding and professional severity. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const id = parseId((await params).id);
  const body = await req.json().catch(() => null);
  if (!id || !body || typeof body !== "object") return bad("Bad request");

  const u: AdminUpdate = {};
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) return bad("Bad status");
    u.status = body.status;
  }
  if (body.ticketStatus !== undefined) {
    if (!TICKET_STATUSES.includes(body.ticketStatus)) return bad("Bad ticket status");
    u.ticketStatus = body.ticketStatus;
  }
  if (body.ticketNumber !== undefined) u.ticketNumber = String(body.ticketNumber);
  if (body.funded !== undefined) u.funded = Boolean(body.funded);
  if (body.proSeverity !== undefined) {
    const n = body.proSeverity === null ? null : Math.round(Number(body.proSeverity));
    if (n !== null && !(n >= 1 && n <= 10)) return bad("Severity must be 1-10");
    u.proSeverity = n;
  }

  const store = getStore();
  if (!(await store.get(id, "admin"))) return bad("Not found", 404);
  await store.adminUpdate(id, u);
  return json(await store.get(id, "admin"));
}
