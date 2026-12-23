"use client";

import { useCallback, useEffect, useState } from "react";
import { api, track } from "@/lib/client";
import { DAILY_CAP, LeaderRow, Leaderboard as Board, NAME_MAX, Period } from "@/lib/leaderboard";
import { buzz, burst, sfx } from "@/lib/fx";
import { XP } from "@/lib/xp";

const MEDAL = ["🥇", "🥈", "🥉"];
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** "3 finds · 5 checks": what earned the points. */
function deeds(r: LeaderRow) {
  const parts = [
    r.reports && plural(r.reports, "find"),
    r.fixes && plural(r.fixes, "fix", "fixes"),
    r.checks && plural(r.checks, "check"),
    r.photos && plural(r.photos, "photo"),
    r.votes && plural(r.votes, "vote"),
  ].filter(Boolean);
  return parts.slice(0, 3).join(" · ");
}

function timeLeft(endsAt: string) {
  const h = Math.max(0, (Date.parse(endsAt) - Date.now()) / 3600_000);
  return h >= 48 ? `${Math.floor(h / 24)} days left` : h >= 1 ? `${plural(Math.floor(h), "hour")} left` : "Final hour";
}

export default function Leaderboard({ onPlay, say }: { onPlay: () => void; say: (msg: string) => void }) {
  const [period, setPeriod] = useState<Period>("week");
  const [boards, setBoards] = useState<Partial<Record<Period, Board>>>({});
  const [failed, setFailed] = useState(false);
  const board = boards[period];

  const load = useCallback(async (p: Period) => {
    try {
      const b = await api<Board>(`/api/leaderboard?period=${p}`);
      setBoards((prev) => ({ ...prev, [p]: b }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    load(period);
    const t = setInterval(() => load(period), 30000);
    return () => clearInterval(t);
  }, [period, load]);

  const props = async (r: LeaderRow) => {
    if (r.propped) return say(`You already gave ${r.name} props this week.`);
    try {
      await api("/api/leaderboard/props", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: r.id }) });
    } catch (e) {
      return say((e as Error).message);
    }
    sfx("coin");
    buzz(20);
    burst("#FFC940");
    say(`👏 Props sent to ${r.name}.`);
    load(period);
  };

  const share = async (rank: number) => {
    const url = window.location.origin;
    const text = `I'm #${rank} on the No More Potholes leaderboard${period === "week" ? " this week" : ""}. Come help fix Corpus Christi, or try to pass me.`;
    track("share");
    if (navigator.share) await navigator.share({ title: "No More Potholes", text, url }).catch(() => {});
    else {
      const ok = await navigator.clipboard.writeText(`${text} ${url}`).then(() => true, () => false);
      say(ok ? "Copied. Paste it anywhere to brag." : "Couldn't copy the link.");
    }
  };

  const me = board?.me ?? null;
  const podium = board && board.players.length >= 3 ? board.players.slice(0, 3) : [];
  const rest = board ? board.players.slice(podium.length) : [];

  return (
    <>
      <div className="seg-toggle">
        {(["week", "all"] as Period[]).map((p) => (
          <button key={p} className={period === p ? "on" : ""} aria-pressed={period === p} onClick={() => setPeriod(p)}>
            {p === "week" ? "This week" : "All time"}
          </button>
        ))}
      </div>
      {!board && <p className="muted small">{failed ? "Couldn't load the leaderboard. Trying again in a moment." : "Loading the leaderboard..."}</p>}

      {board && (
        <>
          {me && (
            <MyRank
              me={me}
              period={period}
              onShare={share}
              onRenamed={() => {
                // Both lists show the name.
                setBoards((prev) => ({ [period]: prev[period] }));
                load(period);
              }}
            />
          )}
          {period === "week" && (
            <p className="race-clock">
              <b>⏱ {timeLeft(board.endsAt)}</b> Everyone starts at zero again on Monday.
            </p>
          )}
          {board.players.length === 0 && (
            <div className="empty">
              <p>Nobody is on {period === "week" ? "this week's" : "the"} board yet. Report one pothole and first place is yours.</p>
              <button className="cta small" onClick={onPlay}>
                Report a pothole
              </button>
            </div>
          )}
          {podium.length > 0 && (
            <ol className="podium" aria-label="Top three">
              {podium.map((r, i) => (
                <li key={r.id} className={`p${i + 1} ${r.me ? "mine" : ""}`}>
                  <span className="medal">{MEDAL[i]}</span>
                  <strong>{r.name}</strong>
                  <b>{r.points.toLocaleString()}</b>
                  <PropsButton r={r} onClick={() => props(r)} />
                </li>
              ))}
            </ol>
          )}
          {rest.length > 0 && (
            <ol className="crew-list leader-list">
              {rest.map((r) => (
                <Row key={r.id} r={r} onProps={() => props(r)} />
              ))}
            </ol>
          )}
          {me?.rank && !board.players.some((r) => r.me) && (
            <ol className="crew-list leader-list out-of-view">
              <Row r={me} onProps={() => {}} />
            </ol>
          )}
          <details className="how-points">
            <summary>How points work</summary>
            <ul>
              <li>New pothole with a photo <b>+{XP.report}</b>, without one <b>+{XP.quick}</b></li>
              <li>Photo proof that one got fixed <b>+{XP.fixPhoto}</b></li>
              <li>Photo of someone else&apos;s pothole <b>+{XP.photo}</b></li>
              <li>Check on a pothole <b>+{XP.verify}</b></li>
              <li>Vote <b>+{XP.vote}</b></li>
            </ul>
            <p>
              Up to {DAILY_CAP.report} finds, {DAILY_CAP.photo} photos, {DAILY_CAP.check} checks and {DAILY_CAP.vote} votes count each day. Fake
              reports and photos lose their points. Bonus XP for streaks and installing the app raises your level, not your place here.
            </p>
          </details>
        </>
      )}
    </>
  );
}

