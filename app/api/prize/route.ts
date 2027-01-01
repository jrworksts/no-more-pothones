import { getStore } from "@/lib/store";
import { bad, clientIp, deviceId, json, rateLimited, withDevice } from "@/lib/http";
import { PRIZE, prizeDb, type Claim } from "@/lib/prize";
import { prizeEmail } from "@/lib/prizeEmail";
import { SITE, sendOwner, sendPlain } from "@/lib/alerts";

export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

/** Live counter, plus whether this device already claimed. */
export async function GET() {
  const device = await deviceId();
  const db = prizeDb();
  const [count, mine] = await Promise.all([db.count(), device.isNew ? null : db.byDevice(device.id)]);
  return json({ name: PRIZE.name, limit: PRIZE.limit, left: Math.max(0, PRIZE.limit - count), open: PRIZE.open, claimed: Boolean(mine), code: mine?.code || "" });
}

export async function POST(req: Request) {
  if (!PRIZE.open) return bad("The prize isn't running right now.", 403);
  if (await rateLimited("prize", 5, 60 * 60 * 1000)) return bad("Too many tries. Try again later.", 429);
  const body = (await req.json().catch(() => null)) as { email?: string; name?: string } | null;
  const email = String(body?.email || "").trim().toLowerCase();
  const name = String(body?.name || "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 60);
  if (!EMAIL.test(email) || email.length > 254) return bad("Enter a real email so we can send your code.");
  const device = await deviceId();
  if (device.isNew) return bad("Finish the starter missions first.", 403);

  // The missions must really be done on this device: a vote, a check on someone else's pothole, and a pothole or photo added.
  const p = await getStore().deviceProgress(device.id);
  if (!p.votes || !p.checks || !p.adds) return bad("Finish the starter missions first: vote, check a pothole, and add one.", 403);

  const res = await prizeDb().claim({ email, name, device: device.id, ip: await clientIp(), code: PRIZE.code }, PRIZE.limit, 2);
  if (!res.ok) {
    const msg = {
      gone: `All ${PRIZE.limit} gift codes have been claimed. You still keep your Founding Scout badge.`,
      email: "That email already claimed a prize.",
      device: "This phone already claimed a prize.",
      ip: "Gift codes are limited to two per household.",
    }[res.reason];
    return bad(msg, res.reason === "gone" ? 410 : 409);
  }
  const { claim, place } = res;
  const left = Math.max(0, PRIZE.limit - place);
  // Don't hold up the win screen for the mail server: it shows the code too.
  void deliver(claim, place, left);
  console.log(`[prize] claim #${place} id=${claim.id}`);
  return withDevice(json({ ok: true, place, left, code: claim.code }), device);
}

/** Emails the winner their code, marks it sent, then tells the owner how it went. */
async function deliver(claim: Claim, place: number, left: number) {
  const mail = prizeEmail(PRIZE, claim.code, claim.name, place, SITE);
  let sent = false;
  try {
    sent = await sendPlain(claim.email, mail.subject, mail.html, mail.text);
    if (sent) await prizeDb().setSent(claim.id, true);
  } catch (e) {
    console.error("[prize] player email", e);
  }
  const who = `${claim.name || "A player"} (${claim.email})`;
  const status = sent ? "Their code was emailed automatically. Nothing for you to do." : `The email with their code didn't go out. Try "Send code" at ${SITE}/admin.`;
  const text = `${who} claimed ${PRIZE.name} #${place} of ${PRIZE.limit}. ${status} ${left} left.`;
  await sendOwner(`${sent ? "" : "Action needed: "}Gift code #${place} claimed: ${claim.email}`, `<p style="font-family:system-ui,sans-serif">${escapeHtml(text)}</p>`, text).catch((e) => console.error("[prize] owner email", e));
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
