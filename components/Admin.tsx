"use client";

import { byPriority } from "@/lib/priority";
import { useCallback, useEffect, useState } from "react";
import {
  CITY_311_URL,
  FEEDBACK_KINDS,
  FeedbackKind,
  REPLY_BANNERS,
  REPLY_MAX,
  ReplyBanner,
  PotholeDetail,
  PotholeSummary,
  STATUSES,
  STATUS_META,
  TICKET_LABEL,
  TicketStatus,
} from "@/lib/types";
import { api, daysSince } from "@/lib/client";
import { XP } from "@/lib/xp";

type Tab = "to_file" | "waiting" | "fixed_unconfirmed" | "all";
const TABS: { id: Tab; label: string; hint: string }[] = [
  {
    id: "to_file",
    label: "Not with the city yet",
    hint: "Resident reports with no matching city work order yet. The sync links them automatically when the city adds one nearby. Filing one by hand is optional.",
  },
  { id: "waiting", label: "City work order open", hint: "The city has a work order or 311 ticket, and it isn't confirmed fixed yet." },
  {
    id: "fixed_unconfirmed",
    label: "Off the city's list, not confirmed fixed",
    hint: "It left the city's work-order feed (or you closed the ticket), but neighbors haven't confirmed the repair. Players see these as \"Is it fixed?\" missions.",
  },
  { id: "all", label: "All", hint: "Every pothole on the map." },
];

const KEY = "nmp_admin_token";
const name = (p: PotholeSummary) => p.nickname || (p.street ? `Pothole on ${p.street}` : `Pothole #${p.id}`);

export default function Admin() {
  const [token, setToken] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [list, setList] = useState<PotholeSummary[]>([]);
  const [tab, setTab] = useState<Tab>("to_file");

  useEffect(() => setToken(sessionStorage.getItem(KEY)), []);

  const refresh = useCallback(async () => setList(await api<PotholeSummary[]>("/api/potholes")), []);
  useEffect(() => {
    if (token) refresh();
  }, [token, refresh]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const t = input.trim();
    try {
      await api("/api/admin", { headers: { authorization: `Bearer ${t}` } });
      sessionStorage.setItem(KEY, t);
      setToken(t);
    } catch (err) {
      const e = err as Error & { status?: number };
      setError(
        e.status === 401
          ? "That token didn't work. It must match ADMIN_TOKEN in the server settings. If you just changed it there, the site needs a new deploy to pick it up."
          : `Couldn't sign in: ${e.message}`,
      );
    }
  };

  if (!token) {
    return (
      <form className="admin-login" onSubmit={login}>
        <h1>Admin</h1>
        <p className="muted small">Enter the admin token to manage 311 filing and repair status.</p>
        <input type="password" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Admin token" autoFocus />
        {error && <p className="error">{error}</p>}
        <button className="primary">Sign in</button>
      </form>
    );
  }

  const open = list.filter((p) => p.status !== "repaired");
  const rows = {
    to_file: byPriority(open.filter((p) => p.ticketStatus === "not_filed")),
    waiting: byPriority(open.filter((p) => p.ticketStatus === "filed")),
    fixed_unconfirmed: open.filter((p) => p.ticketStatus === "closed"),
    all: [...list].sort((a, b) => b.id - a.id),
  }[tab];

  return (
    <div className="admin">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1>City tracking</h1>
          <p className="muted small">
            Pothole work orders sync automatically from the city's public Work Orders feed every few hours and are
            matched to resident reports within 30 m. MyCC311 itself has no public API, so anything filed by hand goes
            through{" "}
            <a href={CITY_311_URL} target="_blank" rel="noreferrer">
              the city's 311 service
            </a>
            .
          </p>
          <SyncStatus token={token} onDone={refresh} />
        </div>
        <div className="row">
          <a className="ghost" href="/">
            Back to map
          </a>
          <button
            className="ghost"
            onClick={() => {
              sessionStorage.removeItem(KEY);
              setToken(null);
            }}
          >
            Sign out
          </button>
        </div>
      </div>
      <LaunchStats token={token} />
      <FeedbackInbox token={token} />
      <PrizeClaims token={token} />
      <Players token={token} />
      <PhotoReview token={token} onChanged={refresh} />
      <div className="tabs">
        {TABS.map((t) => {
          const n = t.id === tab ? rows.length : undefined;
          return (
            <button key={t.id} className={`ghost ${t.id === tab ? "on" : ""}`} onClick={() => setTab(t.id)}>
              {t.label}
              {n !== undefined ? ` (${n})` : ""}
            </button>
          );
        })}
      </div>
      <p className="muted small">{TABS.find((t) => t.id === tab)!.hint}</p>
      {rows.length === 0 && <p className="muted">Nothing here right now.</p>}
      {rows.map((p) => (
        <AdminCard key={p.id} p={p} token={token} onChanged={refresh} />
      ))}
    </div>
  );
}

