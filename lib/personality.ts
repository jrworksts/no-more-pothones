import { isFixCheck, type PotholeSummary } from "./types";

/* ------------------------------------------------------------------
 * Pothole personalities: a stable nickname and a one-liner for every
 * pothole, picked from our own preset jokes. The jokes are only ever
 * about the pothole, never about people, businesses or neighborhoods.
 * A nickname set by an admin (p.nickname) always wins.
 * ------------------------------------------------------------------ */

const NAMES = [
  "The Rim Reaper",
  "Axle Gremlin",
  "The Hubcap Hoarder",
  "Big Splash",
  "The Alignment Thief",
  "Old Faithful",
  "The Tire Taster",
  "Crater Jr.",
  "The Suspension Tester",
  "Puddle Monster",
  "The Spine Rattler",
  "Coffee Spiller",
  "The Low-Rider's Nemesis",
  "Sir Bumps-a-Lot",
  "The Bay Junior",
  "The Strut Buster",
  "Lil' Canyon",
  "The Swallower",
  "Wobble Maker",
  "The Ankle Biter",
  "Gulf Pocket",
  "The Shock Absorber's Worst Day",
  "Mini Padre Island",
  "The Daily Jolt",
];

const LINES = [
  "Natural predator of low-profile tires.",
  "Has eaten more hubcaps than the bay.",
  "Turns every morning coffee into a lap coffee.",
  "Rated five stars by alignment shops.",
  "Fills with water, then pretends to be a puddle. Classic trick.",
  "Your suspension has been warned.",
  "Grows a little every time it rains. Ambitious.",
  "Never sleeps. Never forgets. Never fills itself.",
  "Local legend. Unwanted celebrity.",
  "Bigger than it looks. They always are.",
  "Collects tire pressure like a hobby.",
  "Has opinions about your shocks.",
];

/** Small stable hash, so a pothole keeps its name forever. */
function seed(id: number, salt: number) {
  let h = (id * 2654435761 + salt * 40503) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

export function nickname(p: Pick<PotholeSummary, "id" | "nickname">) {
  return p.nickname?.trim() || NAMES[seed(p.id, 1) % NAMES.length];
}

function daysSince(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

/** One line of attitude, with a real fact mixed in when there is one worth telling. */
export function oneLiner(p: PotholeSummary) {
  if (p.status === "repaired") return "Retired. Filled and confirmed by neighbors. Rest in pieces.";
  if (isFixCheck(p)) return "Vanished from the city's list. Filled for good, or just lying low?";
  if (p.status === "scheduled") return "Knows its days are numbered. A repair is on the calendar.";
  const base = LINES[seed(p.id, 2) % LINES.length];
  const days = daysSince(p.createdAt);
  if (p.votes >= 3) return `${base} Wanted by ${p.votes} neighbors.`;
  if (days >= 30) return `${base} On the loose for ${days} days.`;
  if (p.votes === 1) return `${base} One neighbor already wants it gone.`;
  return base;
}
