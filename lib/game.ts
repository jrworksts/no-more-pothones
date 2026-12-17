"use client";

import { NEIGHBORHOODS, PotholeSummary, STALE_DAYS, distanceMeters, needsVerification } from "./types";

/* ------------------------------------------------------------------
 * Player progress. Kept on this device for now (no sign-in); the server
 * already enforces one confirmation per device per pothole, which is what
 * keeps the XP honest until accounts arrive.
 * ------------------------------------------------------------------ */

export const XP = { verify: 50, report: 100, photo: 75, repair: 150 } as const;
export type XpAction = keyof typeof XP;

export const RANKS = [
  { name: "Rookie", xp: 0 },
  { name: "Street Scout", xp: 200 },
  { name: "Neighborhood Guardian", xp: 600 },
  { name: "Road Ranger", xp: 1500 },
  { name: "District Captain", xp: 3500 },
  { name: "Corpus Legend", xp: 8000 },
];

export interface Player {
  xp: number;
  /** Potholes this device has already checked, so "next check" moves on. */
  checked: number[];
  neighborhood: string | null;
  /** Local dates (YYYY-MM-DD) with at least one contribution, newest last. */
  days: string[];
  actions: number;
}

const KEY = "nmp_player";
const today = () => new Date().toLocaleDateString("en-CA");

export function loadPlayer(): Player {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (p && typeof p.xp === "number")
      return { xp: p.xp, checked: p.checked || [], neighborhood: p.neighborhood ?? null, days: p.days || [], actions: p.actions || 0 };
  } catch {}
  return { xp: 0, checked: [], neighborhood: null, days: [], actions: 0 };
}

export function savePlayer(p: Player) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
}

export function award(p: Player, action: XpAction): Player {
  const d = today();
  const days = p.days.includes(d) ? p.days : [...p.days, d].slice(-60);
  return { ...p, xp: p.xp + XP[action], days, actions: p.actions + 1 };
}

export function markChecked(p: Player, id: number): Player {
  return p.checked.includes(id) ? p : { ...p, checked: [...p.checked, id].slice(-500) };
}

/** Consecutive days with a contribution, counting today or yesterday as the latest. */
export function streak(p: Player) {
  const set = new Set(p.days);
  const day = new Date();
  if (!set.has(today())) day.setDate(day.getDate() - 1);
  let n = 0;
  while (set.has(day.toLocaleDateString("en-CA"))) {
    n++;
    day.setDate(day.getDate() - 1);
  }
  return n;
}

export function rankOf(xp: number) {
  let i = 0;
  while (i + 1 < RANKS.length && xp >= RANKS[i + 1].xp) i++;
  const cur = RANKS[i];
  const next = RANKS[i + 1];
  return {
    level: i + 1,
    name: cur.name,
    next: next?.name ?? null,
    progress: next ? (xp - cur.xp) / (next.xp - cur.xp) : 1,
    toNext: next ? next.xp - xp : 0,
  };
}

/* ------------------------------------------------------------------
 * Map beacons
 * ------------------------------------------------------------------ */

export type BeaconKind = "check" | "reported" | "hazard" | "scheduled" | "fixed";

export const BEACON: Record<BeaconKind, { label: string; hex: string; rgb: [number, number, number] }> = {
  check: { label: "Needs a check", hex: "#CE8AFF", rgb: [206, 138, 255] },
  reported: { label: "Reported", hex: "#FF7800", rgb: [255, 120, 0] },
  hazard: { label: "Confirmed hazard", hex: "#FF4D4D", rgb: [255, 77, 77] },
  scheduled: { label: "Repair scheduled", hex: "#4DA3FF", rgb: [77, 163, 255] },
  fixed: { label: "Fixed", hex: "#76F2B2", rgb: [118, 242, 178] },
};

export function beaconOf(p: PotholeSummary): BeaconKind {
  if (p.status === "repaired") return "fixed";
  if (p.status === "scheduled") return "scheduled";
  if (needsVerification(p)) return "check";
  if (p.status === "verified") return "hazard";
  return "reported";
}

/* ------------------------------------------------------------------
 * Neighborhood "Street Wars"
 * ------------------------------------------------------------------ */

export interface Crew {
  name: string;
  total: number;
  checked: number;
  fixed: number;
  pct: number;
}

/** Fixed, or a neighbor has confirmed it within the last STALE_DAYS (a report's own creation doesn't count). */
export function recentlyChecked(p: PotholeSummary, now = Date.now()) {
  if (p.status === "repaired") return true;
  const last = new Date(p.lastConfirmedAt).getTime();
  const created = new Date(p.createdAt).getTime();
  return now - last < STALE_DAYS * 86400000 && (last - created > 60000 || !needsVerification(p, now));
}

/** Share of each neighborhood's potholes that are up to date (recently checked or fixed). */
export function crews(potholes: PotholeSummary[]): Crew[] {
  const by = new Map<string, Crew>(NEIGHBORHOODS.map((n) => [n.name, { name: n.name, total: 0, checked: 0, fixed: 0, pct: 0 }]));
  for (const p of potholes) {
    const c = by.get(p.neighborhood);
    if (!c) continue;
    c.total++;
    if (recentlyChecked(p)) c.checked++;
    if (p.status === "repaired") c.fixed++;
  }
  return [...by.values()]
    .map((c) => ({ ...c, pct: c.total ? c.checked / c.total : 0 }))
    .sort((a, b) => b.pct - a.pct || b.checked - a.checked || b.total - a.total);
}

/** The next pothole to check: in the player's neighborhood if set, nearest to a point if given. */
export function nextCheck(
  potholes: PotholeSummary[],
  neighborhood: string | null,
  near?: { lat: number; lng: number },
  skip: number[] = [],
) {
  const done = new Set(skip);
  let list = potholes.filter((p) => needsVerification(p) && !done.has(p.id));
  // Prefer ones nobody has looked at recently.
  const fresh = list.filter((p) => !recentlyChecked(p));
  if (fresh.length) list = fresh;
  if (neighborhood) {
    const mine = list.filter((p) => p.neighborhood === neighborhood);
    if (mine.length) list = mine;
  }
  if (!list.length) return null;
  if (near) return list.reduce((a, b) => (distanceMeters(near.lat, near.lng, a.lat, a.lng) <= distanceMeters(near.lat, near.lng, b.lat, b.lng) ? a : b));
  return list[0];
}
