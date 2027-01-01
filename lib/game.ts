"use client";

import { NEIGHBORHOODS, PotholeSummary, STALE_DAYS, distanceMeters, isFixCheck, needsVerification } from "./types";
import { XP } from "./xp";

/* ------------------------------------------------------------------
 * Player progress. Kept on this device (no sign-in) for levels, streaks
 * and badges. The leaderboard doesn't trust it: the server scores players
 * from what their devices really did (lib/leaderboard.ts).
 * ------------------------------------------------------------------ */

export { XP };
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
  /** Potholes this device marked fixed, so "Is it fixed?" missions move on while others confirm. */
  fixMarked?: number[];
  /** Potholes this device follows, with what they looked like when last seen. */
  follows: Record<string, Snapshot>;
  neighborhood: string | null;
  /** Local dates (YYYY-MM-DD) with at least one contribution, newest last. */
  days: string[];
  actions: number;
  /** Starter missions finished on this device (keys of STARTER). */
  starter: StarterKey[];
  /** Starter missions the player chose to skip (no XP, can still do them later). */
  skipped?: StarterKey[];
  badges: string[];
  /** Private key that joins this player's other devices to the same leaderboard score. */
  linkKey?: string;
}

/* Starter missions: the first things a new player does, in order. */
export type StarterKey = "vote" | "check" | "install" | "report";
type Starter = { key: StarterKey; title: string; steps: string[]; xp: number };
const ALL_STARTERS: Starter[] = [
  {
    key: "vote",
    title: "Vote for a pothole you want to see fixed first",
    steps: ["Find a pothole on the map", "Click it to open up the details", "Hit the Vote button"],
    xp: XP.vote,
  },
  {
    key: "check",
    title: "Confirm a pothole you've driven past",
    steps: ["Find a purple pothole you've seen this week", "Click it to open up the details", "Tell us if it's still there"],
    xp: XP.verify,
  },
  {
    // Phones only. The card's button opens the phone's install prompt or a picture guide.
    key: "install",
    title: "Add Potholes to your home screen",
    steps: [],
    xp: XP.install,
  },
  {
    key: "report",
    title: "Add a pothole",
    steps: ["Find a pothole you want fixed", "Park somewhere safe", "Press Report pothole below"],
    xp: XP.report,
  },
];
/** The starter missions for this device (computers skip the home screen one). */
export let STARTER: Starter[] = ALL_STARTERS.filter((m) => m.key !== "install");
export function setStarterDevice(phone: boolean) {
  STARTER = phone ? ALL_STARTERS : ALL_STARTERS.filter((m) => m.key !== "install");
}
export const FOUNDING_SCOUT = "founding-scout";
export const BUG_HUNTER = "bug-hunter";
export const GAME_CHANGER = "game-changer";
/** Pays out bug bounties and idea bonuses this device hasn't celebrated yet. Each is remembered as a badge, so it pays once. */
export const newBounties = (p: Player, ids: number[]) => ids.filter((id) => !p.badges.includes(`bounty-${id}`));
export function collectBounties(p: Player, ids: number[], badge = BUG_HUNTER): Player {
  const fresh = newBounties(p, ids);
  if (!fresh.length) return p;
  const badges = [...new Set([...p.badges, badge, ...fresh.map((id) => `bounty-${id}`)])];
  return { ...p, xp: p.xp + XP.bounty * fresh.length, badges };
}
export const nextStarter = (p: Player) => STARTER.find((m) => !p.starter.includes(m.key) && !(p.skipped || []).includes(m.key)) ?? null;
export function finishStarter(p: Player, key: StarterKey): Player {
  if (p.starter.includes(key)) return p;
  const starter = [...p.starter, key];
  const all = STARTER.every((m) => starter.includes(m.key));
  const badges = all && !p.badges.includes(FOUNDING_SCOUT) ? [...p.badges, FOUNDING_SCOUT] : p.badges;
  return { ...p, starter, badges };
}
export const skipStarter = (p: Player, key: StarterKey): Player =>
  (p.skipped || []).includes(key) ? p : { ...p, skipped: [...(p.skipped || []), key] };

const KEY = "nmp_player";
export const newPlayer = (): Player => ({ xp: 0, checked: [], follows: {}, neighborhood: null, days: [], actions: 0, starter: [], badges: [] });
const today = () => new Date().toLocaleDateString("en-CA");

