import { getStore, findNearby } from "@/lib/store";
import { bad, clean, deviceId, json, rateLimited, validImage, withDevice } from "@/lib/http";
import { inCity } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  return json(await getStore().list());
}

export async function POST(req: Request) {
  if (await rateLimited("create", 20, 60 * 60 * 1000)) return bad("Too many reports from here. Try again later.", 429);
  const form = await req.formData().catch(() => null);
  if (!form) return bad("Expected form data");

  const lat = Number(form.get("lat"));
  const lng = Number(form.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return bad("Pick a spot on the map");
  if (!inCity(lat, lng)) return bad("That spot is outside Corpus Christi");
  const severity = Math.min(10, Math.max(1, Math.round(Number(form.get("severity")) || 5)));

  const store = getStore();
  if (form.get("force") !== "1") {
    const nearby = await findNearby(store, lat, lng);
    if (nearby.length) return json({ duplicateOf: nearby[0] }, { status: 409 });
  }

  const photos = form.getAll("photo").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 4);
  const buffers = await Promise.all(photos.map(async (f) => ({ buf: Buffer.from(await f.arrayBuffer()), mime: f.type })));
  if (buffers.some((b) => !validImage(b.buf, b.mime))) return bad("Photos must be JPEG, PNG or WebP under 4 MB");

  const device = await deviceId();
  const id = await store.create(
    {
      lat,
      lng,
      severity,
      street: clean(form.get("street"), 120),
      nickname: clean(form.get("nickname"), 60),
      description: clean(form.get("description"), 1000),
      ticketNumber: clean(form.get("ticketNumber"), 40),
    },
    device.id,
  );
  const photoIds: number[] = [];
  for (const b of buffers) photoIds.push(await store.addPhoto(id, b.buf, b.mime, "before", device.id));
  if (photoIds.length) void import("@/lib/photoCheck").then((m) => m.checkSoon(photoIds)).catch(() => {});
  if (process.env.ROAD_OWNER !== "off") void import("@/lib/roadOwner").then((m) => m.tagRoadOwners(5)).catch(() => {});
  return withDevice(json({ id }, { status: 201 }), device);
}
