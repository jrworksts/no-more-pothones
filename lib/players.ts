import "server-only";
import { createHash, randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { Pool } from "pg";
import { getStore } from "./store";
import type { BountyKind } from "./types";
import { Activity, LeaderRow, Leaderboard, Period, Score, TOP, autoName, nameKey, scorePlayers, weekOf } from "./leaderboard";

/* ------------------------------------------------------------------
 * Player profiles for the leaderboard: a public name, the devices that
 * belong to the same player, and props from other players. No sign-in.
 * ------------------------------------------------------------------ */

/** Devices one player can join together (phone browser, installed app, computer...). */
const MAX_LINKS = 4;

/** Device ids work like passwords, so everything public uses this one-way id instead. */
export const publicId = (device: string) => createHash("sha256").update(`nmp-player:${device}`).digest("hex").slice(0, 16);

interface Profile {
  id: string;
  device: string;
  name: string;
  hidden: boolean;
  linkKey: string;
}
interface Prop {
  from: string;
  to: string;
  week: string;
}
/** A reward for one feedback note: a real bug we fixed, or an idea we built. */
interface Bounty {
  feedbackId: number;
  /** Missing on rewards saved before ideas counted: those were all bugs. */
  kind?: BountyKind;
  device: string;
  at: string;
}
interface PlayersDb {
  profiles(): Promise<Profile[]>;
  /** Linked device -> the player's main device. */
  links(): Promise<Map<string, string>>;
  ensure(device: string): Promise<Profile>;
  byKey(linkKey: string): Promise<Profile | null>;
  /** False when someone else has the name. */
  setName(device: string, name: string): Promise<boolean>;
  setHidden(id: string, hidden: boolean): Promise<void>;
  clearName(id: string): Promise<void>;
  link(device: string, owner: string): Promise<void>;
  props(): Promise<Prop[]>;
  addProp(p: Prop): Promise<void>;
  bounties(): Promise<Bounty[]>;
  /** Once per note: false when it was already paid. */
  addBounty(feedbackId: number, device: string, kind: BountyKind): Promise<boolean>;
}

const SCHEMA = `
create table if not exists players (
  id text primary key,
  device text not null unique,
  name text not null default '',
  name_key text unique,
  hidden boolean not null default false,
  link_key text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists player_links (
  device text primary key,
  owner text not null,
  created_at timestamptz not null default now()
);
create table if not exists player_props (
  from_device text not null,
  to_player text not null,
  week date not null,
  created_at timestamptz not null default now(),
  primary key (from_device, to_player, week)
);
create table if not exists player_bounties (
  feedback_id int primary key,
  device text not null,
  created_at timestamptz not null default now()
);
alter table player_bounties add column if not exists kind text not null default 'bug';`;

class PgPlayers implements PlayersDb {
  private pool: Pool;
  private ready: Promise<unknown> | null = null;
  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local || internal ? undefined : { rejectUnauthorized: false }, max: 2 });
  }
  private async q(sql: string, args: unknown[] = []) {
    this.ready ??= this.pool.query(SCHEMA);
    try {
      await this.ready;
    } catch (e) {
      this.ready = null; // Database not up yet: try the tables again next time.
      throw e;
    }
    return (await this.pool.query(sql, args)).rows;
  }
  private row = (r: Record<string, unknown>): Profile => ({
    id: r.id as string,
    device: r.device as string,
    name: r.name as string,
    hidden: r.hidden as boolean,
    linkKey: r.link_key as string,
  });
  async profiles() {
    return (await this.q("select * from players")).map(this.row);
  }
  async links() {
    return new Map((await this.q("select device, owner from player_links")).map((r) => [r.device as string, r.owner as string]));
  }
  async ensure(device: string) {
    await this.q("insert into players (id, device, link_key) values ($1,$2,$3) on conflict do nothing", [publicId(device), device, randomUUID()]);
    return this.row((await this.q("select * from players where device = $1", [device]))[0]);
  }
  async byKey(linkKey: string) {
    const [r] = await this.q("select * from players where link_key = $1", [linkKey]);
    return r ? this.row(r) : null;
  }
  async setName(device: string, name: string) {
    await this.ensure(device);
    try {
      await this.q("update players set name = $2, name_key = $3 where device = $1", [device, name, nameKey(name)]);
      return true;
    } catch (e) {
      if ((e as { code?: string }).code === "23505") return false;
      throw e;
    }
  }
  async setHidden(id: string, hidden: boolean) {
    await this.q("update players set hidden = $2 where id = $1", [id, hidden]);
  }
  async clearName(id: string) {
    await this.q("update players set name = '', name_key = null where id = $1", [id]);
  }
  async link(device: string, owner: string) {
    await this.q("update player_links set owner = $2 where owner = $1", [device, owner]);
    await this.q("insert into player_links (device, owner) values ($1,$2) on conflict (device) do update set owner = $2", [device, owner]);
  }
  async props() {
    return (await this.q(`select from_device as "from", to_player as "to", to_char(week, 'YYYY-MM-DD') as week from player_props`)) as Prop[];
  }
  async addProp(p: Prop) {
    await this.q("insert into player_props (from_device, to_player, week) values ($1,$2,$3) on conflict do nothing", [p.from, p.to, p.week]);
  }
  async bounties() {
    return (await this.q("select * from player_bounties")).map((r) => ({ feedbackId: r.feedback_id as number, kind: r.kind as BountyKind, device: r.device as string, at: new Date(r.created_at as string).toISOString() }));
  }
  async addBounty(feedbackId: number, device: string, kind: BountyKind) {
    return (await this.q("insert into player_bounties (feedback_id, device, kind) values ($1,$2,$3) on conflict do nothing returning feedback_id", [feedbackId, device, kind])).length > 0;
  }
}

