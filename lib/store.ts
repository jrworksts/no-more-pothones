import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { Pool } from "pg";
import {
  NewPothole,
  PotholeDetail,
  PotholeSummary,
  REPAIR_THRESHOLD,
  ReportKind,
  STATUSES,
  Stats,
  Status,
  VERIFY_THRESHOLD,
  distanceMeters,
} from "./types";

export interface Store {
  list(): Promise<PotholeSummary[]>;
  get(id: number, device: string): Promise<PotholeDetail | null>;
  create(p: NewPothole, device: string): Promise<number>;
  addPhoto(potholeId: number, data: Buffer, mime: string, device: string): Promise<number>;
  getPhoto(photoId: number): Promise<{ data: Buffer; mime: string } | null>;
  toggleVote(potholeId: number, device: string): Promise<boolean>;
  addReport(potholeId: number, kind: ReportKind, device: string): Promise<void>;
  setStatus(potholeId: number, status: Status): Promise<void>;
  stats(): Promise<Stats>;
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

function computeStats(list: PotholeSummary[], photos: number, votes: number, contributors: number): Stats {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  list.forEach((p) => byStatus[p.status]++);
  const open = list.filter((p) => p.status !== "repaired");
  const streets = new Map<string, number>();
  open.forEach((p) => p.street && streets.set(p.street, (streets.get(p.street) || 0) + 1));
  return {
    discovered: list.length,
    repaired: byStatus.repaired,
    active: open.length,
    votes,
    photos,
    contributors,
    byStatus,
    mostWanted: [...open].sort((a, b) => b.votes - a.votes || a.id - b.id).slice(0, 5),
    oldest: [...open].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 5),
    worstStreets: [...streets.entries()]
      .map(([street, count]) => ({ street, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
  };
}

/** Moves a pothole along automatically based on community reports. */
function nextStatus(current: Status, stillThere: number, fixed: number): Status {
  if (current !== "repaired" && fixed >= REPAIR_THRESHOLD) return "repaired";
  if (current === "reported" && stillThere >= VERIFY_THRESHOLD) return "verified";
  return current;
}

/* ------------------------------------------------------------------ */
/* JSON file store (local development, zero setup)                     */
/* ------------------------------------------------------------------ */

interface JsonDb {
  seq: { pothole: number; photo: number };
  potholes: (NewPothole & { id: number; status: Status; createdAt: string; repairedAt: string | null; device: string })[];
  photos: { id: number; potholeId: number; mime: string; createdAt: string; device: string }[];
  votes: { potholeId: number; device: string }[];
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

  private summary(db: JsonDb, p: JsonDb["potholes"][number]): PotholeSummary {
    return {
      id: p.id,
      lat: p.lat,
      lng: p.lng,
      street: p.street,
      nickname: p.nickname,
      severity: p.severity,
      status: p.status,
      votes: db.votes.filter((v) => v.potholeId === p.id).length,
      photoCount: db.photos.filter((f) => f.potholeId === p.id).length,
      createdAt: p.createdAt,
      repairedAt: p.repairedAt,
    };
  }

  async list() {
    const db = await this.load();
    return db.potholes.map((p) => this.summary(db, p));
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
      photos: db.photos
        .filter((f) => f.potholeId === id)
        .map((f) => ({ id: f.id, createdAt: f.createdAt })),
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
      db.potholes.push({ ...p, id, status: "reported", createdAt: now, repairedAt: null, device });
      db.reports.push({ potholeId: id, kind: "still_there", device, createdAt: now });
      return id;
    });
  }

  addPhoto(potholeId: number, data: Buffer, mime: string, device: string) {
    return this.write(async (db) => {
      const id = ++db.seq.photo;
      await fs.mkdir(path.join(this.dir, "uploads"), { recursive: true });
      await fs.writeFile(path.join(this.dir, "uploads", String(id)), data);
      db.photos.push({ id, potholeId, mime, device, createdAt: new Date().toISOString() });
      return id;
    });
  }

  async getPhoto(photoId: number) {
    const db = await this.load();
    const f = db.photos.find((x) => x.id === photoId);
    if (!f) return null;
    try {
      return { data: await fs.readFile(path.join(this.dir, "uploads", String(photoId))), mime: f.mime };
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
      db.votes.push({ potholeId, device });
      return true;
    });
  }

