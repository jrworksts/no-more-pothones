import { analytics } from "@/lib/analytics";
import { bad, isAdmin, json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  const days = Math.min(90, Math.max(1, Number(new URL(req.url).searchParams.get("days")) || 30));
  return json(await analytics().summary(days));
}