interface JsonDb {
  players: Profile[];
  links: Record<string, string>;
  props: Prop[];
  bounties?: Bounty[];
}
class JsonPlayers implements PlayersDb {
  private file = path.join(process.cwd(), "data", "players.json");
  private queue: Promise<unknown> = Promise.resolve();
  private async load(): Promise<JsonDb> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch {
      return { players: [], links: {}, props: [] };
    }
  }
  private write<T>(fn: (db: JsonDb) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const db = await this.load();
      const out = fn(db);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file + ".tmp", JSON.stringify(db, null, 1));
      await fs.rename(this.file + ".tmp", this.file);
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }
  private find(db: JsonDb, device: string) {
    let p = db.players.find((x) => x.device === device);
    if (!p) db.players.push((p = { id: publicId(device), device, name: "", hidden: false, linkKey: randomUUID() }));
    return p;
  }
  async profiles() {
    return (await this.load()).players;
  }
  async links() {
    return new Map(Object.entries((await this.load()).links));
  }
  ensure(device: string) {
    return this.write((db) => this.find(db, device));
  }
  async byKey(linkKey: string) {
    return (await this.load()).players.find((p) => p.linkKey === linkKey) ?? null;
  }
  setName(device: string, name: string) {
    return this.write((db) => {
      if (db.players.some((p) => p.device !== device && p.name && nameKey(p.name) === nameKey(name))) return false;
      this.find(db, device).name = name;
      return true;
    });
  }
  setHidden(id: string, hidden: boolean) {
    return this.write((db) => {
      const p = db.players.find((x) => x.id === id);
      if (p) p.hidden = hidden;
    });
  }
  clearName(id: string) {
    return this.write((db) => {
      const p = db.players.find((x) => x.id === id);
      if (p) p.name = "";
    });
  }
  link(device: string, owner: string) {
    return this.write((db) => {
      for (const d of Object.keys(db.links)) if (db.links[d] === device) db.links[d] = owner;
      db.links[device] = owner;
    });
  }
  async props() {
    return (await this.load()).props;
  }
  addProp(p: Prop) {
    return this.write((db) => {
      if (!db.props.some((x) => x.from === p.from && x.to === p.to && x.week === p.week)) db.props.push(p);
    });
  }
  async bounties() {
    return (await this.load()).bounties ?? [];
  }
  addBounty(feedbackId: number, device: string, kind: BountyKind) {
    return this.write((db) => {
      const list = (db.bounties ??= []);
      if (list.some((b) => b.feedbackId === feedbackId)) return false;
      list.push({ feedbackId, kind, device, at: new Date().toISOString() });
      return true;
    });
  }
}

const g = globalThis as unknown as { __nmpPlayers?: PlayersDb };
const db = () => (g.__nmpPlayers ??= process.env.DATABASE_URL ? new PgPlayers(process.env.DATABASE_URL) : new JsonPlayers());

/** The player a device belongs to. */
const ownerOf = async (device: string) => (await db().links()).get(device) ?? device;

const strip = ({ last: _last, ...s }: Score) => s;

