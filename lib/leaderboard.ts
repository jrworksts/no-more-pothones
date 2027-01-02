import { XP } from "./xp";

/* ------------------------------------------------------------------
 * Pothole Warriors: the player top 10. Points are worked out on the server from what each
 * device really did (the browser's own XP is never trusted), so removing
 * a fake pothole or rejecting a photo takes its points back too.
 * ------------------------------------------------------------------ */

export type Period = "week" | "all";

/** Arcade rules: ten places. */
export const TOP = 10;

/** One thing a device did on a pothole. */
export interface Activity {
  /** "bounty" is a bug they reported that the team fixed, or an idea it built; its potholeId is the feedback note's id. */
  kind: "report" | "check" | "fixed" | "photo" | "vote" | "bounty";
  device: string;
  potholeId: number;
  /** Device that added the pothole. */
  addedBy: string;
  /** Bounties only: for an idea, not a bug. */
  idea?: boolean;
  /** Photos only: an "after" photo proves a fix. */
  after?: boolean;
  at: string;
}

export interface Score {
  points: number;
  reports: number;
  checks: number;
  photos: number;
  fixes: number;
  votes: number;
  /** Bugs they found that got fixed. */
  bugs: number;
  /** Ideas of theirs that got built. */
  ideas: number;
  /** When they last scored; the earlier player wins a tie. */
  last: number;
}

export interface LeaderRow extends Omit<Score, "last"> {
  /** Public id. Never the device id, which works like a password. */
  id: string;
  rank: number | null;
  name: string;
  props: number;
  me: boolean;
  /** This device already gave them props this week. */
  propped: boolean;
}

export interface Leaderboard {
  period: Period;
  /** When this week's race ends (ISO). */
  endsAt: string;
  total: number;
  players: LeaderRow[];
  me: (LeaderRow & { named: boolean; /** Has reported at least one pothole, which is what puts a player on the board. */ warrior: boolean; next: { name: string; gap: number } | null }) | null;
}

/** How many of each count per day, so nobody tops the board by tapping through the map from the couch. */
export const DAILY_CAP = { report: 15, photo: 15, check: 10, vote: 10 } as const;

const TZ = "America/Chicago";
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });

/** UTC time of midnight in Corpus Christi on a YYYY-MM-DD date. */
function midnight(day: string) {
  // Central time is UTC-5 or UTC-6: take whichever really lands on midnight.
  for (const h of ["05", "06"]) {
    const t = Date.parse(`${day}T${h}:00:00Z`);
    if (dayFmt.format(t) === day && dayFmt.format(t - 1) !== day) return t;
  }
  return Date.parse(`${day}T06:00:00Z`);
}

/** This week's race: Monday 12 AM to the next Monday 12 AM, Corpus Christi time. */
export function weekOf(now = Date.now()) {
  const noon = new Date(`${dayFmt.format(now)}T12:00:00Z`);
  noon.setUTCDate(noon.getUTCDate() - ((noon.getUTCDay() + 6) % 7));
  const key = noon.toISOString().slice(0, 10);
  noon.setUTCDate(noon.getUTCDate() + 7);
  return { key, start: midnight(key), end: midnight(noon.toISOString().slice(0, 10)) };
}

const empty = (): Score => ({ points: 0, reports: 0, checks: 0, photos: 0, fixes: 0, votes: 0, bugs: 0, ideas: 0, last: 0 });

