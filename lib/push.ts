import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { Pool } from "pg";
import webpush from "web-push";
import { changeLine, onlyOffList } from "./alerts";
import { getStore } from "./store";

/**
 * Web push for followed potholes. Works in Android browsers and in the installed
 * app on iPhone (iOS 16.4+). VAPID keys are made once and kept in the database,
 * so there is nothing to configure.
 */

type Seen = Record<string, { s: string; t: string }>;
export interface PushSub {
  endpoint: string;
  sub: webpush.PushSubscription;
  seen: Seen;
}

interface PushDb {
  keys(): Promise<{ publicKey: string; privateKey: string }>;
  save(sub: webpush.PushSubscription, follows: number[], current: Map<number, { s: string; t: string }>): Promise<void>;
  remove(endpoint: string): Promise<void>;
  all(): Promise<PushSub[]>;
  mark(endpoint: string, seen: Seen): Promise<void>;
}

function merge(prev: Seen, follows: number[], current: Map<number, { s: string; t: string }>): Seen {
  const out: Seen = {};
  for (const id of follows.slice(0, 300)) {
    const cur = current.get(id);
    if (!cur) continue;
    out[id] = prev[id] ?? cur; // keep what they last heard about; start new follows at "now"
  }
  return out;
}

class PgPush implements PushDb {
  private pool: Pool;
  private ready: Promise<unknown>;
  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local || internal ? undefined : { rejectUnauthorized: false }, max: 2 });
    this.ready = this.pool.query(`
      create table if not exists push_keys (id int primary key default 1, public_key text not null, private_key text not null);
      create table if not exists push_subs (
        endpoint text primary key,
        sub jsonb not null,
        seen jsonb not null default '{}',
        updated_at timestamptz not null default now()
      );`);
  }
  private async q(sql: string, params: unknown[] = []) {
    await this.ready;
    return (await this.pool.query(sql, params)).rows;
  }
  async keys() {
    const [row] = await this.q("select public_key, private_key from push_keys where id = 1");
    if (row) return { publicKey: row.public_key, privateKey: row.private_key };
    const k = webpush.generateVAPIDKeys();
    await this.q("insert into push_keys (id, public_key, private_key) values (1, $1, $2) on conflict (id) do nothing", [k.publicKey, k.privateKey]);
    const [again] = await this.q("select public_key, private_key from push_keys where id = 1");
    return { publicKey: again.public_key, privateKey: again.private_key };
  }
  async save(sub: webpush.PushSubscription, follows: number[], current: Map<number, { s: string; t: string }>) {
    const [row] = await this.q("select seen from push_subs where endpoint = $1", [sub.endpoint]);
    const seen = merge(row?.seen ?? {}, follows, current);
    await this.q(
      `insert into push_subs (endpoint, sub, seen) values ($1, $2, $3)
       on conflict (endpoint) do update set sub = excluded.sub, seen = excluded.seen, updated_at = now()`,
      [sub.endpoint, JSON.stringify(sub), JSON.stringify(seen)],
    );
  }
  async remove(endpoint: string) {
    await this.q("delete from push_subs where endpoint = $1", [endpoint]);
  }
  async all() {
    return (await this.q("select endpoint, sub, seen from push_subs")) as PushSub[];
  }
  async mark(endpoint: string, seen: Seen) {
    await this.q("update push_subs set seen = $2 where endpoint = $1", [endpoint, JSON.stringify(seen)]);
  }
}