export function loadPlayer(): Player {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (p && typeof p.xp === "number")
      return {
        xp: p.xp,
        checked: p.checked || [],
        fixMarked: Array.isArray(p.fixMarked) ? p.fixMarked : [],
        follows: p.follows || {},
        neighborhood: p.neighborhood ?? null,
        days: p.days || [],
        actions: p.actions || 0,
        starter: Array.isArray(p.starter) ? p.starter : [],
        skipped: Array.isArray(p.skipped) ? p.skipped : [],
        badges: Array.isArray(p.badges) ? p.badges : [],
        linkKey: typeof p.linkKey === "string" ? p.linkKey : undefined,
      };
  } catch {}
  return newPlayer();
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

export const markFixed = (p: Player, id: number): Player =>
  p.fixMarked?.includes(id) ? p : { ...p, fixMarked: [...(p.fixMarked || []), id].slice(-500) };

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

/** Streak milestones: hit them once for a bonus. */
export const STREAK_BONUS: { days: number; xp: number }[] = [
  { days: 3, xp: 50 },
  { days: 7, xp: 150 },
  { days: 30, xp: 500 },
];
export const nextStreakGoal = (n: number) => STREAK_BONUS.find((b) => b.days > n) ?? null;
export const playedToday = (p: Player) => p.days.includes(today());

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

export type BeaconKind = "fixcheck" | "check" | "reported" | "hazard" | "scheduled" | "fixed";

export const BEACON: Record<BeaconKind, { label: string; hex: string; rgb: [number, number, number] }> = {
  fixcheck: { label: "Is it fixed?", hex: "#FFD84D", rgb: [255, 216, 77] },
  check: { label: "Needs a check", hex: "#CE8AFF", rgb: [206, 138, 255] },
  reported: { label: "Reported", hex: "#FF7800", rgb: [255, 120, 0] },
  hazard: { label: "Confirmed hazard", hex: "#FF4D4D", rgb: [255, 77, 77] },
  scheduled: { label: "Repair scheduled", hex: "#4DA3FF", rgb: [77, 163, 255] },
  fixed: { label: "Fixed", hex: "#76F2B2", rgb: [118, 242, 178] },
};

export function beaconOf(p: PotholeSummary): BeaconKind {
  if (p.status === "repaired") return "fixed";
  if (isFixCheck(p)) return "fixcheck";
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
  /** Crew XP: effort residents control (checks, finds, photos, votes), never repairs. */
  xp: number;
  checks: number;
  finds: number;
  photos: number;
}

/** Fixed, or a neighbor has confirmed it within the last STALE_DAYS (a report's own creation doesn't count). */
export function recentlyChecked(p: PotholeSummary, now = Date.now()) {
  if (p.status === "repaired") return true;
  const last = new Date(p.lastConfirmedAt).getTime();
  const created = new Date(p.createdAt).getTime();
  return now - last < STALE_DAYS * 86400000 && (last - created > 60000 || !needsVerification(p, now));
}

/** Share of each neighborhood's potholes that are up to date (recently checked or fixed). */
export function crews(
  potholes: PotholeSummary[],
  hoodStats: { name: string; confirmations: number }[] = [],
): Crew[] {
  const by = new Map<string, Crew>(
    NEIGHBORHOODS.map((n) => [n.name, { name: n.name, total: 0, checked: 0, fixed: 0, pct: 0, xp: 0, checks: 0, finds: 0, photos: 0 }]),
  );
  for (const p of potholes) {
    const c = by.get(p.neighborhood);
    if (!c) continue;
    c.total++;
    if (recentlyChecked(p)) c.checked++;
    if (p.status === "repaired") c.fixed++;
    if (p.source !== "city") c.finds++;
    c.photos += p.photoCount;
    c.xp += p.votes * 10;
  }
  for (const h of hoodStats) {
    const c = by.get(h.name);
    if (c) c.checks = h.confirmations;
  }
  return [...by.values()]
    .map((c) => ({
      ...c,
      pct: c.total ? c.checked / c.total : 0,
      xp: c.xp + c.checks * XP.verify + c.finds * XP.report + c.photos * XP.photo,
    }))
    .sort((a, b) => b.xp - a.xp || b.pct - a.pct || b.total - a.total);
}

