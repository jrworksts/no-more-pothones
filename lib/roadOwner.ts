import "server-only";
import { getStore } from "./store";
import type { PotholeSource, RoadOwner } from "./types";

/**
 * Who maintains the road under a pothole.
 *  1. TxDOT Roadway Inventory: state routes (SH, US, IH, FM, Loops, Park Roads...) = TxDOT,
 *     CS = city street, CR = county road.
 *  2. City of Corpus Christi "StreetCityMaintenance" layer = city-maintained street.
 *  3. OpenStreetMap: parking aisles, driveways and private-access roads = private.
 *  Anything else stays "unknown" rather than guessing.
 */

const UA = "NoMorePotholes/1.0 (+https://nomorepotholescc.com)";
const TXDOT = "https://services.arcgis.com/KTcxiTD9dsQw4r7Z/arcgis/rest/services/TxDOT_Roadways/FeatureServer/0";
const CITY = "https://services.arcgis.com/0J4ZNc4NaTguvRy0/arcgis/rest/services/OpenData/FeatureServer/23";
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

const STATE = new Set(["IH", "US", "SH", "FM", "RM", "SL", "SS", "BU", "BI", "BS", "BF", "PR", "PA", "UA", "UP", "RE", "SA"]);
const PREFIX_NAME: Record<string, string> = { IH: "I-", US: "US ", SH: "SH ", FM: "FM ", SL: "Loop ", SS: "Spur ", PR: "Park Rd ", BU: "Bus. US ", BI: "Bus. I-", BS: "Bus. SH " };

const NEAR = 25; // meters: close enough to trust the nearest road
const FAR = 120; // meters: only if the road name also matches

type Hit = { name: string; prefix?: string; num?: string; d: number };

function segDist(lat: number, lng: number, path: number[][]) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110574;
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const ax = (path[i - 1][0] - lng) * kx, ay = (path[i - 1][1] - lat) * ky;
    const bx = (path[i][0] - lng) * kx, by = (path[i][1] - lat) * ky;
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

async function arcgisNear(url: string, lat: number, lng: number, fields: string) {
  const q =
    `${url}/query?f=json&geometry=${lng},${lat}&geometryType=esriGeometryPoint&inSR=4326&outSR=4326` +
    `&distance=${FAR}&units=esriSRUnit_Meter&outFields=${fields}&returnGeometry=true`;
  const res = await fetch(q, { headers: { "User-Agent": UA }, cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`arcgis ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`arcgis ${j.error.message}`);
  return (j.features || []).map((f: { attributes: Record<string, string>; geometry?: { paths?: number[][][] } }) => ({
    a: f.attributes,
    d: Math.min(...(f.geometry?.paths || []).map((p) => segDist(lat, lng, p))),
  })) as { a: Record<string, string>; d: number }[];
}

const SUFFIX = /\b(ST|STREET|DR|DRIVE|RD|ROAD|AVE|AVENUE|LN|LANE|BLVD|BOULEVARD|PKWY|PARKWAY|CT|COURT|CIR|CIRCLE|PL|PLACE|WAY|HWY|HIGHWAY|TRL|TRAIL|N|S|E|W|NORTH|SOUTH|EAST|WEST)\b/g;
const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
function sameRoad(a: string, b: string) {
  const x = key(a), y = key(b);
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

/** Nearest hit, or a farther one only when its name matches the pothole's street. */
function pick(hits: Hit[], street: string) {
  const sorted = hits.filter((h) => Number.isFinite(h.d)).sort((a, b) => a.d - b.d);
  return sorted.find((h) => h.d <= NEAR) ?? sorted.find((h) => street && sameRoad(h.name, street)) ?? null;
}

async function osmPrivate(lat: number, lng: number): Promise<boolean | null> {
  const q = `[out:json][timeout:10];(way(around:${NEAR},${lat},${lng})[highway];way(around:5,${lat},${lng})[amenity=parking];);out tags;`;
  let ways: { tags: Record<string, string> }[] | null = null;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(q),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      ways = (await res.json()).elements || [];
      break;
    } catch {}
  }
  // Both mirrors down: don't guess "unknown" forever, try again on the next run.
  if (!ways) throw new Error("overpass unavailable");
  if (!ways.length) return null;
  const isPrivate = (t: Record<string, string>) =>
    t.amenity === "parking" ||
    ["private", "customers", "destination", "delivery"].includes(t.access) ||
    (t.highway === "service" && ["parking_aisle", "driveway", "drive-through"].includes(t.service));
  const publicRoad = ways.some((w) => w.tags.highway && w.tags.highway !== "service" && !isPrivate(w.tags));
  if (publicRoad) return false;
  return ways.some((w) => isPrivate(w.tags)) ? true : null;
}

export async function lookupRoadOwner(lat: number, lng: number, street: string, source?: PotholeSource) {
  const [tx, city] = await Promise.all([
    arcgisNear(TXDOT, lat, lng, "RTE_PRFX,RTE_NBR,MAP_LBL"),
    arcgisNear(CITY, lat, lng, "STREET"),
  ]);
  const txHit = pick(
    tx.map((f) => ({ name: f.a.MAP_LBL || "", prefix: f.a.RTE_PRFX, num: String(f.a.RTE_NBR ?? "").replace(/^0+/, ""), d: f.d })),
    street,
  );
  const cityHit = pick(city.map((f) => ({ name: f.a.STREET || "", d: f.d })), street);
  const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

  // A state route wins only when it is the closest road (frontage roads sit next to city streets).
  if (txHit && txHit.prefix && STATE.has(txHit.prefix) && (!cityHit || txHit.d <= cityHit.d + 5)) {
    const name = PREFIX_NAME[txHit.prefix] && txHit.num ? `${PREFIX_NAME[txHit.prefix]}${txHit.num}` : title(txHit.name);
    return { owner: "txdot" as RoadOwner, name };
  }
  if (source === "city" || cityHit || txHit?.prefix === "CS") {
    return { owner: "city" as RoadOwner, name: title(cityHit?.name || txHit?.name || street) };
  }
  if (txHit?.prefix === "CR") return { owner: "county" as RoadOwner, name: title(txHit.name) };
  const priv = await osmPrivate(lat, lng);
  if (priv) return { owner: "private" as RoadOwner, name: "" };
  return { owner: "unknown" as RoadOwner, name: "" };
}

let running = false;
/** Tags potholes that haven't been looked up yet. Safe to call often. */
export async function tagRoadOwners(limit = 200) {
  if (running) return 0;
  running = true;
  let n = 0;
  let failed = 0;
  try {
    const store = getStore();
    for (const p of await store.untagged(limit)) {
      try {
        const r = await lookupRoadOwner(p.lat, p.lng, p.street, p.source);
        await store.setRoadOwner(p.id, r.owner, r.name);
        n++;
        failed = 0;
      } catch (e) {
        console.error("[road-owner]", p.id, (e as Error).message);
        if (++failed >= 3) break; // the map services look down: try again next run
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  } finally {
    running = false;
  }
  if (n) console.log(`[road-owner] tagged ${n}`);
  return n;
}
