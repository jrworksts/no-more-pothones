import { getStore } from "@/lib/store";
import { bad, clientIp, deviceId, json, rateLimited, withDevice } from "@/lib/http";
import { PRIZE, prizeDb } from "@/lib/prize";
import { SITE, sendOwner, sendPlain } from "@/lib/alerts";

export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

/** Live counter, plus whether this device already claimed. */
export async function GET() {
  const device = await deviceId();
  const db = prizeDb();
  const [count, mine] = await Promise.all([db.count(), device.isNew ? null : db.byDevice(device.id)]);
  return json({ name: PRIZE.name, limit: PRIZE.limit, left: Math.max(0, PRIZE.limit - count), open: PRIZE.open, claimed: Boolean(mine) });
}

export async function POST(req: Request) {
  if (!PRIZE.open) return bad("The prize isn't running right now.", 403);
  if (await rateLimited("prize", 5, 60 * 60 * 1000)) return bad("Too many tries. Try again later.", 429);
  const body = (await req.json().catch(() => null)) as { email?: string; name?: string } | null;
  const email = String(body?.email || "").trim().toLowerCase();
  const name = String(body?.name || "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 60);
  if (!EMAIL.test(email) || email.length > 254) return bad("Enter a real email so we can send your card.");
  const device = await deviceId();
  if (device.isNew) return bad("Finish the starter missions first.", 403);

  // The missions must really be done on this device: a vote, a check on someone else's pothole, and a pothole or photo added.
  const p = await getStore().deviceProgress(device.id);
  if (!p.votes || !p.checks || !p.adds) return bad("Finish the starter missions first: vote, check a pothole, and add one.", 403);

  const res = await prizeDb().claim({ email, name, device: device.id, ip: await clientIp() }, PRIZE.limit, 2);
  if (!res.ok) {
    const msg = {
      gone: `All ${PRIZE.limit} gift cards have been claimed. You still keep your Founding Scout badge.`,
      email: "That email already claimed a gift card.",
      device: "This phone already claimed a gift card.",
      ip: "Gift cards are limited to two per household.",
    }[res.reason];
    return bad(msg, res.reason === "gone" ? 410 : 409);
  }
  const { claim, place } = res;
  const left = Math.max(0, PRIZE.limit - place);
  void sendOwner(
    `Gift card #${place} claimed: ${email}`,
    `<div style="font-family:system-ui,sans-serif"><p><b>${escapeHtml(name || "A player")}</b> (${escapeHtml(email)}) finished the starter missions and claimed gift card #${place} of ${PRIZE.limit}.</p><p>Send them their ${escapeHtml(PRIZE.name)}, then mark it sent in <a href="${SITE}/admin">/admin</a>. ${left} left.</p></div>`,
    `${name || "A player"} (${email}) claimed gift card #${place} of ${PRIZE.limit}. Send it, then mark it sent at ${SITE}/admin. ${left} left.`,
  ).catch((e) => console.error("[prize] owner email", e));
  void sendPlain(
    email,
    `You won a ${PRIZE.name}`,
    `<div style="font-family:system-ui,sans-serif"><p>Nice work${name ? `, ${escapeHtml(name)}` : ""}! You finished the No More Potholes starter missions and you're Founding Scout #${place} of ${PRIZE.limit}.</p><p>Your ${escapeHtml(PRIZE.name)} is on its way to this email. Keep hunting potholes at <a href="${SITE}">${SITE.replace(/^https?:\/\//, "")}</a>.</p></div>`,
    `Nice work! You're Founding Scout #${place} of ${PRIZE.limit}. Your ${PRIZE.name} is on its way to this email. ${SITE}`,
  ).catch((e) => console.error("[prize] player email", e));
  console.log(`[prize] claim #${place} id=${claim.id}`);
  return withDevice(json({ ok: true, place, left, name: PRIZE.name }), device);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
