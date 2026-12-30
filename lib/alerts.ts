import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { Pool } from "pg";
import nodemailer, { type Transporter } from "nodemailer";
import { getStore } from "./store";
import type { PotholeSummary, Status, TicketStatus } from "./types";

/* ------------------------------------------------------------------
 * Email alerts for followed potholes. No accounts: an email address
 * follows potholes, and gets a private key that restores progress.
 * Sending is off until SMTP_PASS (and friends) are set.
 * ------------------------------------------------------------------ */

export const SITE = (process.env.SITE_URL || "https://nomorepotholescc.com").replace(/\/$/, "");
const FROM_NAME = process.env.MAIL_FROM_NAME || "No More Potholes";

export function mailEnabled() {
  return Boolean(process.env.SMTP_PASS && process.env.SMTP_USER);
}

const g = globalThis as unknown as { __nmpMailer?: Transporter; __nmpAlerts?: AlertDb };

function mailer() {
  if (!g.__nmpMailer) {
    const port = Number(process.env.SMTP_PORT) || 465;
    g.__nmpMailer = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port,
      secure: port === 465,
      // Greet the server with a real domain. Render's hostname has no dot, so nodemailer would say
      // "EHLO [127.0.0.1]", and Bluehost/HostGator's outbound filter (fightspamHG) silently drops that mail.
      name: process.env.SMTP_HELO || (process.env.SMTP_USER || "").split("@")[1] || undefined,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return g.__nmpMailer;
}

async function send(to: string, subject: string, html: string, text: string, unsubscribe: string) {
  await mailer().sendMail({
    from: { name: FROM_NAME, address: process.env.MAIL_FROM || process.env.SMTP_USER! },
    replyTo: process.env.MAIL_REPLY_TO || undefined,
    to,
    subject,
    html,
    text,
    headers: { "List-Unsubscribe": `<${unsubscribe}>` },
  });
}

/** Plain one-off email (no unsubscribe list), e.g. a prize confirmation. */
export async function sendPlain(to: string, subject: string, html: string, text: string) {
  if (!mailEnabled()) return false;
  await mailer().sendMail({ from: { name: FROM_NAME, address: process.env.MAIL_FROM || process.env.SMTP_USER! }, replyTo: process.env.MAIL_REPLY_TO || undefined, to, subject, html, text });
  return true;
}

/** Plain email to the site owner (REVIEW_EMAIL, else the SMTP mailbox itself). */
export async function sendOwner(subject: string, html: string, text: string) {
  if (!mailEnabled()) return false;
  const to = process.env.REVIEW_EMAIL || process.env.SMTP_USER!;
  await mailer().sendMail({ from: { name: FROM_NAME, address: process.env.MAIL_FROM || process.env.SMTP_USER! }, to, subject, html, text });
  return true;
}

/* ------------------------------ storage ------------------------------ */

export interface Sub {
  token: string;
  email: string;
  potholeId: number;
  lastStatus: string;
  lastTicket: string;
}
interface Person {
  email: string;
  key: string;
  progress: unknown;
}

interface AlertDb {
  subscribe(email: string, p: PotholeSummary): Promise<{ sub: Sub; person: Person; isNew: boolean }>;
  unsubscribe(token: string): Promise<Sub | null>;
  unsubscribeAll(email: string): Promise<number>;
  subs(): Promise<Sub[]>;
  mark(token: string, status: string, ticket: string): Promise<void>;
  person(key: string): Promise<Person | null>;
  personByEmail(email: string): Promise<Person | null>;
  saveProgress(key: string, progress: unknown): Promise<boolean>;
  count(email: string): Promise<number>;
}

const token = () => randomBytes(18).toString("base64url");

class PgAlerts implements AlertDb {
  private pool: Pool;
  private ready: Promise<unknown>;
  constructor(url: string) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    const internal = /@dpg-[a-z0-9-]+(:\d+)?\//.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local || internal ? undefined : { rejectUnauthorized: false }, max: 2 });
    this.ready = this.pool.query(`
      create table if not exists alert_people (
        email text primary key,
        key text not null unique,
        progress jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table if not exists alert_subs (
        token text primary key,
        email text not null references alert_people(email) on delete cascade,
        pothole_id int not null,
        last_status text not null default '',
        last_ticket text not null default '',
        created_at timestamptz not null default now(),
        unique (email, pothole_id)
      );`);
  }
  private async q(sql: string, args: unknown[] = []) {
    await this.ready;
    return (await this.pool.query(sql, args)).rows;
  }
  async subscribe(email: string, p: PotholeSummary) {
    const [person] = await this.q(
      `insert into alert_people (email, key) values ($1, $2)
       on conflict (email) do update set updated_at = now() returning email, key, progress`,
      [email, token()],
    );
    const existing = await this.q(`select * from alert_subs where email = $1 and pothole_id = $2`, [email, p.id]);
    if (existing[0]) return { sub: rowSub(existing[0]), person, isNew: false };
    const [row] = await this.q(
      `insert into alert_subs (token, email, pothole_id, last_status, last_ticket) values ($1, $2, $3, $4, $5) returning *`,
      [token(), email, p.id, p.status, p.ticketStatus],
    );
    return { sub: rowSub(row), person, isNew: true };
  }
  async unsubscribe(t: string) {
    const rows = await this.q(`delete from alert_subs where token = $1 returning *`, [t]);
    return rows[0] ? rowSub(rows[0]) : null;
  }
  async unsubscribeAll(email: string) {
    return (await this.q(`delete from alert_subs where email = $1 returning token`, [email])).length;
  }
  async subs() {
    return (await this.q(`select * from alert_subs`)).map(rowSub);
  }
  async mark(t: string, status: string, ticket: string) {
    await this.q(`update alert_subs set last_status = $2, last_ticket = $3 where token = $1`, [t, status, ticket]);
  }
  async person(key: string) {
    const [r] = await this.q(`select email, key, progress from alert_people where key = $1`, [key]);
    return (r as Person) || null;
  }
  async personByEmail(email: string) {
    const [r] = await this.q(`select email, key, progress from alert_people where email = $1`, [email]);
    return (r as Person) || null;
  }
  async saveProgress(key: string, progress: unknown) {
    const rows = await this.q(`update alert_people set progress = $2, updated_at = now() where key = $1 returning email`, [key, JSON.stringify(progress)]);
    return rows.length > 0;
  }
  async count(email: string) {
    const [r] = await this.q(`select count(*)::int as n from alert_subs where email = $1`, [email]);
    return r.n as number;
  }
}
const rowSub = (r: Record<string, any>): Sub => ({
  token: r.token,
  email: r.email,
  potholeId: r.pothole_id,
  lastStatus: r.last_status,
  lastTicket: r.last_ticket,
});

