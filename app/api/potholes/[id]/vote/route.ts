import { getStore } from "@/lib/store";
import { bad, deviceId, json, parseId, rateLimited, withDevice } from "@/lib/http";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (await rateLimited("vote", 120, 60 * 60 * 1000)) return bad("Slow down a little", 429);
  const id = parseId((await params).id);
  if (!id) return bad("Bad id");
  const device = await deviceId();
  const store = getStore();
  if (!(await store.get(id, device.id))) return bad("Not found", 404);
  const voted = await store.toggleVote(id, device.id);
  return withDevice(json({ voted }), device);
}
