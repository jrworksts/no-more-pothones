import { adminProblem, bad, isAdmin, json } from "@/lib/http";
import { lastSync } from "@/lib/citySync";

/** Lets the admin page check a token, and shows the last city feed sync. */
export async function GET(req: Request) {
  const problem = adminProblem();
  if (problem) return bad(problem, 503);
  return isAdmin(req) ? json({ ok: true, lastSync: lastSync() }) : bad("Unauthorized", 401);
}
