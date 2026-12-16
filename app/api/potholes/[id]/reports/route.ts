import { getStore } from "@/lib/store";
import { bad, deviceId, json, parseId, rateLimited, withDevice } from "@/lib/http";
import { ReportKind } from "@/lib/types";

const KINDS: ReportKind[] = ["still_there", "fixed", "damage"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (await rateLimited("report", 120, 60 * 60 * 1000)) return bad("Slow down a little", 429);
  const id = parseId((await params).id);
  const { kind } = await req.json().catch(() => ({}));
  if (!id || !KINDS.includes(kind)) return bad("Bad request");
  const device = await deviceId();
  const store = getStore();
  if (!(await store.get(id, device.id))) return bad("Not found", 404);
  await store.addReport(id, kind, device.id);
  return withDevice(json(await store.get(id, device.id)), device);
}