/** Local development fallback (no DATABASE_URL). */
class JsonAlerts implements AlertDb {
  private file = path.join(process.cwd(), "data", "alerts.json");
  private db: { people: Person[]; subs: Sub[] } | null = null;
  private async load() {
    if (!this.db) {
      try {
        this.db = JSON.parse(await fs.readFile(this.file, "utf8"));
      } catch {
        this.db = { people: [], subs: [] };
      }
    }
    return this.db!;
  }
  private async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.db));
  }
  async subscribe(email: string, p: PotholeSummary) {
    const db = await this.load();
    let person = db.people.find((x) => x.email === email);
    if (!person) db.people.push((person = { email, key: token(), progress: null }));
    const existing = db.subs.find((s) => s.email === email && s.potholeId === p.id);
    if (existing) return { sub: existing, person, isNew: false };
    const sub = { token: token(), email, potholeId: p.id, lastStatus: p.status, lastTicket: p.ticketStatus };
    db.subs.push(sub);
    await this.save();
    return { sub, person, isNew: true };
  }
  async unsubscribe(t: string) {
    const db = await this.load();
    const s = db.subs.find((x) => x.token === t) || null;
    db.subs = db.subs.filter((x) => x.token !== t);
    await this.save();
    return s;
  }
  async unsubscribeAll(email: string) {
    const db = await this.load();
    const n = db.subs.filter((x) => x.email === email).length;
    db.subs = db.subs.filter((x) => x.email !== email);
    await this.save();
    return n;
  }
  async subs() {
    return [...(await this.load()).subs];
  }
  async mark(t: string, status: string, ticket: string) {
    const s = (await this.load()).subs.find((x) => x.token === t);
    if (s) Object.assign(s, { lastStatus: status, lastTicket: ticket });
    await this.save();
  }
  async person(key: string) {
    return (await this.load()).people.find((x) => x.key === key) || null;
  }
  async personByEmail(email: string) {
    return (await this.load()).people.find((x) => x.email === email) || null;
  }
  async saveProgress(key: string, progress: unknown) {
    const p = (await this.load()).people.find((x) => x.key === key);
    if (!p) return false;
    p.progress = progress;
    await this.save();
    return true;
  }
  async count(email: string) {
    return (await this.load()).subs.filter((x) => x.email === email).length;
  }
}

