/** Runs once when the server starts: city work-order sync email alerts for followed potholes, and thank-yous for fixed bugs. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.CITY_SYNC !== "off") {
    const { syncCityWorkOrders } = await import("./lib/citySync");
    const hours = Number(process.env.CITY_SYNC_HOURS) || 6;
    setTimeout(() => syncCityWorkOrders(), 20_000);
    setInterval(() => syncCityWorkOrders(), hours * 3600_000);
  }
  if (process.env.ROAD_OWNER !== "off") {
    const { tagRoadOwners } = await import("./lib/roadOwner");
    const run = () => tagRoadOwners().catch((e) => console.error("[road-owner]", e));
    setTimeout(run, 30_000);
    setInterval(run, 10 * 60_000);
  }
  if (process.env.PUSH !== "off") {
    const { runPush } = await import("./lib/push");
    const run = () => runPush().catch((e) => console.error("[push]", e));
    setTimeout(run, 90_000);
    setInterval(run, 10 * 60_000);
  }
  if (process.env.PHOTO_CHECK !== "off" && process.env.ANTHROPIC_API_KEY) {
    const { checkBacklog } = await import("./lib/photoCheck");
    const run = () => checkBacklog().catch((e) => console.error("[photo-check]", e));
    setTimeout(run, 45_000);
    setInterval(run, 15 * 60_000);
  }
  if (process.env.DATABASE_URL) {
    const { announceFixes } = await import("./lib/shippedFixes");
    // Wait until this version has taken over from the old one, so the fix is really live.
    setTimeout(() => announceFixes(), (Number(process.env.FIXES_DELAY_SECONDS) || 180) * 1000);
  }
  if (process.env.ALERTS !== "off") {
    const { runAlerts } = await import("./lib/alerts");
    const run = () => runAlerts().catch((e) => console.error("[alerts]", e));
    setTimeout(run, 60_000);
    setInterval(run, (Number(process.env.ALERTS_MINUTES) || 10) * 60_000);
  }
}