export async function leaderboard(period: Period, device: string | null, limit = TOP): Promise<Leaderboard> {
  const [acts, links, profiles, props, bounties] = await Promise.all([getStore().activity(), db().links(), db().profiles(), db().props(), db().bounties()]);
  const rows: Activity[] = [...acts, ...bounties.map((b) => ({ kind: "bounty" as const, device: b.device, potholeId: b.feedbackId, idea: b.kind === "idea", addedBy: "", at: b.at }))];
  const owner = (d: string) => links.get(d) ?? d;
  const week = weekOf();
  const mine = device ? owner(device) : null;
  const byDevice = new Map(profiles.map((p) => [p.device, p]));
  const received = new Map<string, number>();
  const given = new Set<string>();
  for (const p of props) {
    received.set(p.to, (received.get(p.to) || 0) + 1);
    if (p.week === week.key && mine && owner(p.from) === mine) given.add(p.to);
  }
  const row = (d: string, s: Omit<Score, "last">, rank: number | null): LeaderRow => {
    const id = publicId(d);
    return { ...s, id, rank, name: byDevice.get(d)?.name || autoName(id), props: received.get(id) || 0, me: d === mine, propped: given.has(id) };
  };

  // Reporting a pothole (ever, not just this week) is what makes someone a Pothole Warrior.
  const warriors = new Set(rows.filter((r) => r.kind === "report").map((r) => owner(r.device)));
  const scores = scorePlayers(rows, owner, period === "week" ? week.start : 0);
  const ranked = [...scores.entries()]
    .filter(([d, s]) => s.points > 0 && warriors.has(d) && !byDevice.get(d)?.hidden)
    .sort((a, b) => b[1].points - a[1].points || a[1].last - b[1].last)
    .map(([d, s], i) => row(d, strip(s), i + 1));

  let me: Leaderboard["me"] = null;
  if (mine) {
    const i = ranked.findIndex((r) => r.me);
    const score = scores.get(mine);
    const base = ranked[i] ?? row(mine, score ? strip(score) : { points: 0, reports: 0, checks: 0, photos: 0, fixes: 0, votes: 0, bugs: 0, ideas: 0 }, null);
    // Not on the board yet: the next goal is the last player on it.
    const ahead = i > 0 ? ranked[i - 1] : i < 0 && !byDevice.get(mine)?.hidden ? ranked[ranked.length - 1] : undefined;
    me = { ...base, named: Boolean(byDevice.get(mine)?.name), warrior: warriors.has(mine), next: ahead ? { name: ahead.name, gap: ahead.points - base.points + 1 } : null };
  }
  return { period, endsAt: new Date(week.end).toISOString(), total: ranked.length, players: ranked.slice(0, limit), me };
}

export const setPlayerName = async (device: string, name: string) => db().setName(await ownerOf(device), name);

/** Props: one per player per week. Returns why not, or null when it worked. */
export async function giveProps(device: string, to: string): Promise<string | null> {
  const board = await leaderboard("all", device, Infinity);
  // Only warriors can praise, so cleared cookies can't pump someone up.
  if (!board.me?.rank) return "Report your first pothole, then you can give props.";
  const player = board.players.find((p) => p.id === to);
  if (!player) return "That player isn't on the board anymore.";
  if (player.me) return "You can't give yourself props. Nice try.";
  if (!player.propped) await db().addProp({ from: await ownerOf(device), to, week: weekOf().key });
  return null;
}

/* ---------- Bug bounties and idea bonuses ---------- */

/** Pays the device a feedback note came from. True only the first time for each note. */
export const payBounty = (feedbackId: number, device: string, kind: BountyKind = "bug") => db().addBounty(feedbackId, device, kind);

/** Feedback notes that have been paid. */
export const paidNotes = async () => new Set((await db().bounties()).map((b) => b.feedbackId));

/** Notes this player was paid for, from any of their linked devices. */
export async function bountiesOf(device: string): Promise<{ id: number; kind: BountyKind }[]> {
  const [links, all] = await Promise.all([db().links(), db().bounties()]);
  const owner = (d: string) => links.get(d) ?? d;
  return all.filter((b) => owner(b.device) === owner(device)).map((b) => ({ id: b.feedbackId, kind: b.kind ?? "bug" }));
}

/** This player's private key, which joins their other devices to the same score. */
export const linkKeyFor = async (device: string) => (await db().ensure(await ownerOf(device))).linkKey;

export async function linkDevice(device: string, linkKey: string): Promise<boolean> {
  const target = await db().byKey(linkKey);
  if (!target) return false;
  const owner = await ownerOf(target.device);
  const links = await db().links();
  if (device === owner || links.get(device) === owner) return true;
  if ([...links.values()].filter((o) => o === owner).length >= MAX_LINKS) return false;
  // The joined player's old name is freed; the main player's name stays.
  await db().clearName(publicId(device));
  await db().link(device, owner);
  return true;
}

/* ---------- Admin ---------- */

export async function adminPlayers() {
  const [board, profiles, links] = await Promise.all([leaderboard("all", null, Infinity), db().profiles(), db().links()]);
  const hidden = profiles.filter((p) => p.hidden && !links.has(p.device)).map((p) => ({ id: p.id, name: p.name || autoName(p.id), points: 0, reports: 0, checks: 0, photos: 0, fixes: 0, votes: 0, bugs: 0, rank: null, hidden: true }));
  return [...board.players.slice(0, 200).map((p) => ({ ...p, hidden: false })), ...hidden];
}

export async function moderatePlayer(id: string, action: "clear_name" | "hide" | "show") {
  if (action === "clear_name") return db().clearName(id);
  if (action === "show") return db().setHidden(id, false);
  // Players who never picked a name have no profile yet: make one to hang the flag on.
  const [rows, links] = await Promise.all([getStore().activity(), db().links()]);
  const device = rows.map((r) => links.get(r.device) ?? r.device).find((d) => publicId(d) === id);
  if (device) await db().ensure(device);
  await db().setHidden(id, true);
}
