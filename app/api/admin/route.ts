import { bad, isAdmin, json } from "@/lib/http";

/** Lets the admin page check a token before showing the queue. */
export async function GET(req: Request) {
  return isAdmin(req) ? json({ ok: true }) : bad("Unauthorized", 401);
}