class JsonPush implements PushDb {
  private file = path.join(process.cwd(), "data", "push.json");
  private db: { keys?: { publicKey: string; privateKey: string }; subs: PushSub[] } | null = null;
  private async load() {
    if (!this.db) this.db = await fs.readFile(this.file, "utf8").then(JSON.parse).catch(() => ({ subs: [] }));
    return this.db!;
  }
  private async write() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.db));
  }
  async keys() {
    const db = await this.load();
    if (!db.keys) {
      db.keys = webpush.generateVAPIDKeys();
      await this.write();
    }
    return db.keys;
  }
  async save(sub: webpush.PushSubscription, follows: number[], current: Map<number, { s: string; t: string }>) {
    const db = await this.load();
    const prev = db.subs.find((s) => s.endpoint === sub.endpoint);
    const seen = merge(prev?.seen ?? {}, follows, current);
    db.subs = [...db.subs.filter((s) => s.endpoint !== sub.endpoint), { endpoint: sub.endpoint, sub, seen }];
    await this.write();
  }
  async remove(endpoint: string) {
    const db = await this.load();
    db.subs = db.subs.filter((s) => s.endpoint !== endpoint);
    await this.write();
  }
  async all() {
    return (await this.load()).subs;
  }
  async mark(endpoint: string, seen: Seen) {
    const db = await this.load();
    const s = db.subs.find((x) => x.endpoint === endpoint);
    if (s) s.seen = seen;
    await this.write();
  }
}

const g = globalThis as unknown as { __nmpPush?: PushDb };
export function pushDb(): PushDb {
  if (!g.__nmpPush) g.__nmpPush = process.env.DATABASE_URL ? new PgPush(process.env.DATABASE_URL) : new JsonPush();
  return g.__nmpPush;
}

const SITE = process.env.SITE_URL || "https://nomorepotholescc.com";
async function ready() {
  const k = await pushDb().keys();
  webpush.setVapidDetails(SITE, k.publicKey, k.privateKey);
  return k;
}

export async function publicKey() {
  return (await pushDb().keys()).publicKey;
}

export async function currentStates() {
  const list = await getStore().list();
  return { list, map: new Map(list.map((p) => [p.id, { s: p.status as string, t: p.ticketStatus as string }])) };
}

export async function sendPush(sub: webpush.PushSubscription, payload: Record<string, unknown>) {
  await ready();
  try {
    await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 86400 });
    return true;
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) await pushDb().remove(sub.endpoint);
    else console.error("[push]", code, (e as Error).message);
    return false;
  }
}

let running = false;
/** Pushes a note for every followed pothole whose status or work order changed. */
export async function runPush() {
  if (running) return 0;
  running = true;
  let sent = 0;
  try {
    const db = pushDb();
    const subs = await db.all();
    if (!subs.length) return 0;
    const { list } = await currentStates();
    const byId = new Map(list.map((p) => [p.id, p]));
    for (const s of subs) {
      const seen = { ...s.seen };
      let changed = false;
      // Potholes leave the city's list in batches: one note for all of them.
      const off = Object.entries(s.seen).flatMap(([id, last]) => {
        const p = byId.get(Number(id));
        return p && onlyOffList(p, last.s, last.t) ? [p] : [];
      });
      const batch = off.length > 1;
      if (batch && (await sendPush(s.sub, { title: `🔎 Are they fixed?`, body: `${off.length} potholes you follow came off the city's work list. Go see if they're really gone.`, url: `/?p=${off[0].id}`, tag: "off-list" }))) sent++;
      for (const [id, last] of Object.entries(s.seen)) {
        const p = byId.get(Number(id));
        if (!p) continue;
        if (p.status === last.s && p.ticketStatus === last.t) continue;
        const line = changeLine(p, last.s, last.t);
        seen[id] = { s: p.status, t: p.ticketStatus };
        changed = true;
        if (!line || (batch && onlyOffList(p, last.s, last.t))) continue;
        const name = p.nickname || p.street || `Pothole #${p.id}`;
        const fixed = p.status === "repaired";
        if (await sendPush(s.sub, { title: fixed ? `✅ Fixed: ${name}` : `🚧 Update: ${name}`, body: line, url: `/?p=${p.id}`, tag: `p${p.id}` })) sent++;
      }
      if (changed) await db.mark(s.endpoint, seen);
    }
  } finally {
    running = false;
  }
  if (sent) console.log(`[push] sent ${sent}`);
  return sent;
}
