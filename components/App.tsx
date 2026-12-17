"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CITY_311_URL,
  PhotoKind,
  PotholeDetail,
  PotholeSummary,
  STALE_DAYS,
  STATUSES,
  STATUS_META,
  Stats,
  TICKET_LABEL,
  needsVerification,
} from "@/lib/types";
import { api, daysSince, Place, searchPlaces, shrinkPhoto, streetAt } from "@/lib/client";
import type { MapMode } from "./CityMap";

const CityMap = dynamic(() => import("./CityMap"), {
  ssr: false,
  loading: () => <div className="map loading">Loading Corpus Christi…</div>,
});
const HAS_GOOGLE_3D = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);

type Draft = { lat: number; lng: number; street: string };

export default function App() {
  const [potholes, setPotholes] = useState<PotholeSummary[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PotholeDetail | null>(null);
  const [mode, setMode] = useState<MapMode>(HAS_GOOGLE_3D ? "photoreal" : "map");
  const [reporting, setReporting] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; key: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [boardOpen, setBoardOpen] = useState(true);
  const [celebrate, setCelebrate] = useState(false);
  const [missions, setMissions] = useState(false);

  const fly = (lat: number, lng: number) => setFlyTo({ lat, lng, key: Date.now() });
  const say = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000);
  };

  const refresh = useCallback(async () => {
    const [list, s] = await Promise.all([api<PotholeSummary[]>("/api/potholes"), api<Stats>("/api/stats")]);
    setPotholes(list);
    setStats(s);
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    try {
      setDetail(await api<PotholeDetail>(`/api/potholes/${id}`));
    } catch {
      setDetail(null);
    }
  }, []);

  // Start with the scoreboard folded on phones so the map is visible.
  useEffect(() => {
    if (window.matchMedia("(max-width: 760px)").matches) setBoardOpen(false);
  }, []);

  useEffect(() => {
    refresh().catch(() => say("Couldn't load potholes. Refresh to try again."));
    const t = setInterval(() => refresh().catch(() => {}), 30000);
    return () => clearInterval(t);
  }, [refresh]);

  // Deep links: /?p=123 opens that pothole.
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get("p"));
    if (id > 0) setSelectedId(id);
  }, []);
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !selectedId || !potholes.length) return;
    const p = potholes.find((x) => x.id === selectedId);
    if (p) {
      deepLinked.current = true;
      fly(p.lat, p.lng);
    }
  }, [potholes, selectedId]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set("p", String(selectedId));
    else url.searchParams.delete("p");
    window.history.replaceState(null, "", url);
    if (selectedId) loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const shown = useMemo(() => (missions ? potholes.filter((p) => needsVerification(p)) : potholes), [missions, potholes]);

  const startReport = () => {
    setSelectedId(null);
    setReporting(true);
    setDraft(null);
  };
  const cancelReport = () => {
    setReporting(false);
    setDraft(null);
  };
  const place = async (lat: number, lng: number) => {
    setDraft({ lat, lng, street: "" });
    const street = await streetAt(lat, lng);
    setDraft((d) => (d && d.lat === lat && d.lng === lng ? { ...d, street } : d));
  };

  const onRepairedNow = () => {
    setCelebrate(true);
    setTimeout(() => setCelebrate(false), 3500);
  };

  return (
    <div className="app">
      <CityMap
        potholes={shown}
        selectedId={selectedId}
        mode={mode}
        placing={reporting}
        draftPin={draft}
        flyTo={flyTo}
        onSelect={(id) => !reporting && setSelectedId(id)}
        onPlace={place}
      />

      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden>
            ⛔
          </div>
          <div>
            <h1>No More Potholes</h1>
            <p>Corpus Christi · See it. Report it. Vote on it. Fix it.</p>
          </div>
        </div>
        <SearchBox onPick={(p) => fly(p.lat, p.lng)} />
        <div className="top-actions">
          {HAS_GOOGLE_3D && (
            <button className="ghost" onClick={() => setMode(mode === "photoreal" ? "map" : "photoreal")}>
              {mode === "photoreal" ? "Map view" : "3D city view"}
            </button>
          )}
          <button className="primary" onClick={reporting ? cancelReport : startReport}>
            {reporting ? "Cancel" : "+ Report a pothole"}
          </button>
        </div>
      </header>

      {stats && (
        <Scoreboard
          stats={stats}
          open={boardOpen}
          onToggle={() => setBoardOpen(!boardOpen)}
          onPick={(p) => {
            setSelectedId(p.id);
            fly(p.lat, p.lng);
          }}
        />
      )}

      <div className="legend">
        <button
          className={`mission-toggle ${missions ? "on" : ""}`}
          onClick={() => setMissions(!missions)}
          aria-pressed={missions}
          title={`Potholes that are new or haven't been confirmed in ${STALE_DAYS} days`}
        >
          🔎 Needs a check{stats ? ` (${stats.needsVerification})` : ""}
        </button>
        {STATUSES.map((s) => (
          <span key={s}>
            <i style={{ background: STATUS_META[s].hex }} />
            {STATUS_META[s].label}
          </span>
        ))}
      </div>

      {missions && !reporting && !selectedId && (
        <div className="hint">
          {shown.length
            ? `${shown.length} pothole${shown.length === 1 ? "" : "s"} need a fresh look. If you pass one safely, tap it and confirm.`
            : "Nothing needs checking right now. Nice work, Corpus Christi!"}
        </div>
      )}

      {reporting && !draft && (
        <div className="hint">
          Tap the exact spot of the pothole on the map
          <button
            className="link"
            onClick={() =>
              navigator.geolocation?.getCurrentPosition(
                (pos) => {
                  place(pos.coords.latitude, pos.coords.longitude);
                  fly(pos.coords.latitude, pos.coords.longitude);
                },
                () => say("Couldn't get your location. Tap the map instead."),
                { enableHighAccuracy: true, timeout: 10000 },
              )
            }
          >
            or use my location
          </button>
        </div>
      )}

      {reporting && draft && (
        <ReportForm
          draft={draft}
          onCancel={cancelReport}
          onOpenExisting={(p) => {
            cancelReport();
            setSelectedId(p.id);
            fly(p.lat, p.lng);
          }}
          onDone={async (id) => {
            cancelReport();
            await refresh();
            setSelectedId(id);
            say("Thanks! Your pothole is on the map.");
          }}
        />
      )}

      {!reporting && selectedId && (
        <PotholePanel
          detail={detail}
          onClose={() => setSelectedId(null)}
          onChanged={async (d, becameRepaired) => {
            setDetail(d);
            if (becameRepaired) onRepairedNow();
            await refresh();
          }}
          say={say}
        />
      )}

      {celebrate && (
        <div className="celebrate" aria-live="polite">
          <div className="burst">🟢</div>
          <strong>Pothole eliminated!</strong>
          <span>Corpus Christi just got a little smoother.</span>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- */

function SearchBox({ onPick }: { onPick: (p: Place) => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 3) return;
    setBusy(true);
    setResults(await searchPlaces(q.trim()).catch(() => []));
    setBusy(false);
  };
  return (
    <form className="search" onSubmit={submit}>
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setResults(null);
        }}
        placeholder="Search an address or street…"
        aria-label="Search an address or street"
      />
      {busy && <span className="spinner" />}
      {results && (
        <ul className="results">
          {results.length === 0 && <li className="muted">No matches in Corpus Christi</li>}
          {results.map((r) => (
            <li key={r.label + r.lat}>
              <button
                type="button"
                onClick={() => {
                  onPick(r);
                  setResults(null);
                }}
              >
                {r.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

function Scoreboard({
  stats,
  open,
  onToggle,
  onPick,
}: {
  stats: Stats;
  open: boolean;
  onToggle: () => void;
  onPick: (p: PotholeSummary) => void;
}) {
  const pct = stats.discovered ? (stats.repaired / stats.discovered) * 100 : 0;
  return (
    <aside className={`board ${open ? "" : "collapsed"}`}>
      <button className="board-head" onClick={onToggle} aria-expanded={open}>
        <span>Citywide scoreboard</span>
        <span>{open ? "−" : "+"}</span>
      </button>
      <div className="progress" title="Share of potholes reported here that are confirmed fixed">
        <div style={{ width: `${pct}%` }} />
        <span>{pct.toFixed(0)}% of reported potholes fixed</span>
      </div>
      {open && (
        <>
          <div className="tiles">
            <Tile label="Reported" value={stats.discovered} />
            <Tile label="Fixed" value={stats.repaired} accent="#22c55e" />
            <Tile label="Still open" value={stats.active} accent="#ef4444" />
            <Tile label="City has it" value={stats.filed} />
            <Tile label="Need a check" value={stats.needsVerification} accent="#f97316" />
            <Tile
              label="Median days to fix"
              value={stats.medianDaysToRepair === null ? "–" : stats.medianDaysToRepair}
            />
          </div>
          {stats.discovered === 0 ? (
            <p className="muted small">No potholes on the map yet. Be the first to report one.</p>
          ) : (
            <>
              {stats.neighborhoods.length > 0 && (
                <div className="board-list">
                  <h3>Take back your neighborhood</h3>
                  <ol>
                    {stats.neighborhoods.slice(0, 6).map((n, i) => (
                      <li key={n.name}>
                        <span>
                          {i + 1}. {n.name}
                        </span>
                        <span className="muted">
                          {n.repaired}/{n.reported} fixed · {n.confirmations} check{n.confirmations === 1 ? "" : "s"}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <BoardList title="Most wanted" items={stats.mostWanted} onPick={onPick} right={(p) => `${p.votes} votes`} />
              <BoardList
                title="Oldest unresolved"
                items={stats.oldest}
                onPick={onPick}
                right={(p) => `${daysSince(p.createdAt)} days`}
              />
              {stats.worstStreets.length > 0 && (
                <div className="board-list">
                  <h3>Worst streets</h3>
                  <ol>
                    {stats.worstStreets.map((s) => (
                      <li key={s.street}>
                        <span>{s.street}</span>
                        <span className="muted">{s.count}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}
          <p className="muted small fine">
            {stats.votes} votes · {stats.photos} photos · {stats.contributors} neighbors helping
          </p>
        </>
      )}
    </aside>
  );
}

function Tile({ label, value, accent }: { label: string; value: number | string; accent?: string }) {
  return (
    <div className="tile">
      <strong style={accent ? { color: accent } : undefined}>
        {typeof value === "number" ? value.toLocaleString() : value}
      </strong>
      <span>{label}</span>
    </div>
  );
}

function BoardList({
  title,
  items,
  onPick,
  right,
}: {
  title: string;
  items: PotholeSummary[];
  onPick: (p: PotholeSummary) => void;
  right: (p: PotholeSummary) => string;
}) {
  if (!items.length) return null;
  return (
    <div className="board-list">
      <h3>{title}</h3>
      <ol>
        {items.map((p) => (
          <li key={p.id}>
            <button onClick={() => onPick(p)}>
              <i style={{ background: STATUS_META[p.status].hex }} />
              {potholeName(p)}
            </button>
            <span className="muted">{right(p)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export const potholeName = (p: PotholeSummary) =>
  p.nickname || (p.street ? `Pothole on ${p.street}` : `Pothole #${p.id}`);

/* ---------------------------------------------------------------- */

function ReportForm({
  draft,
  onCancel,
  onDone,
  onOpenExisting,
}: {
  draft: Draft;
  onCancel: () => void;
  onDone: (id: number) => void;
  onOpenExisting: (p: PotholeSummary) => void;
}) {
  const [nickname, setNickname] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState(5);
  const [street, setStreet] = useState(draft.street);
  const [ticketNumber, setTicketNumber] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<PotholeSummary | null>(null);

  useEffect(() => setStreet(draft.street), [draft.street]);
  useEffect(() => setDuplicate(null), [draft.lat, draft.lng]);

  const submit = async (force = false) => {
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.set("lat", String(draft.lat));
      fd.set("lng", String(draft.lng));
      fd.set("street", street);
      fd.set("nickname", nickname);
      fd.set("description", description);
      fd.set("severity", String(severity));
      fd.set("ticketNumber", ticketNumber);
      if (force) fd.set("force", "1");
      for (const f of files) fd.append("photo", await shrinkPhoto(f));
      const { id } = await api<{ id: number }>("/api/potholes", { method: "POST", body: fd });
      onDone(id);
    } catch (e) {
      const err = e as Error & { status?: number; body?: { duplicateOf?: PotholeSummary } };
      if (err.status === 409 && err.body?.duplicateOf) setDuplicate(err.body.duplicateOf);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="panel">
      <div className="panel-head">
        <h2>Report a pothole</h2>
        <button className="icon" onClick={onCancel} aria-label="Cancel">
          ×
        </button>
      </div>
      <p className="muted small">Pin dropped. Tap the map again to move it. Never use your phone while driving.</p>

      <label>
        Street
        <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Looking up the street…" maxLength={120} />
      </label>
      <label>
        Photos <span className="muted">(up to 4, helps the city find it)</span>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          onChange={(e) => setFiles([...(e.target.files || [])].slice(0, 4))}
        />
      </label>
      {files.length > 0 && (
        <div className="thumbs">
          {files.map((f, i) => (
            <img key={i} src={URL.createObjectURL(f)} alt="" />
          ))}
        </div>
      )}
      <label>
        How bad is it? <strong>{severity}/10</strong>
        <input type="range" min={1} max={10} value={severity} onChange={(e) => setSeverity(+e.target.value)} />
        <span className="scale muted small">
          <span>Annoying</span>
          <span>Tire-eater</span>
        </span>
      </label>
      <label>
        Give it a nickname <span className="muted">(optional)</span>
        <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="e.g. The Grand Canyon" maxLength={60} />
      </label>
      <label>
        Details <span className="muted">(optional)</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Which lane, how deep, nearest cross street…"
          rows={3}
          maxLength={1000}
        />
      </label>
      <label>
        Already reported it to the city? <span className="muted">(311 ticket #, optional)</span>
        <input value={ticketNumber} onChange={(e) => setTicketNumber(e.target.value)} placeholder="e.g. 12345678" maxLength={40} />
      </label>

      {duplicate && (
        <div className="notice">
          <strong>Someone already reported a pothole right here.</strong>
          <p>
            {potholeName(duplicate)} has {duplicate.votes} votes. Confirm it and add your photo there instead?
          </p>
          <div className="row">
            <button className="primary" onClick={() => onOpenExisting(duplicate)}>
              Open it
            </button>
            <button className="ghost" disabled={busy} onClick={() => submit(true)}>
              It's a different one
            </button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {!duplicate && (
        <button className="primary wide" disabled={busy} onClick={() => submit()}>
          {busy ? "Sending…" : "Put it on the map"}
        </button>
      )}
      <p className="muted small">
        We match reports to the city's public work orders automatically. If the city doesn't have it yet, call 311 or
        use the MyCC311 app, then add the ticket number here.{" "}
        <a href={CITY_311_URL} target="_blank" rel="noreferrer">
          City 311 info
        </a>
      </p>
    </aside>
  );
}

/* ---------------------------------------------------------------- */

function PotholePanel({
  detail,
  onClose,
  onChanged,
  say,
}: {
  detail: PotholeDetail | null;
  onClose: () => void;
  onChanged: (d: PotholeDetail, becameRepaired: boolean) => void;
  say: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [uploadKind, setUploadKind] = useState<PhotoKind>("before");
  const fileRef = useRef<HTMLInputElement>(null);

  if (!detail) {
    return (
      <aside className="panel">
        <div className="panel-head">
          <h2>Loading…</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
      </aside>
    );
  }
  const d = detail;
  const reload = async () => api<PotholeDetail>(`/api/potholes/${d.id}`);

  const act = async (fn: () => Promise<PotholeDetail>) => {
    setBusy(true);
    try {
      const next = await fn();
      onChanged(next, d.status !== "repaired" && next.status === "repaired");
    } catch (e) {
      say((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const vote = () =>
    act(async () => {
      await api(`/api/potholes/${d.id}/vote`, { method: "POST" });
      return reload();
    });
  const report = (kind: "still_there" | "fixed" | "damage") =>
    act(async () => {
      const next = await api<PotholeDetail>(`/api/potholes/${d.id}/reports`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      if (kind === "still_there") say("Thanks for checking! Your neighborhood gets the credit.");
      if (kind === "fixed") say("Thanks! An after photo helps prove it's fixed.");
      return next;
    });
  const pickPhoto = (kind: PhotoKind) => {
    setUploadKind(kind);
    fileRef.current?.click();
  };
  const upload = (file: File) =>
    act(async () => {
      const fd = new FormData();
      fd.set("photo", await shrinkPhoto(file));
      fd.set("kind", uploadKind);
      await api(`/api/potholes/${d.id}/photos`, { method: "POST", body: fd });
      say("Photo added. Thanks!");
      return reload();
    });
  const share = async () => {
    const url = `${window.location.origin}/?p=${d.id}`;
    const text = `${potholeName(d)} has been unresolved for ${daysSince(d.createdAt)} days. Vote to get it fixed:`;
    if (navigator.share) await navigator.share({ title: "No More Potholes", text, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(`${text} ${url}`);
      say("Link copied");
    }
  };

  const meta = STATUS_META[d.status];
  const repaired = d.status === "repaired";
  const stale = needsVerification(d);
  const before = d.photos.filter((p) => p.kind === "before");
  const after = d.photos.filter((p) => p.kind === "after");
  const sinceCheck = daysSince(d.lastConfirmedAt);

  return (
    <aside className="panel">
      <div className="panel-head">
        <div>
          <span className="muted small">
            Pothole #{String(d.id).padStart(5, "0")} · {d.neighborhood}
          </span>
          <h2>{potholeName(d)}</h2>
        </div>
        <button className="icon" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <div className="row">
        <span className="chip" style={{ background: meta.hex }}>
          {meta.label}
        </span>
        <span className={`chip ticket ${d.ticketStatus}`}>
          {TICKET_LABEL[d.ticketStatus]}
          {d.ticketNumber ? ` · #${d.ticketNumber}` : ""}
        </span>
        {d.source === "city" && <span className="chip ticket">From city records</span>}
        {d.funded && <span className="chip funded">Funding secured</span>}
      </div>

      {stale && !repaired && (
        <div className="mission">
          <strong>🔎 Needs a check</strong>
          <span>
            {d.status === "reported"
              ? "Help verify this report. If you pass by safely, confirm it's still there."
              : `Nobody has confirmed this in ${sinceCheck} days. Is it still there?`}
          </span>
        </div>
      )}

      {before.length > 0 ? (
        <PhotoStrip title={after.length ? "Before" : undefined} photos={before} onOpen={setLightbox} />
      ) : (
        <div className="no-photo muted small">No photos yet. Add one so the city can see it.</div>
      )}
      {after.length > 0 && <PhotoStrip title="After" photos={after} onOpen={setLightbox} />}

      <dl className="facts">
        <div>
          <dt>Location</dt>
          <dd>{d.street || `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`}</dd>
        </div>
        <div>
          <dt>Severity (community)</dt>
          <dd>
            {d.severity}/10
            {d.proSeverity !== null && <span className="muted small"> · city: {d.proSeverity}/10</span>}
          </dd>
        </div>
        <div>
          <dt>Community votes</dt>
          <dd>{d.votes}</dd>
        </div>
        <div>
          <dt>{repaired ? "Took to fix" : d.source === "city" ? "On the city's list for" : "Days unresolved"}</dt>
          <dd>
            {d.source === "city" && !repaired ? "at least " : ""}
            {daysSince(d.createdAt, d.repairedAt)} days
          </dd>
        </div>
        <div>
          <dt>Neighbors confirming</dt>
          <dd>
            {d.stillThereCount}
            <span className="muted small"> · last {sinceCheck === 0 ? "today" : `${sinceCheck}d ago`}</span>
          </dd>
        </div>
        <div>
          <dt>Vehicle damage reports</dt>
          <dd>{d.damageReports}</dd>
        </div>
      </dl>
      {d.description && <p className="desc">{d.description}</p>}

      {!repaired && (
        <button className={`primary wide ${d.mine.voted ? "voted" : ""}`} disabled={busy} onClick={vote}>
          {d.mine.voted ? "✓ You voted to fix this" : "👍 Vote to get it fixed"}
        </button>
      )}
      <div className="row">
        {!repaired && (
          <button
            className="ghost"
            disabled={busy || (d.mine.stillThere && !stale)}
            onClick={() => report("still_there")}
          >
            {d.mine.stillThere && !stale ? "✓ Confirmed" : "Still there"}
          </button>
        )}
        {!repaired && (
          <button className="ghost" disabled={busy || d.mine.fixed} onClick={() => report("fixed")}>
            {d.mine.fixed ? `✓ Marked fixed (${d.fixedCount}/3)` : "It's been fixed"}
          </button>
        )}
        {!repaired && (
          <button className="ghost" disabled={busy} onClick={() => pickPhoto("before")}>
            Add photo
          </button>
        )}
        {(repaired || d.mine.fixed) && (
          <button className="ghost" disabled={busy} onClick={() => pickPhoto("after")}>
            Add an after photo
          </button>
        )}
        {!repaired && (
          <button className="ghost" disabled={busy} onClick={() => report("damage")}>
            It damaged my car
          </button>
        )}
        <button className="ghost" onClick={share}>
          Share
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f);
          e.target.value = "";
        }}
      />
      {!repaired && (
        <p className="muted small">
          Turns orange once 3 neighbors confirm it and green once 3 say it's fixed.{" "}
          {d.ticketStatus === "not_filed"
            ? "The city doesn't have a work order for this yet. Calling 311 or using MyCC311 gets one started. "
            : ""}
          <a href={CITY_311_URL} target="_blank" rel="noreferrer">
            City 311 info
          </a>
          .
        </p>
      )}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={`/api/photos/${lightbox}`} alt="Pothole photo" />
        </div>
      )}
    </aside>
  );
}

function PhotoStrip({
  title,
  photos,
  onOpen,
}: {
  title?: string;
  photos: { id: number }[];
  onOpen: (id: number) => void;
}) {
  return (
    <div>
      {title && <h3 className="strip-title">{title}</h3>}
      <div className="gallery">
        {photos.map((ph) => (
          <button key={ph.id} onClick={() => onOpen(ph.id)}>
            <img src={`/api/photos/${ph.id}`} alt={`${title || "Pothole"} photo`} loading="lazy" />
          </button>
        ))}
      </div>
    </div>
  );
}
