import { getStore } from "@/lib/store";
import { bad, deviceId, json, parseId, rateLimited, validImage, withDevice } from "@/lib/http";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (await rateLimited("photo", 40, 60 * 60 * 1000)) return bad("Too many uploads. Try again later.", 429);
  const id = parseId((await params).id);
  if (!id) return bad("Bad id");
  const form = await req.formData().catch(() => null);
  const file = form?.get("photo");
  if (!(file instanceof File)) return bad("Attach a photo");
  const buf = Buffer.from(await file.arrayBuffer());
  if (!validImage(buf, file.type)) return bad("Photos must be JPEG, PNG or WebP under 4 MB");
  const device = await deviceId();
  const store = getStore();
  if (!(await store.get(id, device.id))) return bad("Not found", 404);
  const kind = form?.get("kind") === "after" ? "after" : "before";
  const photoId = await store.addPhoto(id, buf, file.type, kind, device.id);
  void import("@/lib/photoCheck").then((m) => m.checkSoon([photoId])).catch(() => {});
  return withDevice(json({ id: photoId }, { status: 201 }), device);
}
