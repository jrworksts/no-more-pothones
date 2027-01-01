import { bad, isAdmin, json } from "@/lib/http";
import { PRIZE, prizeDb } from "@/lib/prize";
import { prizeEmail } from "@/lib/prizeEmail";
import { SITE, sendPlain } from "@/lib/alerts";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const list = await prizeDb().list();
  return json({ name: PRIZE.name, limit: PRIZE.limit, claims: list.map(({ device: _d, ip: _i, ...c }) => c) });
}

/** {id, sent} marks a prize sent; {id, resend: true} emails the code again; {id, remove: true} frees the slot (e.g. a test claim). */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const body = (await req.json().catch(() => null)) as { id?: number; sent?: boolean; resend?: boolean; remove?: boolean } | null;
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id < 1) return bad("Bad id");
  if (body?.resend) {
    const c = await prizeDb().get(id);
    if (!c?.code) return bad("That claim is from before the gift code, so there's no code to send.");
    const mail = prizeEmail(PRIZE, c.code, c.name, null, SITE);
    const sent = await sendPlain(c.email, mail.subject, mail.html, mail.text).catch((e) => {
      console.error("[prize] resend", e);
      return false;
    });
    if (!sent) return bad("The email didn't go out. Try again in a minute.", 502);
    await prizeDb().setSent(id, true);
  } else if (body?.remove) await prizeDb().remove(id);
  else await prizeDb().setSent(id, Boolean(body?.sent));
  return json({ ok: true });
}
