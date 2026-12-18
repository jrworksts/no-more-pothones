import { bad, isAdmin, json } from "@/lib/http";
import { getStore, type PhotoReview } from "@/lib/store";

export const dynamic = "force-dynamic";
const REVIEWS: PhotoReview[] = ["pending", "ok", "rejected"];

/** Photos waiting for a look: ?review=pending (default) */
export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const review = (new URL(req.url).searchParams.get("review") || "pending") as PhotoReview;
  if (!REVIEWS.includes(review)) return bad("Bad review state");
  return json(await getStore().photoQueue(review, 60));
}

/** { photoId, review: "ok" | "rejected" } or { potholeId, deletePothole: true } */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const body = await req.json().catch(() => null);
  const store = getStore();
  if (body?.deletePothole) {
    const id = Number(body.potholeId);
    if (!Number.isInteger(id) || id <= 0) return bad("Bad pothole");
    const p = (await store.list()).find((x) => x.id === id);
    if (!p) return bad("Not found", 404);
    if (p.source === "city") return bad("City work orders can't be deleted here.");
    await store.deletePothole(id);
    return json({ ok: true });
  }
  const id = Number(body?.photoId);
  const review = body?.review as PhotoReview;
  if (!Number.isInteger(id) || id <= 0 || !REVIEWS.includes(review)) return bad("Bad request");
  await store.reviewPhoto(id, review);
  return json({ ok: true });
}
