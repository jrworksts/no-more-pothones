import "server-only";
import { getStore } from "./store";
import { distanceMeters, inCity, isFixCheck } from "./types";

/**
 * The City of Corpus Christi publishes current work orders (all departments) as a public
 * ArcGIS layer on its open data portal: https://gis-corpus.opendata.arcgis.com/ ("Work Orders").
 * Each record has a work order number, a description and a GPS point, but no dates or status.
 * We pull the pothole ones so the map shows potholes the city already knows about, and attach
 * the city's work order number to matching resident reports automatically.
 *
 * When an order leaves the layer the city doesn't say why: fixed, closed or just dropped. Those
 * potholes turn into "Is it fixed?" missions for neighbors (isFixCheck in lib/types.ts).
 */
const DEFAULT_URL =
  "https://services.arcgis.com/0J4ZNc4NaTguvRy0/ArcGIS/rest/services/OpenData/FeatureServer/8";
const WHERE = "UPPER(DESCRIPTIO) LIKE 'STREET OPERATIONS%POTHOLE%' OR UPPER(DESCRIPTIO) LIKE 'POTHOLE%'";
/** A resident report this close to a city work order is treated as the same pothole. */
const MATCH_METERS = 30;
const UA = "NoMorePotholes/1.0 (+https://nomorepotholescc.com)";

export interface CityWorkOrder {
  woNum: string;
  description: string;
  lat: number;
  lng: number;
}

export interface SyncResult {
  at: string;
  feedUpdatedAt: string | null;
  inFeed: number;
  added: number;
  linked: number;
  alreadyKnown: number;
  /** Came off the city's list in this sync: now "Is it fixed?" missions. */
  dropped: number;
  error?: string;
}

const g = globalThis as unknown as { __nmpLastSync?: SyncResult; __nmpSyncing?: Promise<SyncResult> };
export const lastSync = () => g.__nmpLastSync ?? null;

async function getJson(url: string) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, cache: "no-store" });
  if (!res.ok) throw new Error(`City feed returned ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`City feed error: ${body.error.message || "unknown"}`);
  return body;
}

const feedUrl = () => process.env.CITY_WORK_ORDERS_URL || DEFAULT_URL;

/**
 * Which of these work orders are still in the city's layer under any description. An order that was
 * only reworded isn't gone, and an error here throws, so a bad answer never drops anything.
 */
async function stillListed(woNums: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const safe = woNums.filter((n) => /^[\w-]+$/.test(n));
  // Numbers we can't ask about safely are left alone.
  woNums.filter((n) => !safe.includes(n)).forEach((n) => found.add(n));
  for (let i = 0; i < safe.length; i += 50) {
    const q = new URLSearchParams({
      where: `WONUM IN (${safe.slice(i, i + 50).map((n) => `'${n}'`).join(",")})`,
      outFields: "WONUM",
      returnGeometry: "false",
      f: "json",
    });
    const page = await getJson(`${feedUrl()}/query?${q}`);
    if (!Array.isArray(page.features)) throw new Error("City feed sent an answer we can't read");
    for (const f of page.features) found.add(String(f.attributes?.WONUM || "").trim());
  }
  return found;
}

export async function fetchCityPotholes(): Promise<{ items: CityWorkOrder[]; updatedAt: string | null }> {
  const base = feedUrl();
  const meta = await getJson(`${base}?f=json`);
  const updatedAt = meta.editingInfo?.dataLastEditDate ? new Date(meta.editingInfo.dataLastEditDate).toISOString() : null;
  const items: CityWorkOrder[] = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const q = new URLSearchParams({
      where: WHERE,
      outFields: "WONUM,DESCRIPTIO",
      outSR: "4326",
      orderByFields: "OBJECTID",
      resultOffset: String(offset),
      resultRecordCount: "1000",
      f: "json",
    });
    const page = await getJson(`${base}/query?${q}`);
    for (const f of page.features || []) {
      const lat = f.geometry?.y;
      const lng = f.geometry?.x;
      const woNum = String(f.attributes?.WONUM || "").trim();
      if (!woNum || !Number.isFinite(lat) || !Number.isFinite(lng) || !inCity(lat, lng)) continue;
      items.push({ woNum, description: String(f.attributes?.DESCRIPTIO || "").trim(), lat, lng });
    }
    if (!page.exceededTransferLimit && (page.features || []).length < 1000) break;
  }
  return { items, updatedAt };
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());

/** "POTHOLE: ELK DR\n(KODIAK TO GRIZZLEY)" -> "Elk Dr (Kodiak to Grizzley)" */
function streetFromDescription(d: string) {
  const m = d.match(/^POTHOLE:\s*([\s\S]+)$/i);
  return m ? titleCase(m[1].replace(/\s+/g, " ").trim()).replace(/ To /g, " to ").slice(0, 120) : "";
}

async function reverseStreet(lat: number, lng: number) {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&lat=${lat}&lon=${lng}`,
      { headers: { "User-Agent": UA, "Accept-Language": "en" } },
    );
    const r = await res.json();
    return (r.address?.road as string) || "";
  } catch {
    return "";
  }
}

