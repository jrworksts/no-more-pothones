import type { PotholeSummary } from "./types";

/**
 * Fix-first score. Neighbor votes drive it; severity, community verification,
 * photos and time left open break ties so a fresh unvoted report can't jump a
 * pothole people have been asking about for weeks.
 */
export function priorityScore(p: PotholeSummary, now = Date.now()): number {
  const sev = p.proSeverity ?? (p.source === "city" ? 5 : p.severity);
  const days = Math.max(0, (now - new Date(p.createdAt).getTime()) / 86400000);
  return (
    p.votes * 10 +
    sev * 2 +
    (p.status === "verified" ? 10 : 0) +
    (p.photoCount > 0 ? 3 : 0) +
    Math.min(days, 60) * 0.25
  );
}

/** Still waiting on a repair crew: not fixed and not already scheduled. */
export const inLine = (p: PotholeSummary) => p.status !== "repaired" && p.status !== "scheduled";

export function byPriority<T extends PotholeSummary>(list: T[], now = Date.now()): T[] {
  return [...list].sort((a, b) => priorityScore(b, now) - priorityScore(a, now) || a.id - b.id);
}

/** Rank (1 = fix first) of every pothole still in line that neighbors have voted for. Unvoted = unranked. */
export function priorityRanks(list: PotholeSummary[]): Map<number, number> {
  const ranks = new Map<number, number>();
  byPriority(list.filter((p) => inLine(p) && p.votes > 0)).forEach((p, i) => ranks.set(p.id, i + 1));
  return ranks;
}
