"use client";

import { useCallback, useEffect, useState } from "react";
import { api, track } from "@/lib/client";
import { DAILY_CAP, LeaderRow, Leaderboard as Board, NAME_MAX, Period, TOP } from "@/lib/leaderboard";
import { buzz, burst, sfx } from "@/lib/fx";
import { XP } from "@/lib/xp";

const points = (n: number) => `${n.toLocaleString()} ${n === 1 ? "point" : "points"}`;
const place = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "TH" : (["TH", "ST", "ND", "RD"][n % 10] ?? "TH")}`;
/** Arcade scores are zero-padded. */
const score = (n: number) => String(n).padStart(6, "0");
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** "3 finds · 5 checks": what earned the points. */
function deeds(r: LeaderRow) {
  const parts = [
    r.reports && plural(r.reports, "find"),
    r.fixes && plural(r.fixes, "fix", "fixes"),
    r.checks && plural(r.checks, "check"),
    r.photos && plural(r.photos, "photo"),
    r.votes && plural(r.votes, "vote"),
    r.bugs && plural(r.bugs, "bug"),
    r.ideas && plural(r.ideas, "idea"),
  ].filter(Boolean);
  return parts.join(" · ");
}

function timeLeft(endsAt: string) {
  const h = Math.max(0, (Date.parse(endsAt) - Date.now()) / 3600_000);
  return h >= 24 ? plural(Math.floor(h / 24), "day") : h >= 1 ? plural(Math.floor(h), "hour") : "Final hour";
}

export default function Leaderboard({ onPlay, say }: { onPlay: () => void; say: (msg: string) => void }) {
  const [period, setPeriod] = useState<Period>("week");
  const [boards, setBoards] = useState<Partial<Record<Period, Board>>>({});
  const [openId, setOpenId] = useState<string | null>(null);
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
    const text = `I'm #${rank} on the Pothole Warriors board${period === "week" ? " this week" : ""}. Come help fix Corpus Christi, or try to beat my score.`;
    track("share");
    if (navigator.share) await navigator.share({ title: "No More Potholes", text, url }).catch(() => {});
    else {
      const ok = await navigator.clipboard.writeText(`${text} ${url}`).then(() => true, () => false);
      say(ok ? "Copied. Paste it anywhere to brag." : "Couldn't copy the link.");
    }
  };

  const me = board?.me ?? null;
  const inTop = Boolean(board?.players.some((r) => r.me));

  return (
    <>
      <div className="seg-toggle">
        {(["week", "all"] as Period[]).map((p) => (
          <button key={p} className={period === p ? "on" : ""} aria-pressed={period === p} onClick={() => setPeriod(p)}>
            {p === "week" ? "This week" : "All time"}
          </button>
        ))}
      </div>
      {!board && <p className="muted small">{failed ? "Couldn't load the board. Trying again in a moment." : "Loading the board..."}</p>}

      {board && (
        <>
          <section className="arcade" key={period} aria-label={`Pothole Warriors, ${period === "week" ? "this week" : "all time"}`}>
            <div className="arcade-top">
              <span>
                <em>You</em>
                {score(me?.points ?? 0)}
              </span>
              <span>
                <em>Hi-score</em>
                {score(board.players[0]?.points ?? 0)}
              </span>
              <span>
                <em>{period === "week" ? "Ends in" : "Warriors"}</em>
                {period === "week" ? timeLeft(board.endsAt) : board.total}
              </span>
            </div>
            <h3>
              Top {TOP}
              <small>Pothole Warriors</small>
            </h3>
            <ol>
              <li className="arcade-head" aria-hidden>
                <span>Rank</span>
                <span>Name</span>
                <span>Score</span>
              </li>
              {Array.from({ length: TOP }, (_, i) => {
                const r = board.players[i];
                return r ? (
                  <Row key={r.id} r={r} i={i} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)} onProps={() => props(r)} />
                ) : (
                  <li key={i} className={`c${i} vacant`} style={{ animationDelay: `${i * 0.07}s` }}>
                    <span className="line">
                      <span>{place(i + 1)}</span>
                      <span>Open spot</span>
                      <span>------</span>
                    </span>
                  </li>
                );
              })}
              {me?.rank && !inTop && <Row r={me} i={TOP} open={openId === me.id} onToggle={() => setOpenId(openId === me.id ? null : me.id)} onProps={() => {}} />}
            </ol>
            {me?.warrior ? (
              <p className="arcade-tip">Tap a warrior to give props</p>
            ) : (
              <button className="arcade-start" onClick={onPlay}>
                Report a pothole to enter
              </button>
            )}
          </section>
          {me?.warrior && (
            <MyRank
              key={`${me.id}-${me.named}`}
              me={me}
              period={period}
              cutoff={board.players[TOP - 1]?.points ?? 0}
              onShare={share}
              onRenamed={() => {
                // Both lists show the name.
                setBoards((prev) => ({ [period]: prev[period] }));
                load(period);
              }}
            />
          )}
          {period === "week" && <p className="race-clock">Everyone starts at zero again on Monday.</p>}
          <details className="how-points">
            <summary>How points work</summary>
            <ul>
              <li>New pothole with a photo <b>+{XP.report}</b>, without one <b>+{XP.quick}</b></li>
              <li>Photo proof that one got fixed <b>+{XP.fixPhoto}</b></li>
              <li>Photo of someone else&apos;s pothole <b>+{XP.photo}</b></li>
              <li>Check on a pothole <b>+{XP.verify}</b></li>
              <li>Vote <b>+{XP.vote}</b></li>
              <li>Tell us about a bug in the game that we then fix <b>+{XP.bounty}</b></li>
              <li>Send us an idea that we then build <b>+{XP.bounty}</b></li>
            </ul>
            <p>
              Report one pothole and you&apos;re a Pothole Warrior. Up to {DAILY_CAP.report} finds, {DAILY_CAP.photo} photos, {DAILY_CAP.check} checks and {DAILY_CAP.vote} votes count each day. Fake
              reports and photos lose their points. Bonus XP for streaks and installing the app raises your level, not your place here.
            </p>
          </details>
        </>
      )}
    </>
  );
}

