import { byPriority, inLine } from "./priority";
import "server-only";
import type { Activity } from "./leaderboard";
import { promises as fs } from "fs";
import path from "path";
import { Pool } from "pg";
import {
  AdminUpdate,
  CityFeed,
  NEIGHBORHOODS,
  NewPothole,
  PhotoKind,
  PotholeDetail,
  PotholeSource,
  RoadOwner,
  PotholeSummary,
  REPAIR_THRESHOLD,
  ReportKind,
  STATUSES,
  Stats,
  Status,
  TicketStatus,
  VERIFY_THRESHOLD,
  distanceMeters,
  needsVerification,
  neighborhoodOf,
} from "./types";

export type PhotoReview = "pending" | "ok" | "rejected";
export interface QueuedPhoto {
  id: number;
  potholeId: number;
  street: string;
  source: PotholeSource;
  kind: PhotoKind;
  review: PhotoReview;
  aiNote: string | null;
  createdAt: string;
  /** Other photos on the same pothole that aren't rejected. */
  siblings: number;
}

export interface Store {
  list(): Promise<PotholeSummary[]>;
  get(id: number, device: string): Promise<PotholeDetail | null>;
  create(p: NewPothole, device: string): Promise<number>;
  addPhoto(potholeId: number, data: Buffer, mime: string, kind: PhotoKind, device: string): Promise<number>;
  getPhoto(photoId: number, includeRejected?: boolean): Promise<{ data: Buffer; mime: string; kind: PhotoKind } | null>;
  /** Moderation: photos waiting for review (or with another review state), newest first. */
  photoQueue(review: PhotoReview, limit: number): Promise<QueuedPhoto[]>;
  reviewPhoto(photoId: number, review: PhotoReview): Promise<void>;
  /** What a device has done: votes cast, checks on others' potholes, potholes or photos added. */
  deviceProgress(device: string): Promise<{ votes: number; checks: number; adds: number }>;
  /** Pending photos the AI check hasn't looked at yet, oldest first. */
  aiUnchecked(limit: number): Promise<number[]>;
  /** Records the AI check's note, and its verdict when it was sure. */
  setAiResult(photoId: number, note: string, review: PhotoReview | null): Promise<void>;
  /** Spam or fake report: removes the pothole and everything attached to it. */
  deletePothole(potholeId: number): Promise<void>;
  toggleVote(potholeId: number, device: string): Promise<boolean>;
  addReport(potholeId: number, kind: ReportKind, device: string): Promise<void>;
  /** How many reports of this kind a device made in the last `hours`. */
  recentReports(device: string, kind: ReportKind, hours: number): Promise<number>;
  /** True when the device uploaded a (not rejected) photo of this kind on the pothole within `hours`. */
  hasRecentPhoto(potholeId: number, device: string, kind: PhotoKind, hours: number, approvedOnly?: boolean): Promise<boolean>;
  adminUpdate(potholeId: number, u: AdminUpdate): Promise<void>;
  stats(): Promise<Stats>;
  /** Everything players did, for the leaderboard. City work orders and rejected photos are left out. */
  activity(): Promise<Activity[]>;
  /** Potholes whose road owner hasn't been looked up yet. */
  untagged(limit: number): Promise<{ id: number; lat: number; lng: number; street: string; source: PotholeSource }[]>;
  setRoadOwner(id: number, owner: RoadOwner, name: string): Promise<void>;
  /** Unrepaired potholes the city's feed has listed at some point, by work order number. */
  cityOrders(): Promise<{ id: number; ticketNumber: string; feed: CityFeed }[]>;
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

export async function findNearby(store: Store, lat: number, lng: number, radius = 15) {
  const all = await store.list();
  return all
    .filter((p) => p.status !== "repaired")
    .map((p) => ({ ...p, distance: distanceMeters(lat, lng, p.lat, p.lng) }))
    .filter((p) => p.distance <= radius)
    .sort((a, b) => a.distance - b.distance);
}

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function computeStats(
  list: PotholeSummary[],
  extra: { photos: number; votes: number; contributors: number; confirmationsByHood: Map<string, number> },
): Stats {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  list.forEach((p) => byStatus[p.status]++);
  const open = list.filter((p) => p.status !== "repaired");
  const streets = new Map<string, number>();
  open.forEach((p) => p.street && streets.set(p.street, (streets.get(p.street) || 0) + 1));
  const repairDays = list
    .filter((p) => p.repairedAt)
    .map((p) => (new Date(p.repairedAt!).getTime() - new Date(p.createdAt).getTime()) / 86400000);
  const med = median(repairDays);
  const now = Date.now();
  return {
    discovered: list.length,
    repaired: byStatus.repaired,
    active: open.length,
    votes: extra.votes,
    photos: extra.photos,
    contributors: extra.contributors,
    filed: list.filter((p) => p.ticketStatus === "filed").length,
    needsVerification: list.filter((p) => needsVerification(p, now)).length,
    medianDaysToRepair: med === null ? null : Math.round(med * 10) / 10,
    byStatus,
    mostWanted: byPriority(open.filter(inLine), now).slice(0, 5),
    oldest: [...open].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 5),
    worstStreets: [...streets.entries()]
      .map(([street, count]) => ({ street, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    neighborhoods: NEIGHBORHOODS.map((n) => ({
      name: n.name,
      reported: list.filter((p) => p.neighborhood === n.name).length,
      repaired: list.filter((p) => p.neighborhood === n.name && p.status === "repaired").length,
      confirmations: extra.confirmationsByHood.get(n.name) || 0,
    }))
      .filter((n) => n.reported > 0)
      .sort((a, b) => b.repaired + b.confirmations - (a.repaired + a.confirmations) || b.reported - a.reported),
  };
}

/** Moves a pothole along automatically based on community reports. */
function nextStatus(current: Status, stillThere: number, fixed: number): Status {
  if (current !== "repaired" && fixed >= REPAIR_THRESHOLD) return "repaired";
  if (current === "reported" && stillThere >= VERIFY_THRESHOLD) return "verified";
  return current;
}

const cleanTicket = (s: string) => s.replace(/[^\w\- #]/g, "").trim().slice(0, 40);

/* ------------------------------------------------------------------ */
/* JSON file store (local development, zero setup)                     */
/* ------------------------------------------------------------------ */

interface JsonPothole extends NewPothole {
  id: number;
  source: PotholeSource;
  status: Status;
  neighborhood: string;
  proSeverity: number | null;
  funded: boolean;
  ticketStatus: TicketStatus;
  ticketFiledAt: string | null;
  ticketClosedAt: string | null;
  createdAt: string;
  repairedAt: string | null;
  device: string;
  roadOwner?: RoadOwner;
  roadName?: string;
  cityFeed?: CityFeed;
}
interface JsonDb {
  seq: { pothole: number; photo: number };
  potholes: JsonPothole[];
  photos: { id: number; potholeId: number; mime: string; kind: PhotoKind; createdAt: string; device: string; review?: PhotoReview; aiNote?: string }[];
  votes: { potholeId: number; device: string; createdAt?: string }[];
  reports: { potholeId: number; kind: ReportKind; device: string; createdAt: string }[];
}

class JsonStore implements Store {
  private dir = path.join(process.cwd(), "data");
  private file = path.join(this.dir, "db.json");
  private db: JsonDb | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private async load(): Promise<JsonDb> {
    if (this.db) return this.db;
    try {
      this.db = JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch {
      this.db = { seq: { pothole: 0, photo: 0 }, potholes: [], photos: [], votes: [], reports: [] };
    }
    // Upgrade records written by older versions.
    for (const p of this.db!.potholes) {
      if ((p.status as string) === "funded") {
        p.status = "verified";
        p.funded = true;
      }
      p.neighborhood ||= neighborhoodOf(p.lat, p.lng);
      p.proSeverity ??= null;
      p.funded ??= false;
      p.ticketNumber ??= "";
      p.ticketStatus ??= p.ticketNumber ? "filed" : "not_filed";
      p.ticketFiledAt ??= null;
      p.ticketClosedAt ??= null;
      p.source ??= "community";
    }
    for (const f of this.db!.photos) f.kind ??= "before";
    return this.db!;
  }

  private async save() {
    await fs.mkdir(path.join(this.dir, "uploads"), { recursive: true });
    const tmp = this.file + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(this.db));
    await fs.rename(tmp, this.file);
  }

  /** Serialise writes so concurrent requests can't clobber each other. */
  private write<T>(fn: (db: JsonDb) => Promise<T> | T): Promise<T> {
    const run = this.queue.then(async () => {
      const db = await this.load();
      const out = await fn(db);
      await this.save();
      return out;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private summary(db: JsonDb, p: JsonPothole): PotholeSummary {
    const confirms = db.reports.filter((r) => r.potholeId === p.id && r.kind === "still_there").map((r) => r.createdAt);
    return {
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      street: p.street,
      neighborhood: p.neighborhood,
      nickname: p.nickname,
      severity: p.severity,
      proSeverity: p.proSeverity,
      status: p.status,
      funded: p.funded,
      ticketStatus: p.ticketStatus,
      ticketNumber: p.ticketNumber,
      ticketClosedAt: p.ticketClosedAt,
      source: p.source,
      votes: db.votes.filter((v) => v.potholeId === p.id).length,
      photoCount: db.photos.filter((f) => f.potholeId === p.id && f.review !== "rejected").length,
      createdAt: p.createdAt,
      lastConfirmedAt: [p.createdAt, ...confirms].sort().pop()!,
      repairedAt: p.repairedAt,
      roadOwner: p.roadOwner ?? "",
      roadName: p.roadName ?? "",
    };
  }

  async list() {
    const db = await this.load();
    return db.potholes.map((p) => this.summary(db, p));
  }

  async untagged(limit: number) {
    const db = await this.load();
    return db.potholes
      .filter((p) => !p.roadOwner)
      .slice(0, limit)
      .map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, street: p.street, source: p.source }));
  }

  setRoadOwner(id: number, owner: RoadOwner, name: string) {
    return this.write((db) => {
      const p = db.potholes.find((x) => x.id === id);
      if (p) Object.assign(p, { roadOwner: owner, roadName: name });
    });
  }

  async cityOrders() {
    const db = await this.load();
    return db.potholes
      .filter((p) => p.status !== "repaired" && p.ticketNumber)
      .map((p) => ({ id: p.id, ticketNumber: p.ticketNumber, feed: p.cityFeed || (p.source === "city" ? ("listed" as const) : ("" as const)) }));
  }

  async get(id: number, device: string): Promise<PotholeDetail | null> {
    const db = await this.load();
    const p = db.potholes.find((x) => x.id === id);
    if (!p) return null;
    const reports = db.reports.filter((r) => r.potholeId === id);
    const count = (k: ReportKind) => reports.filter((r) => r.kind === k).length;
    const mine = (k: ReportKind) => reports.some((r) => r.kind === k && r.device === device);
    return {
      ...this.summary(db, p),
      description: p.description,
      stillThereCount: count("still_there"),
      fixedCount: count("fixed"),
      damageReports: count("damage"),
      ticketFiledAt: p.ticketFiledAt,
      photos: db.photos
        .filter((f) => f.potholeId === id && f.review !== "rejected")
        .map((f) => ({ id: f.id, kind: f.kind, createdAt: f.createdAt })),
      mine: {
        voted: db.votes.some((v) => v.potholeId === id && v.device === device),
        stillThere: mine("still_there"),
        fixed: mine("fixed"),
      },
    };
  }

  create(p: NewPothole, device: string) {
    return this.write((db) => {
      const id = ++db.seq.pothole;
      const now = new Date().toISOString();
      const ticketNumber = cleanTicket(p.ticketNumber);
      db.potholes.push({
        ...p,
        ticketNumber,
        id,
        source: p.source || "community",
        status: "reported",
        neighborhood: neighborhoodOf(p.lat, p.lng),
        proSeverity: null,
        funded: false,
        ticketStatus: ticketNumber ? "filed" : "not_filed",
        ticketFiledAt: ticketNumber ? now : null,
        ticketClosedAt: null,
        createdAt: now,
        repairedAt: null,
        device,
      });
      if (p.source !== "city") db.reports.push({ potholeId: id, kind: "still_there", device, createdAt: now });
      return id;
    });
  }

  addPhoto(potholeId: number, data: Buffer, mime: string, kind: PhotoKind, device: string) {
    return this.write(async (db) => {
      const id = ++db.seq.photo;
      await fs.mkdir(path.join(this.dir, "uploads"), { recursive: true });
      await fs.writeFile(path.join(this.dir, "uploads", String(id)), data);
      db.photos.push({ id, potholeId, mime, kind, device, createdAt: new Date().toISOString() });
      return id;
    });
  }

  async photoQueue(review: PhotoReview, limit: number) {
    const db = await this.load();
    return db.photos
      .filter((f) => (f.review ?? "pending") === review)
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map((f) => {
        const p = db.potholes.find((x) => x.id === f.potholeId);
        return {
          id: f.id,
          potholeId: f.potholeId,
          street: p?.street ?? "",
          source: p?.source ?? "community",
          kind: f.kind,
          review: f.review ?? "pending",
          aiNote: f.aiNote ?? null,
          createdAt: f.createdAt,
          siblings: db.photos.filter((x) => x.potholeId === f.potholeId && x.id !== f.id && x.review !== "rejected").length,
        };
      });
  }

  reviewPhoto(photoId: number, review: PhotoReview) {
    return this.write((db) => {
      const f = db.photos.find((x) => x.id === photoId);
      if (!f) return;
      f.review = review;
      this.afterPhotoVerdict(db, f);
    });
  }

  /** A fixed mark backed by an approved "after" photo turns the pothole green right away; a rejected photo takes the mark back. */
  private afterPhotoVerdict(db: JsonDb, f: JsonDb["photos"][number]) {
    if (f.kind !== "after") return;
    const mark = (r: JsonDb["reports"][number]) => r.potholeId === f.potholeId && r.device === f.device && r.kind === "fixed";
    if (f.review === "rejected") db.reports = db.reports.filter((r) => !mark(r));
    if (f.review === "ok" && db.reports.some(mark)) {
      const p = db.potholes.find((x) => x.id === f.potholeId);
      if (p && p.status !== "repaired") {
        p.status = "repaired";
        p.repairedAt = new Date().toISOString();
      }
    }
  }

  async recentReports(device: string, kind: ReportKind, hours: number) {
    const db = await this.load();
    const since = Date.now() - hours * 3600_000;
    return db.reports.filter((r) => r.device === device && r.kind === kind && Date.parse(r.createdAt) >= since).length;
  }

  async hasRecentPhoto(potholeId: number, device: string, kind: PhotoKind, hours: number, approvedOnly = false) {
    const db = await this.load();
    const since = Date.now() - hours * 3600_000;
    return db.photos.some(
      (f) =>
        f.potholeId === potholeId && f.device === device && f.kind === kind && (approvedOnly ? f.review === "ok" : f.review !== "rejected") && Date.parse(f.createdAt) >= since,
    );
  }

  async deviceProgress(device: string) {
    const db = await this.load();
    const own = new Set(db.potholes.filter((p) => p.device === device).map((p) => p.id));
    return {
      votes: db.votes.filter((v) => v.device === device).length,
      checks: db.reports.filter((r) => r.device === device && !own.has(r.potholeId)).length,
      adds: own.size + db.photos.filter((f) => f.device === device && f.review !== "rejected").length,
    };
  }

  async aiUnchecked(limit: number) {
    const db = await this.load();
    return db.photos.filter((f) => (f.review ?? "pending") === "pending" && !f.aiNote).slice(0, limit).map((f) => f.id);
  }

  setAiResult(photoId: number, note: string, review: PhotoReview | null) {
    return this.write((db) => {
      const f = db.photos.find((x) => x.id === photoId);
      if (!f) return;
      f.aiNote = note;
      if (review && (f.review ?? "pending") === "pending") {
        f.review = review;
        this.afterPhotoVerdict(db, f);
      }
    });
  }

  deletePothole(potholeId: number) {
    return this.write((db) => {
      db.potholes = db.potholes.filter((p) => p.id !== potholeId);
      db.photos = db.photos.filter((f) => f.potholeId !== potholeId);
      db.votes = db.votes.filter((v) => v.potholeId !== potholeId);
      db.reports = db.reports.filter((r) => r.potholeId !== potholeId);
    });
  }

  async getPhoto(photoId: number, includeRejected = false) {
    const db = await this.load();
    const f = db.photos.find((x) => x.id === photoId);
    if (!f || (f.review === "rejected" && !includeRejected)) return null;
    try {
      return { data: await fs.readFile(path.join(this.dir, "uploads", String(photoId))), mime: f.mime, kind: f.kind };
    } catch {
      return null;
    }
  }

  toggleVote(potholeId: number, device: string) {
    return this.write((db) => {
      const i = db.votes.findIndex((v) => v.potholeId === potholeId && v.device === device);
      if (i >= 0) {
        db.votes.splice(i, 1);
        return false;
      }
      db.votes.push({ potholeId, device, createdAt: new Date().toISOString() });
      return true;
    });
  }

  addReport(potholeId: number, kind: ReportKind, device: string) {
    return this.write((db) => {
      const existing = db.reports.find((r) => r.potholeId === potholeId && r.kind === kind && r.device === device);
      // Re-confirming "still there" refreshes the date, so stale potholes can be re-verified.
      if (existing) existing.createdAt = new Date().toISOString();
      else db.reports.push({ potholeId, kind, device, createdAt: new Date().toISOString() });
      const p = db.potholes.find((x) => x.id === potholeId);
      if (!p) return;
      const rs = db.reports.filter((r) => r.potholeId === potholeId);
      const next = nextStatus(
        p.status,
        rs.filter((r) => r.kind === "still_there").length,
        rs.filter((r) => r.kind === "fixed").length,
      );
      if (next !== p.status) {
        p.status = next;
        if (next === "repaired") p.repairedAt = new Date().toISOString();
      }
    });
  }

  adminUpdate(potholeId: number, u: AdminUpdate) {
    return this.write((db) => {
      const p = db.potholes.find((x) => x.id === potholeId);
      if (!p) return;
      const now = new Date().toISOString();
      if (u.status && u.status !== p.status) {
        p.status = u.status;
        p.repairedAt = u.status === "repaired" ? now : null;
      }
      if (u.cityFeed !== undefined) p.cityFeed = u.cityFeed;
      if (u.funded !== undefined) p.funded = u.funded;
      if (u.proSeverity !== undefined) p.proSeverity = u.proSeverity;
      if (u.ticketNumber !== undefined) p.ticketNumber = cleanTicket(u.ticketNumber);
      if (u.ticketStatus && u.ticketStatus !== p.ticketStatus) {
        p.ticketStatus = u.ticketStatus;
        if (u.ticketStatus === "not_filed") {
          p.ticketFiledAt = null;
          p.ticketClosedAt = null;
        } else {
          p.ticketFiledAt ||= now;
          p.ticketClosedAt = u.ticketStatus === "closed" ? now : null;
        }
      }
    });
  }

  async activity() {
    const db = await this.load();
    const by = new Map(db.potholes.map((p) => [p.id, p.device]));
    const row = (kind: Activity["kind"], x: { potholeId: number; device: string }, at: string): Activity => ({
      kind,
      device: x.device,
      potholeId: x.potholeId,
      addedBy: by.get(x.potholeId) ?? "",
      at,
    });
    return [
      ...db.potholes.filter((p) => p.source !== "city").map((p) => row("report", { potholeId: p.id, device: p.device }, p.createdAt)),
      ...db.reports.filter((r) => r.kind !== "damage").map((r) => row(r.kind === "fixed" ? "fixed" : "check", r, r.createdAt)),
      ...db.photos.filter((f) => f.review !== "rejected").map((f) => ({ ...row("photo", f, f.createdAt), after: f.kind === "after" })),
      // Votes made before this file kept dates count as old ones.
      ...db.votes.map((v) => row("vote", v, v.createdAt ?? new Date(0).toISOString())),
    ];
  }

  async stats() {
    const db = await this.load();
    const devices = new Set([
      ...db.potholes.map((p) => p.device),
      ...db.votes.map((v) => v.device),
      ...db.reports.map((r) => r.device),
      ...db.photos.map((f) => f.device),
    ]);
    const hood = new Map(db.potholes.map((p) => [p.id, p.neighborhood]));
    const confirmationsByHood = new Map<string, number>();
    db.reports
      .filter((r) => r.kind !== "damage")
      .forEach((r) => {
        const h = hood.get(r.potholeId);
        if (h) confirmationsByHood.set(h, (confirmationsByHood.get(h) || 0) + 1);
      });
    return computeStats(await this.list(), {
      photos: db.photos.length,
      votes: db.votes.length,
      contributors: devices.size,
      confirmationsByHood,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Postgres store (production)                                         */
/* ------------------------------------------------------------------ */

const SCHEMA = `
create table if not exists potholes (
  id serial primary key,
  lat double precision not null,
  lng double precision not null,
  street text not null default '',
  nickname text not null default '',
  description text not null default '',
  severity int not null default 5,
  status text not null default 'reported',
  device text not null,
  created_at timestamptz not null default now(),
  repaired_at timestamptz
);
alter table potholes add column if not exists neighborhood text not null default '';
alter table potholes add column if not exists pro_severity int;
alter table potholes add column if not exists funded boolean not null default false;
alter table potholes add column if not exists ticket_status text not null default 'not_filed';
alter table potholes add column if not exists ticket_number text not null default '';
alter table potholes add column if not exists ticket_filed_at timestamptz;
alter table potholes add column if not exists ticket_closed_at timestamptz;
alter table potholes add column if not exists source text not null default 'community';
alter table potholes add column if not exists road_owner text not null default '';
alter table potholes add column if not exists road_name text not null default '';
alter table potholes add column if not exists city_feed text not null default '';
create index if not exists potholes_ticket on potholes(ticket_number);
update potholes set status = 'verified', funded = true where status = 'funded';
create table if not exists photos (
  id serial primary key,
  pothole_id int not null references potholes(id) on delete cascade,
  mime text not null,
  data bytea not null,
  device text not null,
  created_at timestamptz not null default now()
);
alter table photos add column if not exists kind text not null default 'before';
alter table photos add column if not exists review text not null default 'pending';
alter table photos add column if not exists ai_note text;
create index if not exists photos_pothole on photos(pothole_id);
create table if not exists votes (
  pothole_id int not null references potholes(id) on delete cascade,
  device text not null,
  created_at timestamptz not null default now(),
  primary key (pothole_id, device)
);
create table if not exists reports (
  pothole_id int not null references potholes(id) on delete cascade,
  kind text not null,
  device text not null,
  created_at timestamptz not null default now(),
  primary key (pothole_id, kind, device)
);
`;

const SUMMARY_SQL = `
select p.*,
  (select count(*) from votes v where v.pothole_id = p.id)::int as votes,
  (select count(*) from photos f where f.pothole_id = p.id and f.review <> 'rejected')::int as photo_count,
  greatest(p.created_at, (select max(r.created_at) from reports r where r.pothole_id = p.id and r.kind = 'still_there')) as last_confirmed_at
from potholes p`;

type Row = Record<string, any>;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
const toSummary = (r: Row): PotholeSummary => ({
  id: r.id,
  lat: r.lat,
  lng: r.lng,
  street: r.street,
  neighborhood: r.neighborhood,
  nickname: r.nickname,
  severity: r.severity,
  proSeverity: r.pro_severity,
  status: r.status,
  funded: r.funded,
  ticketStatus: r.ticket_status,
  ticketNumber: r.ticket_number,
  ticketClosedAt: iso(r.ticket_closed_at),
  source: r.source,
  votes: r.votes,
  photoCount: r.photo_count,
  createdAt: iso(r.created_at)!,
  lastConfirmedAt: iso(r.last_confirmed_at)!,
  repairedAt: iso(r.repaired_at),
  roadOwner: r.road_owner ?? "",
  roadName: r.road_name ?? "",
});

class PgStore implements Store {
  private pool: Pool;
  private ready: Promise<unknown>;

  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    // Render's internal URLs (host "dpg-..." with no domain) don't use SSL; external ones do.
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({
      connectionString: url,
      ssl: local || internal ? undefined : { rejectUnauthorized: false },
      max: 5,
    });
    this.ready = this.migrate();
  }

  private async migrate() {
    await this.pool.query(SCHEMA);
    const { rows } = await this.pool.query("select id, lat, lng from potholes where neighborhood = ''");
    for (const r of rows) {
      await this.pool.query("update potholes set neighborhood = $2 where id = $1", [r.id, neighborhoodOf(r.lat, r.lng)]);
    }
  }

  private async q(sql: string, params: unknown[] = []) {
    try {
      await this.ready;
    } catch (e) {
      // Database wasn't reachable at startup (e.g. still booting): retry the migration next time.
      this.ready = this.migrate();
      throw e;
    }
    return (await this.pool.query(sql, params)).rows;
  }

  async list() {
    return (await this.q(SUMMARY_SQL + " order by p.id")).map(toSummary);
  }

  async untagged(limit: number) {
    const rows = await this.q("select id, lat, lng, street, source from potholes where road_owner = '' order by id limit $1", [limit]);
    return rows.map((r) => ({ id: r.id as number, lat: r.lat as number, lng: r.lng as number, street: r.street as string, source: r.source as PotholeSource }));
  }

  async setRoadOwner(id: number, owner: RoadOwner, name: string) {
    await this.q("update potholes set road_owner = $2, road_name = $3 where id = $1", [id, owner, name.slice(0, 80)]);
  }

  async cityOrders() {
    // City potholes from before this column existed count as listed: the feed is where they came from.
    const rows = await this.q(
      `select id, ticket_number, case when city_feed = '' and source = 'city' then 'listed' else city_feed end as feed
       from potholes where status <> 'repaired' and ticket_number <> ''`,
    );
    return rows.map((r) => ({ id: r.id as number, ticketNumber: r.ticket_number as string, feed: r.feed as CityFeed }));
  }

  async get(id: number, device: string): Promise<PotholeDetail | null> {
    const [row] = await this.q(SUMMARY_SQL + " where p.id = $1", [id]);
    if (!row) return null;
    const [extra] = await this.q(
      `select
        (select count(*) from reports r where r.pothole_id = $1 and r.kind = 'still_there')::int as still_there,
        (select count(*) from reports r where r.pothole_id = $1 and r.kind = 'fixed')::int as fixed,
        (select count(*) from reports r where r.pothole_id = $1 and r.kind = 'damage')::int as damage,
        exists(select 1 from votes v where v.pothole_id = $1 and v.device = $2) as my_vote,
        exists(select 1 from reports r where r.pothole_id = $1 and r.device = $2 and r.kind = 'still_there') as my_still,
        exists(select 1 from reports r where r.pothole_id = $1 and r.device = $2 and r.kind = 'fixed') as my_fixed`,
      [id, device],
    );
    const photos = await this.q("select id, kind, created_at from photos where pothole_id = $1 and review <> 'rejected' order by id", [id]);
    return {
      ...toSummary(row),
      description: row.description,
      stillThereCount: extra.still_there,
      fixedCount: extra.fixed,
      damageReports: extra.damage,
      ticketFiledAt: iso(row.ticket_filed_at),
      photos: photos.map((f) => ({ id: f.id, kind: f.kind, createdAt: iso(f.created_at)! })),
      mine: { voted: extra.my_vote, stillThere: extra.my_still, fixed: extra.my_fixed },
    };
  }

  async create(p: NewPothole, device: string) {
    const ticket = cleanTicket(p.ticketNumber);
    const [row] = await this.q(
      `insert into potholes (lat, lng, street, nickname, description, severity, device, neighborhood,
         ticket_number, ticket_status, ticket_filed_at, source)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::text,$10, case when $9::text <> '' then now() end, $11) returning id`,
      [
        p.lat,
        p.lng,
        p.street,
        p.nickname,
        p.description,
        p.severity,
        device,
        neighborhoodOf(p.lat, p.lng),
        ticket,
        ticket ? "filed" : "not_filed",
        p.source || "community",
      ],
    );
    if (p.source === "city") return row.id as number;
    await this.q("insert into reports (pothole_id, kind, device) values ($1, 'still_there', $2) on conflict do nothing", [
      row.id,
      device,
    ]);
    return row.id as number;
  }

  async addPhoto(potholeId: number, data: Buffer, mime: string, kind: PhotoKind, device: string) {
    const [row] = await this.q(
      "insert into photos (pothole_id, mime, data, kind, device) values ($1,$2,$3,$4,$5) returning id",
      [potholeId, mime, data, kind, device],
    );
    return row.id as number;
  }

  async getPhoto(photoId: number, includeRejected = false) {
    const [row] = await this.q("select data, mime, kind, review from photos where id = $1", [photoId]);
    if (!row || (row.review === "rejected" && !includeRejected)) return null;
    return { data: row.data as Buffer, mime: row.mime as string, kind: row.kind as PhotoKind };
  }

  async photoQueue(review: PhotoReview, limit: number) {
    const rows = await this.q(
      `select f.id, f.pothole_id, f.kind, f.review, f.ai_note, f.created_at, p.street, p.source,
        (select count(*) from photos g where g.pothole_id = f.pothole_id and g.id <> f.id and g.review <> 'rejected')::int as siblings
       from photos f join potholes p on p.id = f.pothole_id
       where f.review = $1 order by f.id desc limit $2`,
      [review, limit],
    );
    return rows.map((r) => ({
      id: r.id as number,
      potholeId: r.pothole_id as number,
      street: r.street as string,
      source: r.source as PotholeSource,
      kind: r.kind as PhotoKind,
      review: r.review as PhotoReview,
      aiNote: (r.ai_note as string) ?? null,
      createdAt: iso(r.created_at)!,
      siblings: r.siblings as number,
    }));
  }

  async reviewPhoto(photoId: number, review: PhotoReview) {
    const [f] = await this.q("update photos set review = $2 where id = $1 returning pothole_id, device, kind, review", [photoId, review]);
    if (f) await this.afterPhotoVerdict(f);
  }

  /** A fixed mark backed by an approved "after" photo turns the pothole green right away; a rejected photo takes the mark back. */
  private async afterPhotoVerdict(f: Record<string, unknown>) {
    if (f.kind !== "after") return;
    if (f.review === "rejected")
      await this.q("delete from reports where pothole_id = $1 and device = $2 and kind = 'fixed'", [f.pothole_id, f.device]);
    if (f.review === "ok")
      await this.q(
        `update potholes set status = 'repaired', repaired_at = now()
         where id = $1 and status <> 'repaired'
           and exists (select 1 from reports where pothole_id = $1 and device = $2 and kind = 'fixed')`,
        [f.pothole_id, f.device],
      );
  }

  async recentReports(device: string, kind: ReportKind, hours: number) {
    const [r] = await this.q(
      "select count(*)::int as n from reports where device = $1 and kind = $2 and created_at > now() - make_interval(hours => $3)",
      [device, kind, hours],
    );
    return r.n as number;
  }

  async hasRecentPhoto(potholeId: number, device: string, kind: PhotoKind, hours: number, approvedOnly = false) {
    const rows = await this.q(
      `select 1 from photos where pothole_id = $1 and device = $2 and kind = $3 and ${approvedOnly ? "review = 'ok'" : "review <> 'rejected'"} and created_at > now() - make_interval(hours => $4) limit 1`,
      [potholeId, device, kind, hours],
    );
    return rows.length > 0;
  }

  async deviceProgress(device: string) {
    const [r] = await this.q(
      `select
        (select count(*) from votes where device = $1)::int as votes,
        (select count(*) from reports r join potholes p on p.id = r.pothole_id where r.device = $1 and p.device is distinct from $1)::int as checks,
        ((select count(*) from potholes where device = $1) + (select count(*) from photos where device = $1 and review <> 'rejected'))::int as adds`,
      [device],
    );
    return { votes: r.votes as number, checks: r.checks as number, adds: r.adds as number };
  }

  async aiUnchecked(limit: number) {
    const rows = await this.q("select id from photos where review = 'pending' and ai_note is null order by id limit $1", [limit]);
    return rows.map((r) => r.id as number);
  }

  async setAiResult(photoId: number, note: string, review: PhotoReview | null) {
    const [f] = await this.q(
      "update photos set ai_note = $2, review = case when $3::text is not null and review = 'pending' then $3::text else review end where id = $1 returning pothole_id, device, kind, review",
      [photoId, note, review],
    );
    if (f && review) await this.afterPhotoVerdict(f);
  }

  async deletePothole(potholeId: number) {
    await this.q("delete from potholes where id = $1", [potholeId]);
  }

  async toggleVote(potholeId: number, device: string) {
    const del = await this.q("delete from votes where pothole_id = $1 and device = $2 returning 1", [potholeId, device]);
    if (del.length) return false;
    await this.q("insert into votes (pothole_id, device) values ($1,$2) on conflict do nothing", [potholeId, device]);
    return true;
  }

  async addReport(potholeId: number, kind: ReportKind, device: string) {
    await this.q(
      `insert into reports (pothole_id, kind, device) values ($1,$2,$3)
       on conflict (pothole_id, kind, device) do update set created_at = now()`,
      [potholeId, kind, device],
    );
    const [r] = await this.q(
      `select p.status,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'still_there')::int as still_there,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'fixed')::int as fixed
       from potholes p where p.id = $1`,
      [potholeId],
    );
    if (!r) return;
    const next = nextStatus(r.status, r.still_there, r.fixed);
    if (next !== r.status) await this.adminUpdate(potholeId, { status: next });
  }

  async adminUpdate(potholeId: number, u: AdminUpdate) {
    if (u.status) {
      await this.q(
        `update potholes set
           repaired_at = case when $2::text = 'repaired' then (case when status = 'repaired' then repaired_at else now() end) end,
           status = $2::text
         where id = $1`,
        [potholeId, u.status],
      );
    }
    if (u.cityFeed !== undefined) await this.q("update potholes set city_feed = $2 where id = $1", [potholeId, u.cityFeed]);
    if (u.funded !== undefined) await this.q("update potholes set funded = $2 where id = $1", [potholeId, u.funded]);
    if (u.proSeverity !== undefined)
      await this.q("update potholes set pro_severity = $2 where id = $1", [potholeId, u.proSeverity]);
    if (u.ticketNumber !== undefined)
      await this.q("update potholes set ticket_number = $2 where id = $1", [potholeId, cleanTicket(u.ticketNumber)]);
    if (u.ticketStatus) {
      await this.q(
        `update potholes set
           ticket_filed_at = case when $2::text = 'not_filed' then null else coalesce(ticket_filed_at, now()) end,
           ticket_closed_at = case when $2::text = 'closed' then coalesce(ticket_closed_at, now()) end,
           ticket_status = $2::text
         where id = $1`,
        [potholeId, u.ticketStatus],
      );
    }
  }

  async activity() {
    const rows = await this.q(`
      select 'report' as kind, p.device, p.id as pothole_id, p.device as added_by, false as after, p.created_at as at
        from potholes p where p.source <> 'city'
      union all
      select case r.kind when 'fixed' then 'fixed' else 'check' end, r.device, r.pothole_id, p.device, false, r.created_at
        from reports r join potholes p on p.id = r.pothole_id where r.kind in ('still_there', 'fixed')
      union all
      select 'photo', f.device, f.pothole_id, p.device, f.kind = 'after', f.created_at
        from photos f join potholes p on p.id = f.pothole_id where f.review <> 'rejected'
      union all
      select 'vote', v.device, v.pothole_id, p.device, false, v.created_at
        from votes v join potholes p on p.id = v.pothole_id`);
    return rows.map(
      (r): Activity => ({ kind: r.kind, device: r.device, potholeId: r.pothole_id, addedBy: r.added_by, after: r.after, at: iso(r.at)! }),
    );
  }

  async stats() {
    const [c] = await this.q(`select
      (select count(*) from photos)::int as photos,
      (select count(*) from votes)::int as votes,
      (select count(distinct device) from (
        select device from potholes union select device from votes
        union select device from reports union select device from photos) d)::int as contributors`);
    const hoods = await this.q(
      `select p.neighborhood, count(*)::int as n from reports r join potholes p on p.id = r.pothole_id
       where r.kind <> 'damage' group by p.neighborhood`,
    );
    return computeStats(await this.list(), {
      photos: c.photos,
      votes: c.votes,
      contributors: c.contributors,
      confirmationsByHood: new Map(hoods.map((h) => [h.neighborhood as string, h.n as number])),
    });
  }
}

/* ------------------------------------------------------------------ */

const g = globalThis as unknown as { __nmpStore?: Store };
export function getStore(): Store {
  if (!g.__nmpStore) {
    g.__nmpStore = process.env.DATABASE_URL ? new PgStore(process.env.DATABASE_URL) : new JsonStore();
  }
  return g.__nmpStore;
}
