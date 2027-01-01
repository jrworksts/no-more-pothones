import "server-only";
import { createHash } from "crypto";
import { Pool } from "pg";

/**
 * First-party visit counting, separate from Google Analytics (see lib/client.ts). No IP addresses,
 * no fingerprinting: each browser is a hashed copy of the anonymous device cookie, and each
 * event is stored at most once per browser per day. That is enough to answer
 * "do people come back?" and "which ad brought them?".
 */
export const EVENTS = [
  "visit", // opened the site
  "start", // tapped Get started
  "explained", // finished the walkthrough
  "scan_yes", // let the map find potholes near them
  "scan_no",
  "locate", // used their location
  "find_street", // searched their street
  "vote",
  "check", // still there / fixed
  "report",
  "photo",
  "share",
  "follow",
  "fix_mission", // took an "Is it fixed?" mission
  "feedback", // sent feedback about the site
  "install_guide", // opened the add to home screen guide
  "install_open_browser", // left an in-app browser to add it
  "installed", // opened or installed the app
  // Starter missions: taken or skipped
  "accept_vote",
  "skip_vote",
  "accept_check",
  "skip_check",
  "accept_install",
  "skip_install",
  "accept_report",
  "skip_report",
  "camera_report", // started a report with a photo
  "camera_skip",
  "prize_claim", // claimed a gift code
  "push_on", // turned on phone alerts
  "streak3",
  "streak7",
  "streak30",
] as const;
export type AnalyticsEvent = (typeof EVENTS)[number];
const ACTIONS: AnalyticsEvent[] = ["vote", "check", "report", "photo"];

const TZ = "America/Chicago";
export const today = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const visitorOf = (device: string) =>
  createHash("sha256").update(`nmp-analytics:${device}`).digest("hex").slice(0, 20);
export const cleanSource = (s: unknown) =>
  typeof s === "string" ? s.toLowerCase().replace(/[^a-z0-9._\-/]/g, "").slice(0, 60) || "direct" : "direct";

interface Row {
  day: string;
  visitor: string;
  event: string;
  source: string;
}

export interface Summary {
  days: number;
  visitors: number;
  returned: number;
  acted: number;
  daily: { day: string; visitors: number; new: number; returning: number }[];
  sources: { source: string; visitors: number; returned: number; acted: number }[];
  funnel: { event: string; visitors: number }[];
}

/** Turns raw rows (one per visitor/day/event) into the admin summary. */
function summarize(rows: Row[], days: number): Summary {
  const first = new Map<string, string>(); // visitor -> first day seen
  const src = new Map<string, string>(); // visitor -> first-touch source
  const daysSeen = new Map<string, Set<string>>();
  const acted = new Set<string>();
  const byEvent = new Map<string, Set<string>>();
  for (const r of [...rows].sort((a, b) => a.day.localeCompare(b.day))) {
    if (!first.has(r.visitor)) first.set(r.visitor, r.day);
    if (!src.has(r.visitor) || src.get(r.visitor) === "direct") src.set(r.visitor, r.source);
    if (!daysSeen.has(r.visitor)) daysSeen.set(r.visitor, new Set());
    daysSeen.get(r.visitor)!.add(r.day);
    if (ACTIONS.includes(r.event as AnalyticsEvent)) acted.add(r.visitor);
    if (!byEvent.has(r.event)) byEvent.set(r.event, new Set());
    byEvent.get(r.event)!.add(r.visitor);
  }
  const visitors = [...first.keys()];
  const came = (v: string) => (daysSeen.get(v)?.size ?? 0) > 1;

  const perDay = new Map<string, Set<string>>();
  for (const [v, ds] of daysSeen) for (const d of ds) (perDay.get(d) ?? perDay.set(d, new Set()).get(d)!).add(v);
  const daily = [...perDay.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, vs]) => {
      const n = [...vs].filter((v) => first.get(v) === day).length;
      return { day, visitors: vs.size, new: n, returning: vs.size - n };
    });

  const bySrc = new Map<string, { visitors: number; returned: number; acted: number }>();
  for (const v of visitors) {
    const s = src.get(v) || "direct";
    const e = bySrc.get(s) ?? { visitors: 0, returned: 0, acted: 0 };
    e.visitors++;
    if (came(v)) e.returned++;
    if (acted.has(v)) e.acted++;
    bySrc.set(s, e);
  }

  return {
    days,
    visitors: visitors.length,
    returned: visitors.filter(came).length,
    acted: acted.size,
    daily,
    sources: [...bySrc.entries()].map(([source, e]) => ({ source, ...e })).sort((a, b) => b.visitors - a.visitors),
    funnel: EVENTS.map((event) => ({ event, visitors: byEvent.get(event)?.size ?? 0 })),
  };
}

const SCHEMA = `
create table if not exists analytics_events (
  day date not null,
  visitor text not null,
  event text not null,
  source text not null default 'direct',
  created_at timestamptz not null default now(),
  primary key (day, visitor, event)
);`;

class Analytics {
  private pool: Pool | null = null;
  private ready: Promise<unknown> | null = null;
  private memory: Row[] = []; // used when there is no DATABASE_URL (local dev)

  constructor(url?: string) {
    if (!url) return;
    const local = /localhost|127\.0\.0\.1/.test(url);
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local || internal ? undefined : { rejectUnauthorized: false }, max: 2 });
  }

  private async db() {
    if (!this.pool) return null;
    if (!this.ready) this.ready = this.pool.query(SCHEMA).catch((e) => ((this.ready = null), Promise.reject(e)));
    await this.ready;
    return this.pool;
  }

  async record(device: string, event: AnalyticsEvent, source: string) {
    const row = { day: today(), visitor: visitorOf(device), event, source };
    const db = await this.db();
    if (!db) {
      if (!this.memory.some((r) => r.day === row.day && r.visitor === row.visitor && r.event === row.event)) this.memory.push(row);
      return;
    }
    await db.query(
      "insert into analytics_events (day, visitor, event, source) values ($1, $2, $3, $4) on conflict do nothing",
      [row.day, row.visitor, row.event, row.source],
    );
  }

  async summary(days = 30): Promise<Summary> {
    const since = today(new Date(Date.now() - (days - 1) * 86400000));
    const db = await this.db();
    const rows: Row[] = db
      ? (
          await db.query(
            "select to_char(day, 'YYYY-MM-DD') as day, visitor, event, source from analytics_events where day >= $1",
            [since],
          )
        ).rows
      : this.memory.filter((r) => r.day >= since);
    return summarize(rows, days);
  }
}

const g = globalThis as unknown as { __nmpAnalytics?: Analytics };
export function analytics() {
  if (!g.__nmpAnalytics) g.__nmpAnalytics = new Analytics(process.env.DATABASE_URL);
  return g.__nmpAnalytics;
}