interface SyncResult {
  at: string;
  feedUpdatedAt: string | null;
  inFeed: number;
  added: number;
  linked: number;
  alreadyKnown: number;
  dropped: number;
  error?: string;
}

function SyncStatus({ token, onDone }: { token: string; onDone: () => void }) {
  const [last, setLast] = useState<SyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ lastSync: SyncResult | null }>("/api/admin", { headers: { authorization: `Bearer ${token}` } })
      .then((r) => setLast(r.lastSync))
      .catch(() => {});
  }, [token]);
  const run = async () => {
    setBusy(true);
    try {
      setLast(await api<SyncResult>("/api/admin/sync", { method: "POST", headers: { authorization: `Bearer ${token}` } }));
      onDone();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row" style={{ alignItems: "center", marginTop: 8 }}>
      <button className="ghost" disabled={busy} onClick={run}>
        {busy ? "Syncing… (can take a few minutes)" : "Sync city work orders now"}
      </button>
      <span className="muted small">
        {last
          ? last.error
            ? `Last sync failed: ${last.error}`
            : `Last sync ${new Date(last.at).toLocaleString()}: ${last.inFeed} pothole work orders in the city feed, ${last.added} added, ${last.linked} linked to resident reports, ${last.dropped} came off the list.${last.feedUpdatedAt ? ` City last updated the feed ${new Date(last.feedUpdatedAt).toLocaleDateString()}.` : ""}`
          : "No sync since the server started."}
      </span>
    </div>
  );
}

