"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CITY_311_URL,
  PotholeDetail,
  PotholeSummary,
  STATUSES,
  STATUS_META,
  TICKET_LABEL,
  TicketStatus,
} from "@/lib/types";
import { api, daysSince } from "@/lib/client";

type Tab = "to_file" | "waiting" | "fixed_unconfirmed" | "all";
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "to_file", label: "To file with 311", hint: "Open potholes nobody has filed with the city yet. Oldest first." },
  { id: "waiting", label: "Waiting on the city", hint: "Filed with 311 but not fixed yet. Check MyCC311 for updates." },
  {
    id: "fixed_unconfirmed",
    label: "311 closed, not confirmed fixed",
    hint: "The city closed the ticket, but neighbors haven't confirmed the repair. A closed ticket isn't always a fixed pothole.",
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
    try {
      await api("/api/admin", { headers: { authorization: `Bearer ${input}` } });
      sessionStorage.setItem(KEY, input);
      setToken(input);
    } catch {
      setError("That token didn't work. It must match ADMIN_TOKEN in the server settings.");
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
    to_file: open.filter((p) => p.ticketStatus === "not_filed").sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    waiting: open.filter((p) => p.ticketStatus === "filed").sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    fixed_unconfirmed: open.filter((p) => p.ticketStatus === "closed"),
    all: [...list].sort((a, b) => b.id - a.id),
  }[tab];

  return (
    <div className="admin">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1>311 filing queue</h1>
          <p className="muted small">
            MyCC311 has no public API, so reports are filed by hand. File each one through{" "}
            <a href={CITY_311_URL} target="_blank" rel="noreferrer">
              the city's 311 service
            </a>
            , then paste the ticket number here.
          </p>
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
      </div>
    </div>
  );
}