export function alertDb(): AlertDb {
  if (!g.__nmpAlerts) g.__nmpAlerts = process.env.DATABASE_URL ? new PgAlerts(process.env.DATABASE_URL) : new JsonAlerts();
  return g.__nmpAlerts;
}

/* ------------------------------ messages ------------------------------ */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const nameOf = (p: PotholeSummary) => p.nickname || p.street || `Pothole #${p.id}`;

const OFF_LIST = "It came off the city's work list. The city doesn't say why. Next time you pass by, tell us: is it fixed?";

/** The only news is that it came off the city's list. These arrive in batches, so they're sent as one message. */
export const onlyOffList = (p: PotholeSummary, lastStatus: string, lastTicket: string) =>
  p.status === lastStatus && p.ticketStatus === "closed" && lastTicket !== "closed";

/** What changed, in plain words, or null if nothing worth an email. */
export function changeLine(p: PotholeSummary, lastStatus: string, lastTicket: string): string | null {
  const lines: string[] = [];
  if (p.ticketStatus !== lastTicket) {
    if (p.ticketStatus === "filed") lines.push(`The city opened a work order${p.ticketNumber ? ` (#${p.ticketNumber})` : ""}.`);
    if (p.ticketStatus === "closed") lines.push(OFF_LIST);
  }
  if (p.status !== lastStatus) {
    const s = p.status as Status;
    if (s === "verified") lines.push("Neighbors confirmed it's still there. It's now a confirmed hazard.");
    if (s === "scheduled") lines.push("A repair is scheduled.");
    if (s === "repaired") lines.push("Fixed! Neighbors confirmed it's been repaired. One down, Corpus.");
  }
  return lines.length ? lines.join(" ") : null;
}

function layout(title: string, body: string, footer: string) {
  return `<!doctype html><html><body style="margin:0;background:#101727;font-family:Arial,Helvetica,sans-serif;color:#FFF5DF">
<div style="max-width:560px;margin:0 auto;padding:28px 22px">
<div style="font-weight:900;font-style:italic;letter-spacing:.5px;color:#FF7800;font-size:14px">/// NO MORE POTHOLES · CORPUS CHRISTI</div>
<h1 style="font-size:26px;line-height:1.2;margin:14px 0 12px;color:#FFF5DF">${title}</h1>
${body}
<p style="font-size:12px;color:#a9a39a;margin-top:28px;line-height:1.5">${footer}</p>
</div></body></html>`;
}
const button = (href: string, label: string) =>
  `<a href="${href}" style="display:inline-block;background:#FF7800;color:#1a0d00;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:6px;margin:6px 0">${esc(label)}</a>`;

function footer(sub: Sub, key: string) {
  return `You're getting this because you asked for updates on this pothole. <a style="color:#CE8AFF" href="${SITE}/?restore=${key}">Open your progress on another phone</a> · <a style="color:#CE8AFF" href="${SITE}/api/alerts/unsubscribe?t=${sub.token}">Stop updates for this pothole</a><br>Let's make Corpus Christi the first pothole-free city in America.`;
}

export async function sendWelcome(sub: Sub, key: string, p: PotholeSummary) {
  const link = `${SITE}/?p=${p.id}`;
  const html = layout(
    `You're following ${esc(nameOf(p))}.`,
    `<p style="font-size:16px;line-height:1.5">We'll email you when it changes: when the city opens or closes a work order, when neighbors confirm it, and when it's fixed.</p>
${button(link, "See it on the map")}
<p style="font-size:15px;line-height:1.5">Want it fixed faster? Votes move it up the fix-first list. Share it with neighbors who hit it too.</p>`,
    footer(sub, key),
  );
  const text = `You're following ${nameOf(p)}. We'll email you when it changes.\n${link}\n\nStop updates: ${SITE}/api/alerts/unsubscribe?t=${sub.token}`;
  await send(sub.email, `Following: ${nameOf(p)}`, html, text, `${SITE}/api/alerts/unsubscribe?t=${sub.token}`);
}

/* ------------------------------ checker ------------------------------ */

let running = false;
/** Compare every followed pothole with what its followers last heard, and email the changes. */
export async function runAlerts() {
  if (running || !mailEnabled()) return { sent: 0 };
  running = true;
  let sent = 0;
  try {
    const db = alertDb();
    const [subs, list] = await Promise.all([db.subs(), getStore().list()]);
    const byId = new Map(list.map((p) => [p.id, p]));
    const keys = new Map<string, string>();
    const offList = new Map<string, { s: Sub; p: PotholeSummary }[]>();
    for (const s of subs) {
      const p = byId.get(s.potholeId);
      if (p && onlyOffList(p, s.lastStatus, s.lastTicket)) offList.set(s.email, [...(offList.get(s.email) ?? []), { s, p }]);
    }
    for (const [email, items] of offList) {
      if (items.length < 2) continue; // One pothole gets the normal email below.
      const key = (await db.personByEmail(email))?.key;
      if (!key) continue;
      const stopAll = `${SITE}/api/alerts/unsubscribe?all=1&k=${key}`;
      const title = `Are these ${items.length} potholes fixed?`;
      const intro = "These potholes you follow came off the city's work list. The city doesn't say why. Next time you pass by, tell us what you see.";
      const html = layout(
        title,
        `<p style="font-size:16px;line-height:1.5">${intro}</p><ul style="font-size:16px;line-height:1.7;padding-left:20px">${items
          .map(({ p }) => `<li><a style="color:#CE8AFF" href="${SITE}/?p=${p.id}">${esc(nameOf(p))}</a></li>`)
          .join("")}</ul>${button(`${SITE}/?p=${items[0].p.id}`, "Check the first one")}`,
        `You're getting this because you asked for updates on these potholes. <a style="color:#CE8AFF" href="${stopAll}">Stop all emails</a><br>Let's make Corpus Christi the first pothole-free city in America.`,
      );
      const text = `${intro}\n${items.map(({ p }) => `${nameOf(p)}: ${SITE}/?p=${p.id}`).join("\n")}\n\nStop all emails: ${stopAll}`;
      try {
        await send(email, title, html, text, stopAll);
        sent++;
        for (const { s, p } of items) {
          await db.mark(s.token, p.status, p.ticketStatus);
          Object.assign(s, { lastStatus: p.status, lastTicket: p.ticketStatus });
        }
      } catch (e) {
        console.error("[alerts] send failed", (e as Error).message);
      }
    }
    const batched = new Set([...offList].filter(([, v]) => v.length > 1).map(([email]) => email));
    for (const s of subs) {
      const p = byId.get(s.potholeId);
      if (!p) continue;
      if (batched.has(s.email) && onlyOffList(p, s.lastStatus, s.lastTicket)) continue; // Batch failed: retried next run.
      const line = changeLine(p, s.lastStatus, s.lastTicket);
      if (!line) {
        if (p.status !== s.lastStatus || p.ticketStatus !== s.lastTicket) await db.mark(s.token, p.status, p.ticketStatus);
        continue;
      }
      let key = keys.get(s.email);
      if (!key) {
        key = (await db.personByEmail(s.email))?.key;
        if (!key) continue;
        keys.set(s.email, key);
      }
      const repaired = p.status === "repaired";
      const html = layout(
        repaired ? `${esc(nameOf(p))} is fixed.` : `Update on ${esc(nameOf(p))}`,
        `<p style="font-size:16px;line-height:1.5">${esc(line)}</p>${button(`${SITE}/?p=${p.id}`, repaired ? "See it turn green" : "See it on the map")}`,
        footer(s, key),
      );
      try {
        await send(
          s.email,
          repaired ? `Fixed: ${nameOf(p)}` : `Update: ${nameOf(p)}`,
          html,
          `${line}\n${SITE}/?p=${p.id}\n\nStop updates: ${SITE}/api/alerts/unsubscribe?t=${s.token}`,
          `${SITE}/api/alerts/unsubscribe?t=${s.token}`,
        );
        await db.mark(s.token, p.status, p.ticketStatus);
        sent++;
      } catch (e) {
        console.error("[alerts] send failed", (e as Error).message);
      }
    }
  } finally {
    running = false;
  }
  if (sent) console.log(`[alerts] sent ${sent}`);
  return { sent };
}