export function syncCityWorkOrders(): Promise<SyncResult> {
  // Never run two syncs at once.
  g.__nmpSyncing ??= runSync().finally(() => (g.__nmpSyncing = undefined));
  return g.__nmpSyncing;
}

async function runSync(): Promise<SyncResult> {
  const result: SyncResult = { at: new Date().toISOString(), feedUpdatedAt: null, inFeed: 0, added: 0, linked: 0, alreadyKnown: 0, dropped: 0 };
  try {
    const { items, updatedAt } = await fetchCityPotholes();
    result.feedUpdatedAt = updatedAt;
    result.inFeed = items.length;
    const store = getStore();
    const listed = new Set(items.map((i) => i.woNum));
    const orders = await store.cityOrders();
    // Off the list: ask neighbors if it's fixed. An empty feed is an outage, not a clean city.
    const missing = items.length ? orders.filter((o) => o.feed === "listed" && !listed.has(o.ticketNumber)) : [];
    if (missing.length) {
      const still = await stillListed(missing.map((o) => o.ticketNumber));
      for (const o of missing) {
        if (still.has(o.ticketNumber)) continue;
        await store.adminUpdate(o.id, { ticketStatus: "closed", cityFeed: "dropped" });
        result.dropped++;
      }
    }
    // Seen on the list: remember that, and reopen the ones that came back.
    for (const o of orders) {
      if (!listed.has(o.ticketNumber)) continue;
      if (o.feed === "dropped") await store.adminUpdate(o.id, { ticketStatus: "filed", cityFeed: "listed" });
      else if (o.feed === "") await store.adminUpdate(o.id, { cityFeed: "listed" });
    }
    const existing = await store.list();
    const known = new Set(existing.map((p) => p.ticketNumber).filter(Boolean));

    for (const wo of items) {
      if (known.has(wo.woNum)) {
        result.alreadyKnown++;
        continue;
      }
      // A resident already reported it but nobody had the city's number, or the city opened a new
      // order where an old one just left the list: same pothole, new number.
      const match = existing
        .filter((p) => p.status !== "repaired" && (p.ticketStatus === "not_filed" || isFixCheck(p)))
        .map((p) => ({ p, d: distanceMeters(p.lat, p.lng, wo.lat, wo.lng) }))
        .filter((x) => x.d <= MATCH_METERS)
        .sort((a, b) => a.d - b.d)[0];
      if (match) {
        await store.adminUpdate(match.p.id, { ticketNumber: wo.woNum, ticketStatus: "filed", cityFeed: "listed" });
        match.p.ticketStatus = "filed";
        match.p.ticketNumber = wo.woNum;
        result.linked++;
      } else {
        let street = streetFromDescription(wo.description);
        if (!street) {
          street = await reverseStreet(wo.lat, wo.lng);
          await new Promise((r) => setTimeout(r, 1100)); // Nominatim allows 1 request/second.
        }
        await store.create(
          {
            lat: wo.lat,
            lng: wo.lng,
            street,
            nickname: "",
            description: "Listed in the City of Corpus Christi's public work orders.",
            severity: 5,
            ticketNumber: wo.woNum,
            source: "city",
          },
          "city-feed",
        );
        result.added++;
      }
      known.add(wo.woNum);
    }
  } catch (e) {
    result.error = (e as Error).message;
    console.error("[city-sync]", result.error);
  }
  console.log("[city-sync]", JSON.stringify(result));
  g.__nmpLastSync = result;
  return result;
}
