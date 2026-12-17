/** Runs once when the server starts: keeps potholes from the city's work-order feed in sync. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.CITY_SYNC === "off") return;
  const { syncCityWorkOrders } = await import("./lib/citySync");
  const hours = Number(process.env.CITY_SYNC_HOURS) || 6;
  setTimeout(() => syncCityWorkOrders(), 20_000);
  setInterval(() => syncCityWorkOrders(), hours * 3600_000);
}
