import { bad, isAdmin, json } from "@/lib/http";
import { feedbackDb } from "@/lib/feedback";
import { SITE, sendPlain } from "@/lib/alerts";
import { paidNotes, payBounty } from "@/lib/players";
import { fixedReply, ideaReply, replyEmail } from "@/lib/replyEmail";
import { type BountyKind, REPLY_BANNERS, REPLY_MAX } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const [{ items, ...counts }, paid] = await Promise.all([feedbackDb().list(200), paidNotes()]);
  return json({ ...counts, items: items.map(({ device: _d, ...f }) => ({ ...f, bounty: paid.has(f.id) })) });
}

const sending = new Set<number>();

/** Emails an answer to the address the player left, or just returns it when `preview` is set. A "Bug squashed!" or "Your idea is live!" answer also pays the player. */
async function reply(id: number, r: { subject?: unknown; message?: unknown; banner?: unknown; preview?: unknown }) {
  const f = await feedbackDb().get(id);
  if (!f) return bad("That note is gone.", 404);
  if (!f.email) return bad("They didn't leave an email address.");
  const subject = typeof r.subject === "string" ? r.subject.replace(/\s+/g, " ").trim().slice(0, 150) : "";
  const message = typeof r.message === "string" ? r.message.replace(/\r\n?/g, "\n").trim() : "";
  const banner = REPLY_BANNERS.find((b) => b.id === r.banner)?.id ?? "thanks";
  if (!subject || !message) return bad("Write a subject and a message first.");
  if (message.length > REPLY_MAX) return bad(`Keep the message under ${REPLY_MAX} characters.`);
  const mail = replyEmail(f, { subject, message, banner }, SITE);
  if (r.preview) return json({ to: f.email, ...mail });

  if (sending.has(id)) return bad("That reply is already on its way.", 409);
  sending.add(id);
  try {
    // Paid first, because the email promises it.
    if (banner !== "thanks") await payBounty(id, f.device, banner === "idea" ? "idea" : "bug");
    const sent = await sendPlain(f.email, mail.subject, mail.html, mail.text).catch((e) => {
      console.error("[feedback] reply", e);
      return false;
    });
    if (!sent) return bad("The email didn't go out. Try again in a minute.", 502);
    // It's already in their inbox, so a failed save must not look like a failed send.
    await feedbackDb().setReplied(id, message).catch((e) => console.error("[feedback] save reply", e));
  } finally {
    sending.delete(id);
  }
  return json({ ok: true });
}

/** The bug is fixed, or the idea is live: pay the player, and email them unless they left no address or already got an answer. */
async function shipped(id: number, kind: BountyKind) {
  const f = await feedbackDb().get(id);
  if (!f) return bad("That note is gone.", 404);
  const first = await payBounty(id, f.device, kind);
  if (first && f.email && !f.repliedAt) return reply(id, kind === "idea" ? ideaReply() : fixedReply());
  await feedbackDb().setDone(id, true);
  return json({ ok: true });
}

/** {id, fixed: true} or {id, idea: true} pays the player and sends the ready-made answer; {id, done} files a note away or reopens it; {id, remove: true} deletes it; {id, reply} answers it by email. */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const body = (await req.json().catch(() => null)) as { id?: number; done?: boolean; remove?: boolean; fixed?: boolean; idea?: boolean; reply?: Record<string, unknown> } | null;
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id < 1) return bad("Bad id");
  if (body?.reply) return reply(id, body.reply);
  if (body?.fixed) return shipped(id, "bug");
  if (body?.idea) return shipped(id, "idea");
  if (body?.remove) await feedbackDb().remove(id);
  else await feedbackDb().setDone(id, Boolean(body?.done));
  return json({ ok: true });
}
