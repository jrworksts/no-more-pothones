import { NextResponse } from "next/server";
import { analytics, AnalyticsEvent, cleanSource, EVENTS } from "@/lib/analytics";
import { deviceId, rateLimited, withDevice } from "@/lib/http";

/** Counts one anonymous event (see lib/analytics.ts). Always answers 204 so it never breaks the page. */
export async function POST(req: Request) {
  const device = await deviceId();
  const res = withDevice(new NextResponse(null, { status: 204 }), device);
  if (await rateLimited("track", 120, 60_000)) return res;
  const body = await req.json().catch(() => ({}));
  const event = body?.event as AnalyticsEvent;
  if (!EVENTS.includes(event)) return res;
  await analytics()
    .record(device.id, event, cleanSource(body?.source))
    .catch((e) => console.error("analytics", e));
  return res;
}
