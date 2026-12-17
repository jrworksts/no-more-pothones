import { bad, isAdmin, json } from "@/lib/http";
import { syncCityWorkOrders } from "@/lib/citySync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Admin: pull the city's pothole work orders right now. */
export async function POST(req: Request) {
  if (!isAdmin(req)) return bad("Unauthorized", 401);
  return json(await syncCityWorkOrders());
}
