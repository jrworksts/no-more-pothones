import { bad, deviceId, json, rateLimited, withDevice } from "@/lib/http";
import { EMAILS_PER_DAY, feedbackDb, PER_DAY, PER_DEVICE_DAY } from "@/lib/feedback";
import { SITE, sendOwner } from "@/lib/alerts";
import { FEEDBACK_KINDS, FEEDBACK_MAX } from "@/lib/types";

export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const text = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, max) : "";

let emailed: number[] = [];

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const kind = FEEDBACK_KINDS.find((k) => k.id === body?.kind);
  if (!kind) return bad("Pick one of the four first.");
  // Hidden field: people never see it, simple bots fill it in. Pretend it worked.
  if (body?.website) return json({ ok: true });
  const message = text(body?.message, FEEDBACK_MAX);
  if (!message && kind.id !== "love") return bad("Add a few words so we know what to fix.");
  const email = text(body?.email, 254).toLowerCase();
  if (email && !EMAIL.test(email)) return bad("That email doesn't look right. Fix it or leave it blank.");

  // Phones on one cell network can share an address, so this is looser than the per-device cap.
  if (await rateLimited("feedback", 20, 60 * 60 * 1000)) return bad("Lots of feedback from here! Try again in an hour.", 429);
  const device = await deviceId();
  const db = feedbackDb();
  const recent = await db.recent(device.id);
  if (recent.mine >= PER_DEVICE_DAY) return bad("You've sent plenty today, thank you! Come back tomorrow.", 429);
  if (recent.total >= PER_DAY) return bad("The feedback box is full today. Try again tomorrow.", 429);

  const ua = req.headers.get("user-agent") || "";
  const platform = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : "Computer";
  const item = await db.add({ kind: kind.id, message, email, screen: text(body?.screen, 40), platform, device: device.id });

  emailed = emailed.filter((t) => Date.now() - t < 86400000);
  if (message && emailed.length < EMAILS_PER_DAY) {
    emailed.push(Date.now());
    const from = `${item.platform}${item.email ? `, ${item.email}` : ""}`;
    void sendOwner(
      `${kind.emoji} Site feedback: ${kind.label}`,
      `<div style="font-family:system-ui,sans-serif"><p style="white-space:pre-wrap">${escapeHtml(message)}</p><p style="color:#667">${escapeHtml(from)}</p><p><a href="${SITE}/admin">See all feedback</a></p></div>`,
      `${message}\n\n${from}\n\nSee all feedback: ${SITE}/admin`,
    ).catch((e) => console.error("[feedback] owner email", e));
  }
  return withDevice(json({ ok: true }), device);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
