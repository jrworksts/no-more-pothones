import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getStore, type PhotoReview } from "./store";
import { SITE, sendOwner } from "./alerts";

/* ------------------------------------------------------------------
 * Automatic photo check. Claude looks at each uploaded photo:
 *   clearly a pothole / road damage -> approved
 *   clearly not (selfie, meme, indoor, nudity, spam) -> hidden
 *   unsure -> stays in the /admin queue, and the owner gets an email.
 * Off until ANTHROPIC_API_KEY is set (or PHOTO_CHECK=off).
 * ------------------------------------------------------------------ */

const MODEL = process.env.PHOTO_CHECK_MODEL || "claude-opus-5-5";

export function photoCheckEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY) && process.env.PHOTO_CHECK !== "off";
}

const g = globalThis as unknown as { __nmpClaude?: Anthropic; __nmpChecking?: Set<number> };
function client() {
  return (g.__nmpClaude ??= new Anthropic());
}
const inFlight = () => (g.__nmpChecking ??= new Set());

const PROMPT = `You moderate photos for a Corpus Christi, Texas pothole-reporting game. People upload a photo as proof of a pothole.
Decide what this photo shows:
- "pothole": a road, street, parking lot, alley or driveway with a pothole, crack, sinkhole, broken or sunken pavement, or a patched/repaired spot (photos taken later to show a fix count too). Blurry, dark, rainy or taken-from-a-car photos still count if pavement damage is visible.
- "not_pothole": clearly no road damage at all, e.g. a selfie, a person, a pet, a screenshot, a meme, text, an indoor scene, food, a car interior with no road visible, a blank or black frame, or anything offensive or explicit.
- "unsure": a road is visible but you cannot tell whether there is damage, or the photo is too unclear to judge.
Only answer "not_pothole" when you are confident. Give a short reason (under 15 words).`;

const SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["pothole", "not_pothole", "unsure"] },
    reason: { type: "string" },
  },
  required: ["verdict", "reason"],
  additionalProperties: false,
} as const;

type Verdict = "pothole" | "not_pothole" | "unsure";

async function classify(data: Buffer, mime: string): Promise<{ verdict: Verdict; reason: string }> {
  const media = (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime) ? mime : "image/jpeg") as
    | "image/jpeg"
    | "image/png"
    | "image/webp"
    | "image/gif";
  const res = await client().beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: media, data: data.toString("base64") } },
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });
  if (res.stop_reason === "refusal") return { verdict: "unsure", reason: "AI declined to look at this one" };
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const out = JSON.parse(text) as { verdict: Verdict; reason: string };
  if (!["pothole", "not_pothole", "unsure"].includes(out.verdict)) throw new Error("bad verdict");
  return { verdict: out.verdict, reason: String(out.reason || "").slice(0, 140) };
}

const REVIEW: Record<Verdict, PhotoReview | null> = { pothole: "ok", not_pothole: "rejected", unsure: null };

/** Checks one photo and stores the result. Returns the verdict, or null when skipped. */
export async function checkPhoto(photoId: number): Promise<Verdict | null> {
  if (!photoCheckEnabled() || inFlight().has(photoId)) return null;
  inFlight().add(photoId);
  try {
    const store = getStore();
    const photo = await store.getPhoto(photoId, true);
    if (!photo) return null;
    const { verdict, reason } = await classify(photo.data, photo.mime);
    await store.setAiResult(photoId, `${verdict}: ${reason}`, REVIEW[verdict]);
    console.log(`[photo-check] #${photoId} ${verdict} (${reason})`);
    if (verdict === "unsure") await emailUnsure([{ id: photoId, reason }]).catch((e) => console.error("[photo-check] email", e));
    return verdict;
  } catch (e) {
    console.error(`[photo-check] #${photoId}`, e);
    return null;
  } finally {
    inFlight().delete(photoId);
  }
}

/** Fire-and-forget after an upload. */
export function checkSoon(photoIds: number[]) {
  if (!photoCheckEnabled()) return;
  void (async () => {
    for (const id of photoIds) await checkPhoto(id);
  })();
}

/** Backfill: photos uploaded before the check existed, or missed while it was down. */
export async function checkBacklog(limit = 25) {
  if (!photoCheckEnabled()) return;
  const ids = await getStore().aiUnchecked(limit);
  for (const id of ids) await checkPhoto(id);
}

async function emailUnsure(items: { id: number; reason: string }[]) {
  const link = `${SITE}/admin`;
  const rows = items
    .map(
      (i) =>
        `<p><img src="${SITE}/api/photos/${i.id}" width="320" style="border-radius:8px"><br>Photo #${i.id}: ${escapeHtml(i.reason)}</p>`,
    )
    .join("");
  await sendOwner(
    "A pothole photo needs your eyes",
    `<div style="font-family:system-ui,sans-serif"><p>The automatic check couldn't decide on this photo, so it's waiting for you.</p>${rows}<p><a href="${link}">Open the review queue</a> and tap ✓ Pothole or ✕ Not a pothole.</p></div>`,
    `The automatic check couldn't decide on ${items.length} photo(s). Review them at ${link}`,
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