  addReport(potholeId: number, kind: ReportKind, device: string) {
    return this.write((db) => {
      if (!db.reports.some((r) => r.potholeId === potholeId && r.kind === kind && r.device === device)) {
        db.reports.push({ potholeId, kind, device, createdAt: new Date().toISOString() });
      }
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

  setStatus(potholeId: number, status: Status) {
    return this.write((db) => {
      const p = db.potholes.find((x) => x.id === potholeId);
      if (!p) return;
      p.status = status;
      p.repairedAt = status === "repaired" ? new Date().toISOString() : null;
    });
  }

  async stats() {
    const db = await this.load();
    const devices = new Set([
      ...db.potholes.map((p) => p.device),
      ...db.votes.map((v) => v.device),
      ...db.reports.map((r) => r.device),
      ...db.photos.map((f) => f.device),
    ]);
    return computeStats(await this.list(), db.photos.length, db.votes.length, devices.size);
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
create table if not exists photos (
  id serial primary key,
  pothole_id int not null references potholes(id) on delete cascade,
  mime text not null,
  data bytea not null,
  device text not null,
  created_at timestamptz not null default now()
);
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
select p.id, p.lat, p.lng, p.street, p.nickname, p.severity, p.status, p.created_at, p.repaired_at,
  (select count(*) from votes v where v.pothole_id = p.id)::int as votes,
  (select count(*) from photos f where f.pothole_id = p.id)::int as photo_count
from potholes p`;

type Row = Record<string, any>;
const toSummary = (r: Row): PotholeSummary => ({
  id: r.id,
  lat: r.lat,
  lng: r.lng,
  street: r.street,
  nickname: r.nickname,
  severity: r.severity,
  status: r.status,
  votes: r.votes,
  photoCount: r.photo_count,
  createdAt: new Date(r.created_at).toISOString(),
  repairedAt: r.repaired_at ? new Date(r.repaired_at).toISOString() : null,
});

class PgStore implements Store {
  private pool: Pool;
  private ready: Promise<unknown>;

  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: false }, max: 5 });
    this.ready = this.pool.query(SCHEMA);
  }

  private async q(sql: string, params: unknown[] = []) {
    await this.ready;
    return (await this.pool.query(sql, params)).rows;
  }

  async list() {
    return (await this.q(SUMMARY_SQL + " order by p.id")).map(toSummary);
  }

  async get(id: number, device: string): Promise<PotholeDetail | null> {
    const [row] = await this.q(SUMMARY_SQL + " where p.id = $1", [id]);
    if (!row) return null;
    const [extra] = await this.q(
      `select p.description,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'still_there')::int as still_there,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'fixed')::int as fixed,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'damage')::int as damage,
        exists(select 1 from votes v where v.pothole_id = p.id and v.device = $2) as my_vote,
        exists(select 1 from reports r where r.pothole_id = p.id and r.device = $2 and r.kind = 'still_there') as my_still,
        exists(select 1 from reports r where r.pothole_id = p.id and r.device = $2 and r.kind = 'fixed') as my_fixed
       from potholes p where p.id = $1`,
      [id, device],
    );
    const photos = await this.q("select id, created_at from photos where pothole_id = $1 order by id", [id]);
    return {
      ...toSummary(row),
      description: extra.description,
      stillThereCount: extra.still_there,
      fixedCount: extra.fixed,
      damageReports: extra.damage,
      photos: photos.map((f) => ({ id: f.id, createdAt: new Date(f.created_at).toISOString() })),
      mine: { voted: extra.my_vote, stillThere: extra.my_still, fixed: extra.my_fixed },
    };
  }

  async create(p: NewPothole, device: string) {
    const [row] = await this.q(
      `insert into potholes (lat, lng, street, nickname, description, severity, device)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [p.lat, p.lng, p.street, p.nickname, p.description, p.severity, device],
    );
    await this.q("insert into reports (pothole_id, kind, device) values ($1, 'still_there', $2) on conflict do nothing", [
      row.id,
      device,
    ]);
    return row.id as number;
  }

  async addPhoto(potholeId: number, data: Buffer, mime: string, device: string) {
    const [row] = await this.q(
      "insert into photos (pothole_id, mime, data, device) values ($1,$2,$3,$4) returning id",
      [potholeId, mime, data, device],
    );
    return row.id as number;
  }

  async getPhoto(photoId: number) {
    const [row] = await this.q("select data, mime from photos where id = $1", [photoId]);
    return row ? { data: row.data as Buffer, mime: row.mime as string } : null;
  }

  async toggleVote(potholeId: number, device: string) {
    const del = await this.q("delete from votes where pothole_id = $1 and device = $2 returning 1", [potholeId, device]);
    if (del.length) return false;
    await this.q("insert into votes (pothole_id, device) values ($1,$2) on conflict do nothing", [potholeId, device]);
    return true;
  }

  async addReport(potholeId: number, kind: ReportKind, device: string) {
    await this.q("insert into reports (pothole_id, kind, device) values ($1,$2,$3) on conflict do nothing", [
      potholeId,
      kind,
      device,
    ]);
    const [r] = await this.q(
      `select p.status,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'still_there')::int as still_there,
        (select count(*) from reports r where r.pothole_id = p.id and r.kind = 'fixed')::int as fixed
       from potholes p where p.id = $1`,
      [potholeId],
    );
    if (!r) return;
    const next = nextStatus(r.status, r.still_there, r.fixed);
    if (next !== r.status) await this.setStatus(potholeId, next);
  }

  async setStatus(potholeId: number, status: Status) {
    await this.q(
      "update potholes set status = $2, repaired_at = case when $2 = 'repaired' then now() else null end where id = $1",
      [potholeId, status],
    );
  }

  async stats() {
    const [c] = await this.q(`select
      (select count(*) from photos)::int as photos,
      (select count(*) from votes)::int as votes,
      (select count(distinct device) from (
        select device from potholes union select device from votes
        union select device from reports union select device from photos) d)::int as contributors`);
    return computeStats(await this.list(), c.photos, c.votes, c.contributors);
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