function Row({ r, i, open, onToggle, onProps }: { r: LeaderRow; i: number; open: boolean; onToggle: () => void; onProps: () => void }) {
  return (
    <li className={`c${i} ${r.me ? "mine" : ""}`} style={{ animationDelay: `${i * 0.07}s` }}>
      <button className="line" onClick={onToggle} aria-expanded={open}>
        <span>{place(r.rank!)}</span>
        <span>{r.name}</span>
        <span>{score(r.points)}</span>
      </button>
      {open && (
        <div className="arcade-more">
          <small>{deeds(r)}</small>
          {r.me ? (
            <span className="props-btn mine">👏 {r.props}</span>
          ) : (
            <button className={`props-btn ${r.propped ? "on" : ""}`} onClick={onProps} aria-pressed={r.propped}>
              👏 {r.propped ? "Props given" : "Give props"} · {r.props}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function MyRank({
  me,
  period,
  cutoff,
  onShare,
  onRenamed,
}: {
  me: NonNullable<Board["me"]>;
  period: Period;
  /** Points of the last place on the board (0 while there are open spots). */
  cutoff: number;
  onShare: (rank: number) => void;
  onRenamed: () => void;
}) {
  const highScore = Boolean(me.rank && me.rank <= TOP);
  // Like the old machines: make the board, enter your name.
  const [editing, setEditing] = useState(highScore && !me.named);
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
            {points(me.points)}{period === "week" ? " this week" : ""}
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
        {me.rank === 1 ? (
          "You have the high score. Keep going, they're coming for you."
        ) : !me.rank ? (
          "No points yet this week. Report, check or vote to get back on the board."
        ) : highScore && me.next ? (
          <>
            <b>{points(me.next.gap)}</b> to pass {me.next.name}.
          </>
        ) : (
          <>
            <b>{points(cutoff - me.points + 1)}</b> to break into the top {TOP}.
          </>
        )}
      </p>
      {editing && highScore && !me.named && <b className="enter-name">New high score! Enter your name</b>}
      {editing ? (
        <form className="name-form" onSubmit={save}>
          <input autoFocus={me.named} value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Player name" aria-label="Player name" autoComplete="off" />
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
