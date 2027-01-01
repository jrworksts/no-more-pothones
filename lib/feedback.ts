import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { Pool } from "pg";
import type { FeedbackKind } from "./types";

/* ------------------------------------------------------------------
 * Visitor feedback about the site itself. Private: only /admin reads it.
 * ------------------------------------------------------------------ */

export interface Feedback {
  id: number;
  kind: FeedbackKind;
  message: string;
  email: string;
  /** Screen they were on, and "iPhone" / "Android" / "Computer". */
  screen: string;
  platform: string;
  device: string;
  done: boolean;
  /** When the team last emailed an answer, and what it said. */
  repliedAt: string | null;
  reply: string;
  createdAt: string;
}
export type NewFeedback = Omit<Feedback, "id" | "done" | "repliedAt" | "reply" | "createdAt">;

export const PER_DEVICE_DAY = 10;
/** Site-wide brake, so a bot that changes address can't fill the database or the mailbox. */
export const PER_DAY = 1000;
export const EMAILS_PER_DAY = 15;

interface FeedbackDb {
  /** How many arrived in the last 24 hours: from this device, and in total. */
  recent(device: string): Promise<{ mine: number; total: number }>;
  add(f: NewFeedback): Promise<Feedback>;
  /** Newest first, open ones before done ones. */
  list(limit: number): Promise<{ items: Feedback[]; total: number; open: number }>;
  get(id: number): Promise<Feedback | null>;
  setDone(id: number, done: boolean): Promise<void>;
  /** Records the answer and files the note away. */
  setReplied(id: number, reply: string): Promise<void>;
  remove(id: number): Promise<void>;
}

class PgFeedback implements FeedbackDb {
  private pool: Pool;
  private ready: Promise<unknown> | null = null;
  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local || internal ? undefined : { rejectUnauthorized: false }, max: 2 });
  }
  private async q(sql: string, args: unknown[] = []) {
    this.ready ??= this.pool
      .query(
        `create table if not exists feedback (
          id serial primary key,
          kind text not null,
          message text not null default '',
          email text not null default '',
          screen text not null default '',
          platform text not null default '',
          device text not null default '',
          done boolean not null default false,
          created_at timestamptz not null default now()
        );
        alter table feedback add column if not exists replied_at timestamptz;
        alter table feedback add column if not exists reply text not null default '';
        create index if not exists feedback_created on feedback (created_at);`,
      )
      .catch((e) => {
        this.ready = null;
        throw e;
      });
    await this.ready;
    return (await this.pool.query(sql, args)).rows;
  }
  async recent(device: string) {
    const [r] = await this.q(
      "select count(*)::int as total, (count(*) filter (where device = $1))::int as mine from feedback where created_at > now() - interval '1 day'",
      [device],
    );
    return { mine: r.mine as number, total: r.total as number };
  }
  async add(f: NewFeedback) {
    const [r] = await this.q(
      "insert into feedback (kind, message, email, screen, platform, device) values ($1,$2,$3,$4,$5,$6) returning *",
      [f.kind, f.message, f.email, f.screen, f.platform, f.device],
    );
    return row(r);
  }
  async list(limit: number) {
    const [items, [n]] = await Promise.all([
      this.q("select * from feedback order by done, id desc limit $1", [limit]),
      this.q("select count(*)::int as total, (count(*) filter (where not done))::int as open from feedback"),
    ]);
    return { items: items.map(row), total: n.total as number, open: n.open as number };
  }
  async get(id: number) {
    const [r] = await this.q("select * from feedback where id = $1", [id]);
    return r ? row(r) : null;
  }
  async setReplied(id: number, reply: string) {
    await this.q("update feedback set replied_at = now(), reply = $2, done = true where id = $1", [id, reply]);
  }
  async setDone(id: number, done: boolean) {
    await this.q("update feedback set done = $2 where id = $1", [id, done]);
  }
  async remove(id: number) {
    await this.q("delete from feedback where id = $1", [id]);
  }
}

function row(r: Record<string, unknown>): Feedback {
  return {
    id: r.id as number,
    kind: r.kind as FeedbackKind,
    message: r.message as string,
    email: r.email as string,
    screen: r.screen as string,
    platform: r.platform as string,
    device: r.device as string,
    done: Boolean(r.done),
    repliedAt: r.replied_at ? new Date(r.replied_at as string).toISOString() : null,
    reply: r.reply as string,
    createdAt: new Date(r.created_at as string).toISOString(),
  };
}

/** Local development without a database. */
class JsonFeedback implements FeedbackDb {
  private file = path.join(process.cwd(), "data", "feedback.json");
  private queue: Promise<unknown> = Promise.resolve();
  private async load(): Promise<Feedback[]> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch {
      return [];
    }
  }
  private write<T>(fn: (list: Feedback[]) => T): Promise<T> {
    const run = this.queue.then(async () => {
      const list = await this.load();
      const out = fn(list);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file, JSON.stringify(list, null, 1));
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }
  async recent(device: string) {
    const day = (await this.load()).filter((f) => Date.now() - Date.parse(f.createdAt) < 86400000);
    return { mine: day.filter((f) => f.device === device).length, total: day.length };
  }
  add(f: NewFeedback) {
    return this.write((list) => {
      const item: Feedback = { ...f, id: Math.max(0, ...list.map((x) => x.id)) + 1, done: false, repliedAt: null, reply: "", createdAt: new Date().toISOString() };
      list.push(item);
      return item;
    });
  }
  async list(limit: number) {
    const all = await this.load();
    const items = [...all].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id).slice(0, limit);
    return { items, total: all.length, open: all.filter((f) => !f.done).length };
  }
  async get(id: number) {
    return (await this.load()).find((f) => f.id === id) ?? null;
  }
  setReplied(id: number, reply: string) {
    return this.write((list) => {
      const f = list.find((x) => x.id === id);
      if (f) Object.assign(f, { repliedAt: new Date().toISOString(), reply, done: true });
    });
  }
  setDone(id: number, done: boolean) {
    return this.write((list) => {
      const f = list.find((x) => x.id === id);
      if (f) f.done = done;
    });
  }
  remove(id: number) {
    return this.write((list) => {
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list.splice(i, 1);
    });
  }
}

const g = globalThis as unknown as { __nmpFeedback?: FeedbackDb };
export function feedbackDb(): FeedbackDb {
  return (g.__nmpFeedback ??= process.env.DATABASE_URL ? new PgFeedback(process.env.DATABASE_URL) : new JsonFeedback());
}