function Row({ r, onProps }: { r: LeaderRow; onProps: () => void }) {
  return (
    <li className={r.me ? "mine" : ""}>
      <span className="pos">{r.rank}</span>
      <span className="grow">
        <strong>{r.name}</strong>
        <small>{deeds(r)}</small>
      </span>
      <b className="pts">{r.points.toLocaleString()}</b>
      <PropsButton r={r} onClick={onProps} />
    </li>
  );
}

function PropsButton({ r, onClick }: { r: LeaderRow; onClick: () => void }) {
  if (r.me)
    return (
      <span className="props-btn mine" title="Props from other players">
        👏 {r.props}
      </span>
    );
  return (
    <button className={`props-btn ${r.propped ? "on" : ""}`} onClick={onClick} aria-pressed={r.propped} aria-label={`Give ${r.name} props. ${r.props} so far`}>
      👏 {r.props}
    </button>
  );
}

function MyRank({ me, period, onShare, onRenamed }: { me: NonNullable<Board["me"]>; period: Period; onShare: (rank: number) => void; onRenamed: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/leaderboard", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      setEditing(false);
      sfx("coin");
      onRenamed();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="my-rank">
      <div className="my-rank-top">
        <span className="my-pos display">{me.rank ? `#${me.rank}` : "–"}</span>
        <span className="grow">
          <strong>{me.name}</strong>
          <small>
            {me.points.toLocaleString()} points{period === "week" ? " this week" : ""}
            {me.props > 0 && ` · 👏 ${plural(me.props, "prop")}`}
          </small>
        </span>
        {me.rank && (
          <button className="chip-btn" onClick={() => onShare(me.rank!)}>
            Brag
          </button>
        )}
      </div>
      <p>
        {me.rank === 1
          ? "You're in first place. Keep going, they're coming for you."
          : me.rank && me.next
            ? <><b>{me.next.gap.toLocaleString()} points</b> to pass {me.next.name}.</>
            : "Report, check or vote on a pothole to get on the board."}
      </p>
      {editing ? (
        <form className="name-form" onSubmit={save}>
          <input autoFocus value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Player name" aria-label="Player name" autoComplete="off" />
          <button className="cta small" disabled={busy || name.trim().length < 2}>
            Save
          </button>
          <small className={err ? "error" : "muted"}>{err || "Everyone can see this. A nickname is perfect."}</small>
        </form>
      ) : (
        <button
          className="text-btn"
          onClick={() => {
            setName(me.named ? me.name : "");
            setErr("");
            setEditing(true);
          }}
        >
          {me.named ? "Change name" : "Pick your player name"}
        </button>
      )}
    </div>
  );
}
