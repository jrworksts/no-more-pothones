export const STATUSES = ["reported", "verified", "scheduled", "funded", "repaired"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_META: Record<Status, { label: string; color: [number, number, number]; hex: string }> = {
  reported: { label: "Reported", color: [239, 68, 68], hex: "#ef4444" },
  verified: { label: "Community verified", color: [249, 115, 22], hex: "#f97316" },
  scheduled: { label: "Scheduled for repair", color: [234, 179, 8], hex: "#eab308" },
  funded: { label: "Funding secured", color: [59, 130, 246], hex: "#3b82f6" },
  repaired: { label: "Repaired", color: [34, 197, 94], hex: "#22c55e" },
};

/** Distinct devices that must say "still there" before a report becomes community verified. */
export const VERIFY_THRESHOLD = 3;
/** Distinct devices that must say "it's fixed" before a pothole turns green. */
export const REPAIR_THRESHOLD = 3;

export interface PotholeSummary {
  id: number;
  lat: number;
  lng: number;
  street: string;
  nickname: string;
  severity: number;
  status: Status;
  votes: number;
  photoCount: number;
  createdAt: string;
  repairedAt: string | null;
}

export interface Photo {
  id: number;
  createdAt: string;
}

export interface PotholeDetail extends PotholeSummary {
  description: string;
  stillThereCount: number;
  fixedCount: number;
  damageReports: number;
  photos: Photo[];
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
}

export interface Stats {
  discovered: number;
  repaired: number;
  active: number;
  votes: number;
  photos: number;
  contributors: number;
  byStatus: Record<Status, number>;
  mostWanted: PotholeSummary[];
  oldest: PotholeSummary[];
  worstStreets: { street: string; count: number }[];
}

// Rough bounding box for the Corpus Christi area (incl. Padre Island & Calallen).
export const CITY_BOUNDS = { minLat: 27.45, maxLat: 27.95, minLng: -97.75, maxLng: -97.1 };
export const inCity = (lat: number, lng: number) =>
  lat >= CITY_BOUNDS.minLat && lat <= CITY_BOUNDS.maxLat && lng >= CITY_BOUNDS.minLng && lng <= CITY_BOUNDS.maxLng;

export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
