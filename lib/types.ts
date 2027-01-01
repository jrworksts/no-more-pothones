/** Repair status: what's physically happening to the pothole. Funding is tracked separately. */
export const STATUSES = ["reported", "verified", "scheduled", "repaired"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_META: Record<Status, { label: string; color: [number, number, number]; hex: string }> = {
  reported: { label: "Reported", color: [239, 68, 68], hex: "#ef4444" },
  verified: { label: "Community verified", color: [249, 115, 22], hex: "#f97316" },
  scheduled: { label: "Scheduled for repair", color: [234, 179, 8], hex: "#eab308" },
  repaired: { label: "Repaired", color: [34, 197, 94], hex: "#22c55e" },
};

/** Where the report stands with the city's 311 system. */
export const TICKET_STATUSES = ["not_filed", "filed", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_LABEL: Record<TicketStatus, string> = {
  not_filed: "Not with the city yet",
  filed: "City work order open",
  closed: "Off the city's work list",
};

/** Distinct devices that must say "still there" before a report becomes community verified. */
export const VERIFY_THRESHOLD = 3;
/** Distinct devices that must say "it's fixed" before a pothole turns green. */
export const REPAIR_THRESHOLD = 3;
/** An open pothole nobody has confirmed for this long needs a fresh check. */
export const STALE_DAYS = 14;

export interface PotholeSummary {
  id: number;
  lat: number;
  lng: number;
  street: string;
  neighborhood: string;
  nickname: string;
  severity: number;
  /** Severity from a city or contractor assessment, if any. */
  proSeverity: number | null;
  status: Status;
  funded: boolean;
  ticketStatus: TicketStatus;
  ticketNumber: string;
  /** When it came off the city's list (or an admin closed the ticket). */
  ticketClosedAt: string | null;
  source: PotholeSource;
  votes: number;
  photoCount: number;
  createdAt: string;
  /** Last time anyone confirmed it is still there (or the report time). */
  lastConfirmedAt: string;
  repairedAt: string | null;
  roadOwner: RoadOwner;
  /** e.g. "SH 358" or "Staples St", from the road data. */
  roadName: string;
}

export type PhotoKind = "before" | "after";
export interface Photo {
  id: number;
  kind: PhotoKind;
  createdAt: string;
}

export interface PotholeDetail extends PotholeSummary {
  description: string;
  stillThereCount: number;
  fixedCount: number;
  damageReports: number;
  photos: Photo[];
  ticketFiledAt: string | null;
  /** What this device has already done on this pothole. */
  mine: { voted: boolean; stillThere: boolean; fixed: boolean };
}

export type ReportKind = "still_there" | "fixed" | "damage";

export interface NewPothole {
  lat: number;
  lng: number;
  street: string;
  nickname: string;
  description: string;
  severity: number;
  /** Set when the reporter already filed it with 311 themselves. */
  ticketNumber: string;
  /** "city" = loaded from the city's public work-order feed. */
  source?: PotholeSource;
}

export type PotholeSource = "community" | "city";
/** Who maintains the road: decides who can fix it. "" = not checked yet. */
export type RoadOwner = "city" | "txdot" | "county" | "private" | "unknown" | "";

/** Whether the city's work-order feed lists it: "listed", "dropped" (was listed, now gone), or "" (never seen there). */
export type CityFeed = "" | "listed" | "dropped";

export interface AdminUpdate {
  cityFeed?: CityFeed;
  status?: Status;
  funded?: boolean;
  ticketStatus?: TicketStatus;
  ticketNumber?: string;
  proSeverity?: number | null;
}

export interface NeighborhoodStat {
  name: string;
  reported: number;
  repaired: number;
  confirmations: number;
}

export interface Stats {
  discovered: number;
  repaired: number;
  active: number;
  votes: number;
  photos: number;
  contributors: number;
  filed: number;
  needsVerification: number;
  medianDaysToRepair: number | null;
  byStatus: Record<Status, number>;
  mostWanted: PotholeSummary[];
  oldest: PotholeSummary[];
  worstStreets: { street: string; count: number }[];
  neighborhoods: NeighborhoodStat[];
}

// Rough bounding box for the Corpus Christi area (incl. Padre Island & Calallen).
export const CITY_BOUNDS = { minLat: 27.45, maxLat: 27.95, minLng: -97.75, maxLng: -97.1 };
export const inCity = (lat: number, lng: number) =>
  lat >= CITY_BOUNDS.minLat && lat <= CITY_BOUNDS.maxLat && lng >= CITY_BOUNDS.minLng && lng <= CITY_BOUNDS.maxLng;

/**
 * Approximate neighborhood centers. A pothole belongs to the nearest one.
 * Good enough for friendly competition; swap for official boundaries (e.g. council districts) later.
 */
export const NEIGHBORHOODS: { name: string; lat: number; lng: number }[] = [
  { name: "Downtown", lat: 27.7955, lng: -97.3995 },
  { name: "North Beach", lat: 27.826, lng: -97.386 },
  { name: "Westside", lat: 27.772, lng: -97.445 },
  { name: "Midtown", lat: 27.752, lng: -97.405 },
  { name: "Bay Area", lat: 27.738, lng: -97.355 },
  { name: "Southside", lat: 27.695, lng: -97.37 },
  { name: "Flour Bluff", lat: 27.655, lng: -97.29 },
  { name: "The Island", lat: 27.605, lng: -97.215 },
  { name: "Annaville", lat: 27.8, lng: -97.545 },
  { name: "Calallen", lat: 27.863, lng: -97.625 },
  { name: "Northwest", lat: 27.775, lng: -97.51 },
];

export function neighborhoodOf(lat: number, lng: number) {
  let best = NEIGHBORHOODS[0];
  let bestD = Infinity;
  for (const n of NEIGHBORHOODS) {
    const d = distanceMeters(lat, lng, n.lat, n.lng);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best.name;
}

/**
 * "Is it fixed?" mission: it came off the city's work list and nobody has said it's still there since.
 * The city's feed never says why an order is gone, so only neighbors can tell.
 */
export const isFixCheck = (p: PotholeSummary) =>
  p.status !== "repaired" && p.ticketStatus === "closed" && !!p.ticketClosedAt && p.lastConfirmedAt < p.ticketClosedAt;

export const needsVerification = (p: PotholeSummary, now = Date.now()) =>
  p.status !== "repaired" &&
  (isFixCheck(p) || p.status === "reported" || now - new Date(p.lastConfirmedAt).getTime() > STALE_DAYS * 86400000);

export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** The city's official page for reporting potholes (phone, web and MyCC311 app). */
export const CITY_311_URL =
  "https://corpuschristitx.gov/department-directory/public-works/services/potholes-and-pavement-repair";

/* ---------- Visitor feedback ---------- */
export const FEEDBACK_KINDS = [
  { id: "love", emoji: "🔥", label: "Love it", ask: "What's the best part? (optional)" },
  { id: "idea", emoji: "💡", label: "Got an idea", ask: "What should we add or change?" },
  { id: "confused", emoji: "🤔", label: "I'm lost", ask: "What were you trying to do?" },
  { id: "broken", emoji: "🛠️", label: "It's broken", ask: "What happened, and what did you tap?" },
] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]["id"];
export const FEEDBACK_MAX = 1000;
/** Headline picture on the email that answers a note. */
export const REPLY_BANNERS = [
  { id: "thanks", label: "Thanks, scout!" },
  { id: "fixed", label: "Bug squashed!" },
  { id: "idea", label: "Your idea is live!" },
] as const;
export type ReplyBanner = (typeof REPLY_BANNERS)[number]["id"];
/** What a reward was for: a bug we fixed, or an idea we built. */
export type BountyKind = "bug" | "idea";
export const REPLY_MAX = 4000;
