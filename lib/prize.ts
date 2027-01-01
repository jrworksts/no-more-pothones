import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { Pool } from "pg";
import { PRIZE_TERMS } from "./prizeTerms";

/* ------------------------------------------------------------------
 * Launch prize: a gift code, emailed on the spot, for the first
 * PRIZE_LIMIT players who finish the starter missions. One claim per
 * email and per device. Claims with an empty code are from before the
 * switch: those players were promised a $10 gift card.
 * ------------------------------------------------------------------ */

export const PRIZE = {
  limit: Number(process.env.PRIZE_LIMIT) || 50,
  name: "$10 Gift Code to The Exchange",
  terms: PRIZE_TERMS,
  address: "224 N Mesquite St, Corpus Christi, TX 78401",
  url: "https://www.theexchangecc.com",
  /** Server only until a player has won: never put it in a public response. */
  code: process.env.PRIZE_CODE || "NOPOTHOLES",
  open: process.env.PRIZE !== "off",
};

export interface Claim {
  id: number;
  email: string;
  name: string;
  device: string;
  ip: string;
  /** The code this player won. Empty on claims made when the prize was a gift card. */
  code: string;
  sent: boolean;
  createdAt: string;
}

export type ClaimResult = { ok: true; claim: Claim; place: number } | { ok: false; reason: "gone" | "email" | "device" | "ip" };

interface PrizeDb {
  count(): Promise<number>;
  byDevice(device: string): Promise<Claim | null>;
  claim(c: Omit<Claim, "id" | "sent" | "createdAt">, limit: number, perIp: number): Promise<ClaimResult>;
  list(): Promise<Claim[]>;
  get(id: number): Promise<Claim | null>;
  setSent(id: number, sent: boolean): Promise<void>;
  remove(id: number): Promise<void>;
}

class PgPrize implements PrizeDb {
  private pool: Pool;
  private ready: Promise<unknown>;
  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local || internal ? undefined : { rejectUnauthorized: false }, max: 2 });
    this.ready = this.pool.query(`
      create table if not exists prize_claims (
        id serial primary key,
        email text not null unique,
        name text not null default '',
        device text not null unique,
        ip text not null default '',
        sent boolean not null default false,
        created_at timestamptz not null default now()
      );
      alter table prize_claims add column if not exists code text not null default '';`);
  }
  private async q(sql: string, args: unknown[] = []) {
    await this.ready;
    return (await this.pool.query(sql, args)).rows;
  }
  async count() {
    const [r] = await this.q("select count(*)::int as n from prize_claims");
    return r.n as number;
  }
  async byDevice(device: string) {
    const [r] = await this.q("select * from prize_claims where device = $1", [device]);
    return r ? row(r) : null;
  }
  async claim(c: Omit<Claim, "id" | "sent" | "createdAt">, limit: number, perIp: number): Promise<ClaimResult> {
    await this.ready;
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      await client.query("lock table prize_claims in exclusive mode");
      const q = async (sql: string, args: unknown[]) => (await client.query(sql, args)).rows;
      const fail = async (reason: "gone" | "email" | "device" | "ip"): Promise<ClaimResult> => {
        await client.query("rollback");
        return { ok: false, reason };
      };
      if ((await q("select 1 from prize_claims where email = $1", [c.email])).length) return fail("email");
      if ((await q("select 1 from prize_claims where device = $1", [c.device])).length) return fail("device");
      const [{ n }] = await q("select count(*)::int as n from prize_claims", []);
      if (n >= limit) return fail("gone");
      const [{ m }] = await q("select count(*)::int as m from prize_claims where ip = $1", [c.ip]);
      if (c.ip && m >= perIp) return fail("ip");
      const [r] = await q("insert into prize_claims (email, name, device, ip, code) values ($1,$2,$3,$4,$5) returning *", [c.email, c.name, c.device, c.ip, c.code]);
      await client.query("commit");
      return { ok: true, claim: row(r), place: n + 1 };
    } catch (e) {
      await client.query("rollback").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  async list() {
    return (await this.q("select * from prize_claims order by id")).map(row);
  }
  async get(id: number) {
    const [r] = await this.q("select * from prize_claims where id = $1", [id]);
    return r ? row(r) : null;
  }
  async setSent(id: number, sent: boolean) {
    await this.q("update prize_claims set sent = $2 where id = $1", [id, sent]);
  }
  async remove(id: number) {
    await this.q("delete from prize_claims where id = $1", [id]);
  }
}

function row(r: Record<string, unknown>): Claim {
  return {
    id: r.id as number,
    email: r.email as string,
    name: (r.name as string) || "",
    device: r.device as string,
    ip: (r.ip as string) || "",
    code: (r.code as string) || "",
    sent: Boolean(r.sent),
    createdAt: new Date(r.created_at as string).toISOString(),
  };
}

class JsonPrize implements PrizeDb {
  private file = path.join(process.cwd(), "data", "prizes.json");
  private queue: Promise<unknown> = Promise.resolve();
  private async load(): Promise<Claim[]> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch {
      return [];
    }
  }
  private write<T>(fn: (list: Claim[]) => T | Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const list = await this.load();
      const out = await fn(list);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file, JSON.stringify(list, null, 1));
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }
  async count() {
    return (await this.load()).length;
  }
  async byDevice(device: string) {
    return (await this.load()).find((c) => c.device === device) ?? null;
  }
  claim(c: Omit<Claim, "id" | "sent" | "createdAt">, limit: number, perIp: number) {
    return this.write((list): ClaimResult => {
      if (list.some((x) => x.email === c.email)) return { ok: false, reason: "email" };
      if (list.some((x) => x.device === c.device)) return { ok: false, reason: "device" };
      if (list.length >= limit) return { ok: false, reason: "gone" };
      if (c.ip && list.filter((x) => x.ip === c.ip).length >= perIp) return { ok: false, reason: "ip" };
      const claim: Claim = { ...c, id: Math.max(0, ...list.map((x) => x.id)) + 1, sent: false, createdAt: new Date().toISOString() };
      list.push(claim);
      return { ok: true, claim, place: list.length };
    });
  }
  async list() {
    return this.load();
  }
  async get(id: number) {
    return (await this.load()).find((c) => c.id === id) ?? null;
  }
  setSent(id: number, sent: boolean) {
    return this.write((list) => {
      const c = list.find((x) => x.id === id);
      if (c) c.sent = sent;
    });
  }
  remove(id: number) {
    return this.write((list) => {
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list.splice(i, 1);
    });
  }
}

const g = globalThis as unknown as { __nmpPrize?: PrizeDb };
export function prizeDb(): PrizeDb {
  return (g.__nmpPrize ??= process.env.DATABASE_URL ? new PgPrize(process.env.DATABASE_URL) : new JsonPrize());
}