/** The next "Is it fixed?" mission: nearest to a point if given, else in the player's neighborhood, most votes first. */
export function nextFix(potholes: PotholeSummary[], neighborhood: string | null, near?: { lat: number; lng: number }, skip: number[] = []) {
  const done = new Set(skip);
  let list = potholes.filter((p) => isFixCheck(p) && !done.has(p.id));
  if (!list.length) return null;
  if (near) return list.reduce((a, b) => (distanceMeters(near.lat, near.lng, a.lat, a.lng) <= distanceMeters(near.lat, near.lng, b.lat, b.lng) ? a : b));
  const mine = list.filter((p) => p.neighborhood === neighborhood);
  if (mine.length) list = mine;
  return list.reduce((a, b) => (b.votes > a.votes ? b : a));
}

/** The next pothole to check: in the player's neighborhood if set, nearest to a point if given. */
export function nextCheck(
  potholes: PotholeSummary[],
  neighborhood: string | null,
  near?: { lat: number; lng: number },
  skip: number[] = [],
) {
  const done = new Set(skip);
  let list = potholes.filter((p) => needsVerification(p) && !isFixCheck(p) && !done.has(p.id));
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

/* ------------------------------------------------------------------
 * Following potholes ("Did they fix mine?")
 * ------------------------------------------------------------------ */

export interface Snapshot {
  status: PotholeSummary["status"];
  ticketStatus: PotholeSummary["ticketStatus"];
  votes: number;
  photoCount: number;
  lastConfirmedAt: string;
}

export const snap = (p: PotholeSummary): Snapshot => ({
  status: p.status,
  ticketStatus: p.ticketStatus,
  votes: p.votes,
  photoCount: p.photoCount,
  lastConfirmedAt: p.lastConfirmedAt,
});

export function follow(pl: Player, p: PotholeSummary): Player {
  return { ...pl, follows: { ...pl.follows, [p.id]: snap(p) } };
}
export function unfollow(pl: Player, id: number): Player {
  const f = { ...pl.follows };
  delete f[id];
  return { ...pl, follows: f };
}
/** Mark every followed pothole as seen in its current state. */
export function markSeen(pl: Player, potholes: PotholeSummary[]): Player {
  const f = { ...pl.follows };
  for (const p of potholes) if (f[p.id]) f[p.id] = snap(p);
  return { ...pl, follows: f };
}

export interface FollowUpdate {
  pothole: PotholeSummary;
  lines: string[];
}

/** What changed on followed potholes since the device last looked. */
export function followUpdates(pl: Player, potholes: PotholeSummary[]): FollowUpdate[] {
  const out: FollowUpdate[] = [];
  for (const p of potholes) {
    const old = pl.follows[p.id];
    if (!old) continue;
    const lines: string[] = [];
    if (old.status !== p.status) {
      if (p.status === "repaired") lines.push("Neighbors confirmed it's fixed. One down!");
      else if (p.status === "verified") lines.push("Neighbors confirmed it's a real hazard.");
      else if (p.status === "scheduled") lines.push("A repair is scheduled.");
      else lines.push("Its status changed.");
    }
    if (old.ticketStatus !== p.ticketStatus) {
      if (p.ticketStatus === "filed") lines.push("The city has a work order for it now.");
      if (p.ticketStatus === "closed") lines.push("It came off the city's work list. Is it fixed?");
    }
    if (p.lastConfirmedAt > old.lastConfirmedAt && old.status === p.status) lines.push("A neighbor checked it again.");
    if (p.photoCount > old.photoCount) lines.push("New photo added.");
    if (p.votes > old.votes) lines.push(`${p.votes - old.votes} more neighbor${p.votes - old.votes === 1 ? "" : "s"} want it fixed.`);
    if (lines.length) out.push({ pothole: p, lines });
  }
  return out;
}

/** Potholes within a radius of a point, nearest first. */
export function nearby(potholes: PotholeSummary[], lat: number, lng: number, radius = 600) {
  return potholes
    .map((p) => ({ p, d: distanceMeters(lat, lng, p.lat, p.lng) }))
    .filter((x) => x.d <= radius)
    .sort((a, b) => a.d - b.d);
}
