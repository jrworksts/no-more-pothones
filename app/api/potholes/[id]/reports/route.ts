import { getStore } from "@/lib/store";
import { bad, deviceId, json, parseId, rateLimited, withDevice } from "@/lib/http";
import { ReportKind, distanceMeters } from "@/lib/types";

const FIXED_PER_DAY = Number(process.env.FIXED_PER_DAY) || 5;
const CHECKS_PER_DAY = Number(process.env.CHECKS_PER_DAY) || 25;
const NEAR_METERS = 150;
const KINDS: ReportKind[] = ["still_there", "fixed", "damage"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (await rateLimited("report", 120, 60 * 60 * 1000)) return bad("Slow down a little", 429);
  const id = parseId((await params).id);
  const { kind, lat, lng } = await req.json().catch(() => ({}));
  if (!id || !KINDS.includes(kind)) return bad("Bad request");
  const device = await deviceId();
  const store = getStore();
  const before = await store.get(id, device.id);
  if (!before) return bad("Not found", 404);
  if (kind === "fixed") {
    // Proof: this device's own "after" photo from just now (full points), or being right there (no points).
    const photo = await store.hasRecentPhoto(id, device.id, "after", 2);
    const near = Number.isFinite(lat) && Number.isFinite(lng) && distanceMeters(Number(lat), Number(lng), before.lat, before.lng) <= NEAR_METERS;
    if (!photo && !near) return bad("Snap a photo of the fixed spot, or be right next to it to mark it without one.", 403);
    if ((await store.recentReports(device.id, "fixed", 24)) >= FIXED_PER_DAY) return bad(`You can mark ${FIXED_PER_DAY} potholes fixed per day. Come back tomorrow.`, 429);
  }
  if (kind === "still_there" && !before.mine.stillThere && (await store.recentReports(device.id, "still_there", 24)) >= CHECKS_PER_DAY)
    return bad(`That's ${CHECKS_PER_DAY} checks today. Nice work! Come back tomorrow for more.`, 429);
  await store.addReport(id, kind, device.id);
  // Photo already passed the check (it usually finishes after this request): green right away.
  if (kind === "fixed" && before.status !== "repaired" && (await store.hasRecentPhoto(id, device.id, "after", 2, true)))
    await store.adminUpdate(id, { status: "repaired" });
  return withDevice(json(await store.get(id, device.id)), device);
}