function AdminCard({ p, token, onChanged }: { p: PotholeSummary; token: string; onChanged: () => void }) {
  const [detail, setDetail] = useState<PotholeDetail | null>(null);
  const [ticket, setTicket] = useState(p.ticketNumber);
  const [pro, setPro] = useState(p.proSeverity?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api<PotholeDetail>(`/api/potholes/${p.id}`).then(setDetail).catch(() => {});
  }, [p.id, p.ticketStatus, p.status]);

  const update = async (body: Record<string, unknown>) => {
    setBusy(true);
    setMsg("");
    try {
      await api(`/api/potholes/${p.id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setMsg("Saved");
      onChanged();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const [deleting, setDeleting] = useState(false);
  const remove = async () => {
    setBusy(true);
    setMsg("");
    try {
      await api("/api/admin/photos", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ potholeId: p.id, deletePothole: true }),
      });
      onChanged();
    } catch (e) {
      setMsg((e as Error).message);
      setDeleting(false);
    } finally {
      setBusy(false);
    }
  };

  const link = typeof window !== "undefined" ? `${window.location.origin}/?p=${p.id}` : "";
  const copy311 = async () => {
    const text = [
      `Pothole on ${p.street || "unnamed street"} (${p.neighborhood}), Corpus Christi, TX.`,
      `GPS: ${p.lat.toFixed(6)}, ${p.lng.toFixed(6)} (https://maps.google.com/?q=${p.lat},${p.lng})`,
      `Severity reported by residents: ${p.severity}/10. ${p.votes} residents voted for repair.`,
      detail?.description ? `Details: ${detail.description}` : "",
      `Photos: ${link}`,
    ]
      .filter(Boolean)
      .join("\n");
    await navigator.clipboard.writeText(text);
    setMsg("Copied. Paste it into MyCC311.");
  };

  const firstPhoto = detail?.photos[0];
  return (
    <div className="admin-card">
      {firstPhoto ? (
        <a href={`/api/photos/${firstPhoto.id}`} target="_blank" rel="noreferrer">
          <img className="thumb" src={`/api/photos/${firstPhoto.id}`} alt="" />
        </a>
      ) : (
        <div className="thumb">No photo</div>
      )}
      <div>
        <h2>
          #{p.id} · {name(p)}
        </h2>
        <div className="meta">
          {p.neighborhood} · reported {daysSince(p.createdAt)} days ago · severity {p.severity}/10 · {p.votes} votes ·{" "}
          <span style={{ color: STATUS_META[p.status].hex }}>{STATUS_META[p.status].label}</span> ·{" "}
          {TICKET_LABEL[p.ticketStatus]}
          {p.ticketNumber ? ` #${p.ticketNumber}` : ""} ·{" "}
          <a href={`https://maps.google.com/?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer">
            map
          </a>{" "}
          ·{" "}
          <a href={link} target="_blank" rel="noreferrer">
            public page
          </a>
        </div>
        <div className="controls">
          <button className="ghost" onClick={copy311}>
            Copy details for 311
          </button>
          <input type="text" value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="311 ticket #" />
          {p.ticketStatus === "not_filed" ? (
            <button className="primary" disabled={busy || !ticket.trim()} onClick={() => update({ ticketNumber: ticket, ticketStatus: "filed" })}>
              Mark filed
            </button>
          ) : (
            <>
              {ticket !== p.ticketNumber && (
                <button className="ghost" disabled={busy} onClick={() => update({ ticketNumber: ticket })}>
                  Save ticket #
                </button>
              )}
              <select
                value={p.ticketStatus}
                disabled={busy}
                onChange={(e) => update({ ticketStatus: e.target.value as TicketStatus })}
                aria-label="311 ticket status"
              >
                <option value="not_filed">{TICKET_LABEL.not_filed}</option>
                <option value="filed">{TICKET_LABEL.filed}</option>
                <option value="closed">{TICKET_LABEL.closed}</option>
              </select>
            </>
          )}
        </div>
        <div className="controls" style={{ marginTop: 8 }}>
          <select value={p.status} disabled={busy} onChange={(e) => update({ status: e.target.value })} aria-label="Repair status">
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
          <label className="inline">
            <input type="checkbox" checked={p.funded} disabled={busy} onChange={(e) => update({ funded: e.target.checked })} />
            Funding secured
          </label>
          <input type="number" min={1} max={10} value={pro} onChange={(e) => setPro(e.target.value)} placeholder="City severity 1-10" />
          {pro !== (p.proSeverity?.toString() ?? "") && (
            <button className="ghost" disabled={busy} onClick={() => update({ proSeverity: pro === "" ? null : Number(pro) })}>
              Save severity
            </button>
          )}
          {msg && <span className="muted small">{msg}</span>}
        </div>
        {p.source !== "city" && (
          <div className="controls" style={{ marginTop: 8 }}>
            {deleting ? (
              <>
                <span className="small">Delete #{p.id} and its photos, votes and checks? This can&apos;t be undone.</span>
                <button className="text-btn danger" disabled={busy} onClick={remove}>
                  Yes, delete #{p.id}
                </button>
                <button className="ghost" disabled={busy} onClick={() => setDeleting(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <button className="text-btn danger" disabled={busy} onClick={() => setDeleting(true)}>
                Delete report
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface Summary {
  days: number;
  visitors: number;
  returned: number;
  acted: number;
  daily: { day: string; visitors: number; new: number; returning: number }[];
  sources: { source: string; visitors: number; returned: number; acted: number }[];
  funnel: { event: string; visitors: number }[];
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");
const FUNNEL_LABEL: Record<string, string> = {
  visit: "Opened the site",
  start: "Tapped Get started",
  explained: "Finished the walkthrough",
  find_street: "Searched their street",
  install_guide: "Opened the home screen guide",
  install_open_browser: "Left Facebook/Instagram to add it",
  installed: "Added it to their home screen",
  vote: "Voted",
  check: "Checked a pothole",
  report: "Reported a pothole",
  photo: "Added a photo",
  share: "Shared",
  follow: "Followed a pothole",
  scan_yes: "Scanned for potholes near them",
  scan_no: "Skipped the scan",
  locate: "Used their location",
  fix_mission: "Took an \"Is it fixed?\" mission",
  feedback: "Sent feedback",
  accept_vote: "Accepted mission: vote",
  skip_vote: "Skipped mission: vote",
  accept_check: "Accepted mission: check",
  skip_check: "Skipped mission: check",
  accept_install: "Accepted mission: add to home screen",
  skip_install: "Skipped mission: add to home screen",
  accept_report: "Accepted mission: report",
  skip_report: "Skipped mission: report",
  camera_report: "Started a report with a photo",
  camera_skip: "Started a report without a photo",
  prize_claim: "Claimed a gift code",
  push_on: "Turned on phone alerts",
  streak3: "3-day streak",
  streak7: "7-day streak",
  streak30: "30-day streak",
};

/** Launch test numbers: do people come back, and which ad brought them. */
function LaunchStats({ token }: { token: string }) {
  const [days, setDays] = useState(14);
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<Summary>(`/api/admin/analytics?days=${days}`, { headers: { authorization: `Bearer ${token}` } })
      .then(setS)
      .catch((e) => setError((e as Error).message));
  }, [token, days]);
  if (error) return <p className="error small">Visit stats: {error}</p>;
  if (!s) return <p className="muted small">Loading visit stats…</p>;
  return (
    <details className="launch-stats" open>
      <summary>
        <strong>Launch test</strong>{" "}
        <span className="muted small">
          {s.visitors} people · {pct(s.returned, s.visitors)} came back on another day · {pct(s.acted, s.visitors)} did
          something (vote, check, report or photo)
        </span>
      </summary>
      <div className="row" style={{ gap: 8, margin: "8px 0" }}>
        {[7, 14, 30].map((d) => (
          <button key={d} className={`ghost ${d === days ? "on" : ""}`} onClick={() => setDays(d)}>
            Last {d} days
          </button>
        ))}
      </div>
      <p className="muted small">
        These are the site's own counts, without IP addresses. Google Analytics counts visits separately, so its numbers
        will differ a little. One browser counts as one person, and each action is
        counted once per person per day.
      </p>
      <h3>Where people came from</h3>
      <table className="stats-table">
        <thead>
          <tr><th>Source</th><th>People</th><th>Came back</th><th>Did something</th></tr>
        </thead>
        <tbody>
          {s.sources.map((r) => (
            <tr key={r.source}>
              <td>{r.source}</td><td>{r.visitors}</td><td>{r.returned} ({pct(r.returned, r.visitors)})</td><td>{r.acted} ({pct(r.acted, r.visitors)})</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>What they did</h3>
      <table className="stats-table">
        <tbody>
          {s.funnel.map((f) => (
            <tr key={f.event}>
              <td>{FUNNEL_LABEL[f.event] ?? f.event}</td><td>{f.visitors}</td><td>{pct(f.visitors, s.visitors)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>By day</h3>
      <table className="stats-table">
        <thead>
          <tr><th>Day</th><th>People</th><th>New</th><th>Returning</th></tr>
        </thead>
        <tbody>
          {s.daily.map((d) => (
            <tr key={d.day}>
              <td>{d.day}</td><td>{d.visitors}</td><td>{d.new}</td><td>{d.returning}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

interface QueuedPhoto {
  id: number;
  potholeId: number;
  street: string;
  source: string;
  kind: string;
  createdAt: string;
  siblings: number;
  aiNote: string | null;
}

/** Every new photo lands here. Keep the real potholes, reject the rest (they vanish from the map). */
function PhotoReview({ token, onChanged }: { token: string; onChanged: () => void }) {
  const [list, setList] = useState<QueuedPhoto[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const auth = { authorization: `Bearer ${token}` };
  const load = useCallback(async () => setList(await api<QueuedPhoto[]>("/api/admin/photos", { headers: auth }).catch(() => [])), [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
  }, [load]);
  const act = async (f: QueuedPhoto, body: Record<string, unknown>) => {
    setBusy(f.id);
    try {
      await api("/api/admin/photos", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) });
      setList((l) => (l ? l.filter((x) => (body.deletePothole ? x.potholeId !== f.potholeId : x.id !== f.id)) : l));
      if (body.deletePothole) onChanged();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  if (!list) return null;
  return (
    <section className="photo-review">
      <h2>
        Photo review {list.length > 0 && <span className="pill">{list.length} to check</span>}
      </h2>
      <p className="muted small">
        The AI checks every new photo automatically: real potholes are approved and clear junk is hidden. Only the ones it
        can't decide on wait here (you also get an email). <b>Not a pothole</b> hides the photo everywhere. <b>Delete report</b>{" "}
        removes a fake resident report and its pin entirely.
      </p>
      {list.length === 0 && <p className="muted">All caught up. No photos waiting.</p>}
      <div className="photo-grid">
        {list.map((f) => (
          <figure key={f.id} className={busy === f.id ? "busy" : ""}>
            <a href={`/api/photos/${f.id}`} target="_blank" rel="noreferrer">
              <img src={`/api/photos/${f.id}`} alt={`Photo ${f.id}`} loading="lazy" />
            </a>
            <figcaption>
              <a href={`/?p=${f.potholeId}`} target="_blank" rel="noreferrer">
                {f.street || `Pothole #${f.potholeId}`}
              </a>
              <span className="muted small">
                {f.kind === "after" ? "Repair photo" : "Pothole photo"} · {daysSince(f.createdAt) === 0 ? "today" : `${daysSince(f.createdAt)}d ago`}
              </span>
              <span className="muted small">{f.aiNote ? `🤖 ${f.aiNote.replace(/^unsure: /, "Unsure: ")}` : "🤖 Not checked yet"}</span>
              <span className="row">
                <button className="primary" disabled={busy === f.id} onClick={() => act(f, { photoId: f.id, review: "ok" })}>
                  ✓ Pothole
                </button>
                <button className="ghost" disabled={busy === f.id} onClick={() => act(f, { photoId: f.id, review: "rejected" })}>
                  ✕ Not a pothole
                </button>
              </span>
              {f.source !== "city" && f.siblings === 0 && (
                <button
                  className="text-btn danger"
                  disabled={busy === f.id}
                  onClick={() => confirm("Delete this report and its pin from the map? This can't be undone.") && act(f, { potholeId: f.potholeId, deletePothole: true })}
                >
                  Delete report
                </button>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

interface PrizeClaimRow {
  id: number;
  email: string;
  name: string;
  /** Empty on claims from when the prize was a gift card. */
  code: string;
  sent: boolean;
  createdAt: string;
}

interface AdminPlayer {
  id: string;
  rank: number | null;
  name: string;
  points: number;
  reports: number;
  checks: number;
  photos: number;
  fixes: number;
  bugs: number;
  votes: number;
  hidden: boolean;
}

/** Leaderboard players: take down a bad name, or take a cheater off the board. */
function Players({ token }: { token: string }) {
  const [list, setList] = useState<AdminPlayer[]>([]);
  const auth = { authorization: `Bearer ${token}` };
  const load = useCallback(async () => setList(await api<AdminPlayer[]>("/api/admin/players", { headers: auth }).catch(() => [])), [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
  }, [load]);
  const act = async (id: string, action: "clear_name" | "hide" | "show") => {
    await api("/api/admin/players", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ id, action }) }).catch((e) => alert((e as Error).message));
    load();
  };
  return (
    <details className="launch-stats prize-claims">
      <summary>
        <b>Leaderboard players</b> ({list.length})
      </summary>
      <p className="muted small">All-time points. Remove name swaps in an automatic one. Hide takes the player off the public board.</p>
      <table className="claims">
        <tbody>
          {list.map((p) => (
            <tr key={p.id} className={p.hidden ? "sent" : ""}>
              <td>{p.rank ? `#${p.rank}` : "Hidden"}</td>
              <td>
                <b>{p.name}</b>
                {!p.hidden && (
                  <>
                    <br />
                    <span className="muted small">
                      {p.points.toLocaleString()} points · {p.reports} finds · {p.checks} checks · {p.photos} photos · {p.fixes} fixes · {p.votes} votes · {p.bugs} bugs
                    </span>
                  </>
                )}
              </td>
              <td>
                <button className="ghost" onClick={() => act(p.id, "clear_name")}>
                  Remove name
                </button>{" "}
                <button className="ghost" onClick={() => act(p.id, p.hidden ? "show" : "hide")}>
                  {p.hidden ? "Show" : "Hide"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Gift codes claimed by players who finished the starter missions. They're emailed automatically. */
function PrizeClaims({ token }: { token: string }) {
  const [data, setData] = useState<{ name: string; limit: number; claims: PrizeClaimRow[] } | null>(null);
  const auth = { authorization: `Bearer ${token}` };
  const load = useCallback(async () => setData(await api<{ name: string; limit: number; claims: PrizeClaimRow[] }>("/api/admin/prizes", { headers: auth }).catch(() => null)), [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
  }, [load]);
  const post = async (body: Record<string, unknown>) => {
    await api("/api/admin/prizes", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) }).catch((e) => alert((e as Error).message));
    load();
  };
  if (!data) return null;
  const toSend = data.claims.filter((c) => !c.sent).length;
  return (
    <section className="prize-claims">
      <h2>
        Gift codes {toSend > 0 && <span className="pill">{toSend} to send</span>}
      </h2>
      <p className="muted small">
        {data.claims.length} of {data.limit} claimed ({data.name}). Each winner is emailed the code automatically. Anyone marked <b>Promised a gift card</b> claimed before the switch and was not sent the code.
      </p>
      {data.claims.length === 0 && <p className="muted">No claims yet.</p>}
      <table className="claims">
        <tbody>
          {data.claims.map((c, i) => (
            <tr key={c.id} className={c.sent ? "sent" : ""}>
              <td>#{i + 1}</td>
              <td>
                <b>{c.name || "No name"}</b>
                <br />
                <a href={`mailto:${c.email}`}>{c.email}</a>
                {!c.code && (
                  <>
                    <br />
                    <span className="muted small">Promised a gift card</span>
                  </>
                )}
              </td>
              <td className="muted small">{new Date(c.createdAt).toLocaleString()}</td>
              <td>
                {c.code && (
                  <button className={c.sent ? "ghost" : "primary"} onClick={() => (!c.sent || confirm(`Email the code to ${c.email} again?`)) && post({ id: c.id, resend: true })}>
                    {c.sent ? "Resend code" : "Send code"}
                  </button>
                )}{" "}
                <button className={c.sent || c.code ? "ghost" : "primary"} onClick={() => post({ id: c.id, sent: !c.sent })}>
                  {c.sent ? "✓ Sent" : "Mark sent"}
                </button>{" "}
                <button className="text-btn danger" onClick={() => confirm(`Remove ${c.email}'s claim and free the slot?`) && post({ id: c.id, remove: true })}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface FeedbackRow {
  id: number;
  kind: FeedbackKind;
  message: string;
  email: string;
  screen: string;
  platform: string;
  done: boolean;
  repliedAt: string | null;
  reply: string;
  /** The reward for this note (bug bounty or idea bonus) has been paid. */
  bounty: boolean;
  createdAt: string;
}

/** Write an answer, see the exact email, then send it from the alerts address. */
function ReplyForm({ f, token, onClose, onSent }: { f: FeedbackRow; token: string; onClose: () => void; onSent: () => void }) {
  const [subject, setSubject] = useState("Thanks for your note about No More Potholes");
  const [message, setMessage] = useState("Hi,\n\n");
  const [banner, setBanner] = useState<ReplyBanner>(f.kind === "broken" ? "fixed" : "thanks");
  const [preview, setPreview] = useState<{ to: string; html: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const call = async (show: boolean) => {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ to: string; html: string }>("/api/admin/feedback", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ id: f.id, reply: { subject, message, banner, preview: show } }),
      });
      if (show) setPreview(r);
      else onSent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (preview) {
    return (
      <div className="reply-form">
        <p className="small">
          To <b>{preview.to}</b>
          <br />
          Subject: <b>{subject}</b>
        </p>
        <iframe title="Email preview" sandbox="" srcDoc={preview.html} />
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => call(false)}>
            {busy ? "Sending…" : `Send to ${preview.to}`}
          </button>
          <button className="ghost" disabled={busy} onClick={() => setPreview(null)}>
            Edit
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="reply-form"
      onSubmit={(e) => {
        e.preventDefault();
        call(true);
      }}
    >
      <label>
        Subject
        <input type="text" value={subject} maxLength={150} required onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label>
        Message
        <textarea rows={9} value={message} maxLength={REPLY_MAX} required autoFocus onChange={(e) => setMessage(e.target.value)} />
      </label>
      <label>
        Picture headline
        <select value={banner} onChange={(e) => setBanner(e.target.value as ReplyBanner)}>
          {REPLY_BANNERS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
      </label>
      {banner !== "thanks" && (
        <p className="small">
          🎁 {f.bounty ? "They were already rewarded for this note." : `Sending this also gives them +${XP.bounty} XP and the ${banner === "idea" ? "Game Changer" : "Bug Hunter"} badge.`}
        </p>
      )}
      <p className="muted small">Signed &quot;The No More Potholes team&quot;, with their note quoted below.</p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy}>
          Preview email
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function FeedbackInbox({ token }: { token: string }) {
  const [data, setData] = useState<{ total: number; open: number; items: FeedbackRow[] } | null>(null);
  const [error, setError] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [replying, setReplying] = useState<number | null>(null);
  const auth = { authorization: `Bearer ${token}` };
  const load = useCallback(async () => {
    try {
      setData(await api("/api/admin/feedback", { headers: auth }));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
  }, [load]);
  const post = async (body: Record<string, unknown>) => {
    await api("/api/admin/feedback", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) }).catch((e) => alert((e as Error).message));
    load();
  };
  const items = data?.items.filter((f) => showDone || !f.done) ?? [];
  return (
    <section className="prize-claims">
      <h2>
        Visitor feedback {!!data?.open && <span className="pill">{data.open} new</span>}
      </h2>
      <p className="muted small">What people sent from the Feedback button on the map. Only you see this.</p>
      {error && <p className="error">Couldn&apos;t load feedback: {error}</p>}
      {data && items.length === 0 && <p className="muted">{data.total ? "All caught up." : "Nothing yet."}</p>}
      <table className="claims">
        <tbody>
          {items.map((f) => {
            const k = FEEDBACK_KINDS.find((x) => x.id === f.kind);
            return (
              <tr key={f.id} className={f.done ? "sent" : ""}>
                <td>
                  <b>
                    {k?.emoji} {k?.label}
                  </b>{" "}
                  <span className="muted small">Note #{f.id}</span>
                  <div className="feedback-text">{f.message || <span className="muted">No message</span>}</div>
                  <span className="muted small">
                    {new Date(f.createdAt).toLocaleString()} · {f.platform}
                    {f.screen && ` · ${f.screen}`}
                    {f.email && (
                      <>
                        {" · "}
                        <a href={`mailto:${f.email}`}>{f.email}</a>
                      </>
                    )}
                  </span>
                  {f.bounty && <div className="small">🎁 Player rewarded: +{XP.bounty} XP</div>}
                  {f.repliedAt && (
                    <details className="small">
                      <summary>✉️ Replied {new Date(f.repliedAt).toLocaleString()}</summary>
                      <div className="feedback-text">{f.reply}</div>
                    </details>
                  )}
                  {replying === f.id && (
                    <ReplyForm
                      f={f}
                      token={token}
                      onClose={() => setReplying(null)}
                      onSent={() => {
                        setReplying(null);
                        load();
                      }}
                    />
                  )}
                </td>
                <td className="feedback-actions">
                  {!f.bounty && replying !== f.id && (
                    <>
                      {f.kind === "idea" && (
                        <>
                          <button
                            className="ghost"
                            onClick={() =>
                              confirm(
                                f.email && !f.repliedAt
                                  ? `Give this player +${XP.bounty} XP and email ${f.email} that their idea is live?`
                                  : `Give this player +${XP.bounty} XP and the Game Changer badge? They'll see it in the game. No email goes out.`,
                              ) && post({ id: f.id, idea: true })
                            }
                          >
                            💡 Idea live
                          </button>{" "}
                        </>
                      )}
                      <button
                        className="ghost"
                        onClick={() =>
                          confirm(
                            f.email && !f.repliedAt
                              ? `Give this player +${XP.bounty} XP and email ${f.email} that their bug is fixed?`
                              : `Give this player +${XP.bounty} XP and the Bug Hunter badge? They'll see it in the game. No email goes out.`,
                          ) && post({ id: f.id, fixed: true })
                        }
                      >
                        🐛 Bug fixed
                      </button>{" "}
                    </>
                  )}
                  {f.email && replying !== f.id && (
                    <>
                      <button className="ghost" onClick={() => setReplying(f.id)}>
                        {f.repliedAt ? "Reply again" : "Reply"}
                      </button>{" "}
                    </>
                  )}
                  <button className="ghost" onClick={() => post({ id: f.id, done: !f.done })}>
                    {f.done ? "Reopen" : "✓ Done"}
                  </button>{" "}
                  <button className="text-btn danger" onClick={() => confirm("Delete this feedback for good?") && post({ id: f.id, remove: true })}>
                    Delete
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {data && data.total > data.open && (
        <button className="text-btn" onClick={() => setShowDone(!showDone)}>
          {showDone ? "Hide done" : `Show ${data.total - data.open} done`}
        </button>
      )}
    </section>
  );
}