/** Scores per player. `ownerOf` joins a player's linked devices; `since` keeps only later activity. */
export function scorePlayers(rows: Activity[], ownerOf: (device: string) => string, since = 0): Map<string, Score> {
  const seen = new Set<string>();
  const list = rows
    .map((r) => ({ ...r, player: ownerOf(r.device), own: ownerOf(r.device) === ownerOf(r.addedBy), t: Date.parse(r.at) }))
    .sort((a, b) => a.t - b.t);
  const fixProof = new Set(list.filter((r) => r.kind === "photo" && r.after).map((r) => `${r.player}:${r.potholeId}`));
  const fixMark = new Set(list.filter((r) => r.kind === "fixed").map((r) => `${r.player}:${r.potholeId}`));

  const capped = new Map<string, number>();
  const out = new Map<string, Score>();
  for (const r of list) {
    const spot = `${r.player}:${r.potholeId}`;
    // Adding a pothole also files a "still there" on it; that isn't a second job.
    if (r.kind === "check" && r.own) continue;
    // An "after" photo is paid through the fixed mark it proves.
    if (r.kind === "photo" && r.after && fixMark.has(spot)) continue;
    // Each kind counts once per pothole, even across a player's linked devices.
    if (seen.has(`${r.kind}:${spot}`)) continue;
    seen.add(`${r.kind}:${spot}`);
    if (r.kind !== "fixed" && r.kind !== "bounty") {
      const key = `${r.player}:${r.kind}:${dayFmt.format(r.t)}`;
      const n = (capped.get(key) || 0) + 1;
      capped.set(key, n);
      if (n > DAILY_CAP[r.kind]) continue;
    }
    if (r.t < since) continue;

    const s = out.get(r.player) ?? empty();
    out.set(r.player, s);
    s.last = r.t;
    if (r.kind === "report") {
      s.reports++;
      s.points += XP.quick;
    } else if (r.kind === "photo") {
      s.photos++;
      // A photo of your own find brings the report up to its full value.
      s.points += r.own ? XP.report - XP.quick : XP.photo;
    } else if (r.kind === "check") {
      s.checks++;
      s.points += XP.verify;
    } else if (r.kind === "fixed") {
      s.fixes++;
      s.points += fixProof.has(spot) ? XP.fixPhoto : XP.fixQuick;
    } else if (r.kind === "bounty") {
      if (r.idea) s.ideas++;
      else s.bugs++;
      s.points += XP.bounty;
    } else {
      s.votes++;
      s.points += XP.vote;
    }
  }
  return out;
}

/* ---------- Names ---------- */

const ADJ = ["Salty", "Turbo", "Sunny", "Rowdy", "Lucky", "Coastal", "Mighty", "Speedy", "Bumpy", "Breezy", "Golden", "Fearless", "Sandy", "Electric", "Smooth", "Wild"];
const ANIMAL = ["Pelican", "Redfish", "Armadillo", "Seagull", "Roadrunner", "Blue Crab", "Tarpon", "Heron", "Dolphin", "Coyote", "Stingray", "Jackrabbit", "Longhorn", "Sandpiper", "Mustang", "Sea Turtle"];

/** A friendly name for players who haven't picked one, always the same for the same public id. */
export function autoName(id: string) {
  const n = parseInt(id.slice(0, 8), 16);
  return `${ADJ[n % 16]} ${ANIMAL[(n >>> 4) % 16]} ${10 + ((n >>> 8) % 90)}`;
}

export const NAME_MAX = 20;

/** Same letters behind spacing, case and number swaps, for the word filter and for keeping names unique. */
export const nameKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[@4]/g, "a")
    .replace(/3/g, "e")
    .replace(/[1!]/g, "i")
    .replace(/0/g, "o")
    .replace(/[5$]/g, "s")
    .replace(/7/g, "t")
    .replace(/[^\p{L}\p{N}]/gu, "");

const BANNED = /fuck|shit|bitch|cunt|nigg|fagg|whore|slut|penis|vagina|dildo|porn|rapist|hitler|nazi|kkk|puta|pendej|culero|chinga|asshole|dickhead|retard|motherf/;
const BANNED_WORD = /^(ass|cock|dick|pussy|tits|cum|fag|rape|hoe|verga|mierda|joto|spic|kike|coon)s?$/;
const RESERVED = /^(admin|administrator|moderator|official|staff|support|mayor|nomorepotholes|cityofcorpuschristi|cityofcorpus|cityofcc|publicworks|txdot)$/;

/** Checks a chosen name: returns the tidy name, or why it can't be used. */
export function checkName(raw: unknown): { name: string } | { error: string } {
  const name = String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > NAME_MAX) return { error: `Pick a name between 2 and ${NAME_MAX} characters.` };
  if (!/^[\p{L}\p{N} ._'-]+$/u.test(name) || !/\p{L}/u.test(name)) return { error: "Use letters, numbers and spaces." };
  if (/\d{7,}/.test(name.replace(/[ ._-]/g, ""))) return { error: "Leave phone numbers out. Everyone can see this name." };
  const key = nameKey(name);
  if (BANNED.test(key) || name.split(/[ ._'-]+/).some((w) => BANNED_WORD.test(nameKey(w))) || BANNED_WORD.test(key)) return { error: "Let's keep it friendly. Try another name." };
  if (key.length < 2 || RESERVED.test(key)) return { error: "That name isn't available." };
  return { name };
}
