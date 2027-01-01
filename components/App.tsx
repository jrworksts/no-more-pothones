"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CITY_311_URL,
  NEIGHBORHOODS,
  PhotoKind,
  PotholeDetail,
  PotholeSummary,
  REPAIR_THRESHOLD,
  RoadOwner,
  Stats,
  TICKET_LABEL,
  VERIFY_THRESHOLD,
  isFixCheck,
  needsVerification,
  distanceMeters,
  inCity,
} from "@/lib/types";
import { PRIZE_ADDRESS, PRIZE_TERMS, PRIZE_URL } from "@/lib/prizeTerms";
import { api, daysSince, Place, rememberSource, shrinkPhoto, startGoogleAnalytics, streetAt, track } from "@/lib/client";
import { byPriority, inLine, priorityRanks } from "@/lib/priority";
import { Suggestion, suggestPlaces } from "@/lib/places";
import type { FollowUpdate } from "@/lib/game";
import {
  BEACON,
  BeaconKind,
  Crew,
  Player,
  XP,
  XpAction,
  award,
  beaconOf,
  crews,
  loadPlayer,
  markChecked,
  markFixed,
  markSeen,
  nearby,
  newPlayer,
  nextCheck,
  nextFix,
  follow,
  followUpdates,
  recentlyChecked,
  unfollow,
  rankOf,
  savePlayer,
  streak,
  STREAK_BONUS,
  nextStreakGoal,
  playedToday,
  STARTER,
  StarterKey,
  BUG_HUNTER,
  GAME_CHANGER,
  FOUNDING_SCOUT,
  collectBounties,
  newBounties,
  finishStarter,
  nextStarter,
  setStarterDevice,
  skipStarter,
} from "@/lib/game";
import { BEACON_GLYPH, GLYPH } from "@/lib/icons";
import { buzz, burst, flyXp, isMuted, setMuted, sfx, shockwave, tapPoint, trackTaps } from "@/lib/fx";
import { nickname, oneLiner } from "@/lib/personality";
import {
  canPromptInstall,
  enablePush,
  initPwa,
  isInstalled,
  isPhone,
  onInstallChange,
  platform,
  promptInstall,
  pushPermission,
  pushSupported,
  syncPush,
} from "@/lib/pwa";
import { BLOCK_META, BlockColor, blockId, buildBlocks, greenShare } from "@/lib/blocks";
import type { MapMode } from "./CityMap";

import MapGuard from "./MapGuard";
import InstallGuide from "./InstallGuide";
import Leaderboard from "./Leaderboard";
import Feedback from "./Feedback";
import { TOP, type Leaderboard as LeaderData } from "@/lib/leaderboard";
const CityMap = dynamic(() => import("./CityMap"), { ssr: false, loading: () => <div className="map" /> });
const HAS_GOOGLE_3D = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY);
/** Opening clip; empty string turns it off. */
// Self-hosted copy of the Higgsfield "Option B" clip with the real skyline and new Harbor Bridge composited in.
const INTRO_VIDEO = "/art/intro.mp4";
/** Second where the clip's frame lines up with the key art; the clip holds there. */
const CLIP_STOP = 4.9;
/** Meters: past this, the phone is guessing and may land on the next street over. */
const ROUGH_FIX = 40;

/** `here`: pinned from the phone's location. `looked`: the street lookup finished. */
type Draft = { lat: number; lng: number; street: string; here?: boolean; looked?: boolean };
type Fix = { lat: number; lng: number; accuracy: number };
type Tab = "map" | "missions" | "leaders" | "crews" | "impact" | "mine" | "near";
type Spot = { label: string; lat: number; lng: number };
type Payoff = {
  xp: number;
  title: string;
  lines: { icon: string; text: string; color?: string }[];
  share?: { id: number; street: string };
  near?: { lat: number; lng: number };
  /** It was an "Is it fixed?" mission, so the next one is too. */
  fix?: boolean;
  /** Set when this action finished a starter mission. */
  starter?: { done: number; next: StarterKey | null; badge: boolean };
  /** A bug they reported got fixed: show the Bug Hunter badge. */
  bug?: boolean;
  /** An idea of theirs got built: show the Game Changer badge. */
  idea?: boolean;
};

function IdeaBadge() {
  return (
    <div className="scout-badge idea">
      <span aria-hidden>💡</span>
      <span>
        <b>Game Changer</b>
        <small>Had an idea so good we built it into the game.</small>
      </span>
    </div>
  );
}

function BugBadge() {
  return (
    <div className="scout-badge bug">
      <span aria-hidden>🐛</span>
      <span>
        <b>Bug Hunter</b>
        <small>Found a bug in the game and helped get it fixed.</small>
      </span>
    </div>
  );
}

export function Icon({ name, size = 18, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      dangerouslySetInnerHTML={{ __html: GLYPH[name] }}
    />
  );
}

export default function App() {
  const [potholes, setPotholes] = useState<PotholeSummary[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PotholeDetail | null>(null);
  const [mode, setMode] = useState<MapMode>(HAS_GOOGLE_3D ? "photoreal" : "map");
  const [reporting, setReporting] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; key: number; north?: boolean } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("map");
  const [intro, setIntro] = useState(true);
  const [player, setPlayer] = useState<Player>(newPlayer());
  const [loaded, setLoaded] = useState(false);
  const [streakWin, setStreakWin] = useState<{ days: number; xp: number } | null>(null);
  const [, bumpInstall] = useState(0);
  useEffect(() => onInstallChange(() => bumpInstall((n) => n + 1)), []);
  const [payoff, setPayoff] = useState<Payoff | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null); // the screen it was opened from
  const closeFeedback = useCallback(() => setFeedback(null), []);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [explainer, setExplainer] = useState(false);
  const [scanAsk, setScanAsk] = useState<{ find: boolean } | null>(null);

  const fly = (lat: number, lng: number, north = false) => setFlyTo({ lat, lng, north, key: Date.now() });
  const [muted, setMute] = useState(false);
  useEffect(() => {
    setMute(isMuted());
    const off = trackTaps();
    // A soft tick on the main buttons; the bigger sounds come from the rewards themselves.
    const tick = (e: MouseEvent) => {
      const b = (e.target as HTMLElement).closest?.("button");
      if (b && b.matches(".cta, .cta-ghost, .chip-btn, .tabs button, .explainer .text-btn, .mail-btn")) sfx("tap");
    };
    document.addEventListener("click", tick, true);
    return () => {
      off();
      document.removeEventListener("click", tick, true);
    };
  }, []);
  const say = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 4000);
  };

  useEffect(() => {
    // Start-over link: nomorepotholescc.com/?reset=1 wipes this phone's progress and replays the intro.
    if (new URLSearchParams(window.location.search).get("reset") === "1") {
      try {
        Object.keys(localStorage)
          .filter((k) => k.startsWith("nmp_"))
          .forEach((k) => localStorage.removeItem(k));
        sessionStorage.clear();
      } catch {}
      fetch("/api/reset", { method: "POST" })
        .catch(() => {})
        .finally(() => window.location.replace("/"));
      return;
    }
    rememberSource();
    startGoogleAnalytics();
    track("visit");
    initPwa();
    setStarterDevice(isPhone());
    setPlayer(loadPlayer());
    setLoaded(true);
    const deep = Number(new URLSearchParams(window.location.search).get("p")) > 0;
    let seen = false;
    try {
      seen = sessionStorage.getItem("nmp_intro") === "1";
    } catch {}
    let explained = false;
    try {
      explained = localStorage.getItem("nmp_explained") === "1";
    } catch {}
    // The installed app opens straight to the map for returning players.
    if (deep || seen || (isInstalled() && explained)) setIntro(false);
  }, []);

  /* Potholes this device voted for, so the "Your street" list can show it (the server is the truth). */
  const [votedIds, setVotedIds] = useState<number[]>([]);
  useEffect(() => {
    try {
      setVotedIds(JSON.parse(localStorage.getItem("nmp_votes") || "[]"));
    } catch {}
  }, []);
  const setVoted = (id: number, on: boolean) =>
    setVotedIds((prev) => {
      if (prev.includes(id) === on) return prev;
      const next = on ? [...prev, id] : prev.filter((x) => x !== id);
      try {
        localStorage.setItem("nmp_votes", JSON.stringify(next));
      } catch {}
      return next;
    });
  useEffect(() => {
    if (detail) setVoted(detail.id, detail.mine.voted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail]);

  /* Email alerts (no account: an email follows potholes and keeps a copy of progress). */
  const [mailOn, setMailOn] = useState(false);
  const [mailed, setMailed] = useState<number[]>([]);
  const [savedEmail, setSavedEmail] = useState("");
  useEffect(() => {
    fetch("/api/alerts")
      .then((r) => r.json())
      .then((j) => setMailOn(Boolean(j.enabled)))
      .catch(() => {});
    try {
      setMailed(JSON.parse(localStorage.getItem("nmp_mailed") || "[]"));
      setSavedEmail(localStorage.getItem("nmp_email") || "");
    } catch {}
  }, []);
  const updatePlayer = (fn: (p: Player) => Player) =>
    setPlayer((p) => {
      const next = fn(p);
      savePlayer(next);
      return next;
    });

  const refresh = useCallback(async () => {
    const [list, s] = await Promise.all([api<PotholeSummary[]>("/api/potholes"), api<Stats>("/api/stats")]);
    setPotholes(list);
    setStats(s);
    return { list, s };
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    try {
      setDetail(await api<PotholeDetail>(`/api/potholes/${id}`));
    } catch {
      setDetail(null);
    }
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

  /* ---------- Comeback loop: installed app, push alerts, streak bonuses ---------- */
  const [skips, setSkips] = useState<Record<string, number>>({});
  useEffect(() => {
    try {
      setSkips(JSON.parse(localStorage.getItem("nmp_skips") || "{}"));
    } catch {}
  }, []);
  const skip = (k: string) =>
    setSkips((prev) => {
      const next = { ...prev, [k]: Date.now() };
      try {
        localStorage.setItem("nmp_skips", JSON.stringify(next));
      } catch {}
      return next;
    });
  const skipped = (k: string) => Date.now() - (skips[k] || 0) < 3 * 86400000;

  const grantBadge = (badge: string, xpGain: number, action?: "install" | "alerts") =>
    updatePlayer((p) =>
      p.badges.includes(badge) ? p : { ...(action ? award(p, action) : { ...p, xp: p.xp + xpGain }), badges: [...p.badges, badge] },
    );
  const grantInstall = () => {
    if (player.badges.includes("installed")) return;
    track("installed");
    grantBadge("installed", XP.install, "install");
    const wasMission = !player.starter.includes("install") && STARTER.some((m) => m.key === "install");
    updatePlayer((p) => finishStarter(p, "install"));
    flyXp(XP.install);
    burst("#FF7800");
    sfx("fanfare");
    buzz(40);
    say(
      wasMission
        ? `📲 Mission complete! +${XP.install} XP. Next up: add a pothole next time you're out.`
        : `📲 App unlocked! +${XP.install} XP. Your potholes are one tap away now.`,
    );
  };
  // Installed before this mission existed: count it.
  useEffect(() => {
    if (loaded && player.badges.includes("installed") && !player.starter.includes("install")) updatePlayer((p) => finishStarter(p, "install"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, player.badges.length]);
  const skipMission = (key: StarterKey) => {
    track(`skip_${key}`);
    updatePlayer((p) => skipStarter(p, key));
    sfx("tap");
    say(key === "install" ? "Skipped. You can still add the app later for +100 XP." : "Mission skipped. On to the next one.");
  };
  const turnOnAlerts = async () => {
    const r = await enablePush(Object.keys(player.follows).map(Number)).catch(() => "unsupported" as const);
    if (r === "on") {
      track("push_on");
      grantBadge("alerts", XP.alerts, "alerts");
      flyXp(XP.alerts);
      sfx("coin");
      buzz(30);
      say(`🔔 Alerts on. +${XP.alerts} XP. We'll ping you the moment one of your potholes changes.`);
    } else {
      skip("alerts");
      say(r === "denied" ? "Alerts are blocked. You can switch them on later in your phone's settings." : "This browser can't do alerts.");
    }
  };

  /* "Add to home screen": the phone's own install prompt when there is one, else a picture guide. */
  const [guide, setGuide] = useState(false);
  const closeGuide = useCallback(() => setGuide(false), []);
  const startInstall = async () => {
    if (!canPromptInstall()) {
      track("install_guide");
      return setGuide(true);
    }
    if (await promptInstall()) {
      setGuide(false);
      grantInstall();
    }
  };

  // Opening the installed app for the first time pays out the bonus mission.
  useEffect(() => {
    if (!loaded) return;
    // Sent here from Facebook, Instagram etc. to finish installing in the real browser.
    const params = new URLSearchParams(window.location.search);
    const resume = params.get("install") === "1";
    if (resume) {
      const url = new URL(window.location.href);
      url.searchParams.delete("install");
      window.history.replaceState(null, "", url);
      if (isPhone() && !isInstalled()) {
        setIntro(false);
        setGuide(true);
      }
    }
    // Bring progress over from Safari (installed iPhone apps get their own storage).
    const carry = new URLSearchParams(window.location.search).get("carry");
    if (carry) {
      const url = new URL(window.location.href);
      url.searchParams.delete("carry");
      window.history.replaceState(null, "", url);
      try {
        const bin = atob(carry.replace(/-/g, "+").replace(/_/g, "/"));
        const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
        if (j.p && typeof j.p.xp === "number" && j.p.xp >= player.xp) {
          savePlayer({ ...newPlayer(), ...j.p });
          setPlayer(loadPlayer());
          if (resume && j.p.linkKey) setTimeout(() => linkScore(j.p.linkKey), 2500);
          if (j.e) localStorage.setItem("nmp_explained", "1");
          if (Array.isArray(j.v)) localStorage.setItem("nmp_votes", JSON.stringify(j.v));
        }
      } catch {}
    }
    if (isInstalled()) setTimeout(() => grantInstall(), 800);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Streak bonuses at 3, 7 and 30 days in a row.
  useEffect(() => {
    if (!loaded) return;
    const n = streak(player);
    const hit = STREAK_BONUS.find((b) => n >= b.days && !player.badges.includes(`streak${b.days}`));
    if (!hit) return;
    grantBadge(`streak${hit.days}`, hit.xp);
    track(`streak${hit.days}`);
    setStreakWin(hit);
    sfx("fanfare");
    buzz(60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, player.days.length, player.badges.length]);

  // Coming back: remind them their streak is on the line.
  const nudged = useRef(false);
  useEffect(() => {
    if (!loaded || intro || nudged.current) return;
    nudged.current = true;
    const n = streak(player);
    if (n > 0 && !playedToday(player)) {
      const goal = nextStreakGoal(n);
      setTimeout(
        () =>
          say(
            `🔥 Your ${n}-day streak is on the line. Vote, check or report today to keep it${goal ? ` (${goal.days} days = +${goal.xp} XP)` : ""}.`,
          ),
        2500,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, intro]);

  // Keep push alerts in step with what this device follows.
  const followKey = Object.keys(player.follows).sort().join(",");
  useEffect(() => {
    if (loaded) syncPush(followKey ? followKey.split(",").map(Number) : []);
  }, [loaded, followKey]);

  // "Open your progress on another phone" link from an alert email.
  useEffect(() => {
    const key = new URLSearchParams(window.location.search).get("restore");
    if (!key) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("restore");
    window.history.replaceState(null, "", url);
    fetch(`/api/alerts/restore?key=${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return say("That link has expired.");
        try {
          localStorage.setItem("nmp_mail_key", key);
        } catch {}
        const remote = j.progress as Player | null;
        if (remote && typeof remote.xp === "number" && remote.xp >= player.xp) {
          savePlayer({ ...newPlayer(), ...remote });
          setPlayer(loadPlayer());
          if (remote.linkKey) setTimeout(() => linkScore(remote.linkKey!), 2500);
          say("Your progress is back on this phone.");
        } else say("You're all set on this phone.");
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Keep the email's copy of progress current.
  useEffect(() => {
    let key = "";
    try {
      key = localStorage.getItem("nmp_mail_key") || "";
    } catch {}
    if (!key || !player.actions) return;
    const t = setTimeout(() => {
      fetch("/api/alerts/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key, progress: player }),
      }).catch(() => {});
    }, 3000);
    return () => clearTimeout(t);
  }, [player]);

  /* One leaderboard score per player, even when their phone hands them a second device id. */
  const linkScore = async (key: string) => {
    try {
      if (localStorage.getItem("nmp_linked") === key) return;
      await api("/api/leaderboard/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });
      localStorage.setItem("nmp_linked", key);
    } catch {} // Tried again next time the app opens.
  };
  useEffect(() => {
    if (!loaded || !player.actions) return;
    // Wait a moment so this device's cookie is set first.
    const t = setTimeout(async () => {
      if (player.linkKey) {
        // The installed iPhone app has its own cookies: join it to the score earned in Safari.
        if (isInstalled()) await linkScore(player.linkKey);
        return;
      }
      const r = await api<{ key: string }>("/api/leaderboard/link", { method: "POST" }).catch(() => null);
      if (r) updatePlayer((p) => ({ ...p, linkKey: r.key }));
    }, 2500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, player.actions > 0, player.linkKey]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set("p", String(selectedId));
    else url.searchParams.delete("p");
    window.history.replaceState(null, "", url);
    if (selectedId) loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadDetail]);

  const shown = useMemo(
    () => (tab === "missions" ? potholes.filter((p) => needsVerification(p)) : potholes),
    [tab, potholes],
  );
  const crewList = useMemo(() => crews(potholes, stats?.neighborhoods ?? []), [potholes, stats]);
  const blockMap = useMemo(() => buildBlocks(potholes), [potholes]);
  const ranks = useMemo(() => priorityRanks(potholes), [potholes]);
  const myCrew = crewList.find((c) => c.name === player.neighborhood) || null;
  const checksLeft = potholes.filter((p) => needsVerification(p)).length;
  const updates = useMemo(() => followUpdates(player, potholes), [player, potholes]);
  const following = Object.keys(player.follows).length;
  const isFollowing = (id: number) => Boolean(player.follows[id]);
  const toggleFollow = (p: PotholeSummary) => {
    if (!player.follows[p.id]) track("follow");
    if (isFollowing(p.id)) {
      updatePlayer((pl) => unfollow(pl, p.id));
      say("Stopped following.");
    } else {
      updatePlayer((pl) => follow(pl, p));
      say("Following. You'll see every update under My Corpus.");
    }
  };
  /** One-tap vote from the "Your street" list. Voting also follows the pothole. */
  const voteFx = () => {
    sfx("vote");
    buzz(18);
    burst("#CE8AFF");
  };
  const quickVote = async (p: PotholeSummary) => {
    if (votedIds.includes(p.id)) return;
    setVoted(p.id, true);
    try {
      const r = await api<{ voted: boolean }>(`/api/potholes/${p.id}/vote`, { method: "POST" });
      if (!r.voted) {
        // The vote endpoint toggles; this device had already voted, so put the vote back.
        await api(`/api/potholes/${p.id}/vote`, { method: "POST" });
        say("You already voted for this one.");
        return;
      }
    } catch (e) {
      setVoted(p.id, false);
      say((e as Error).message);
      return;
    }
    track("vote");
    voteFx();
    if (!player.follows[p.id]) updatePlayer((pl) => follow(pl, p));
    if (!player.starter.includes("vote")) {
      await celebrate("vote", "Vote counted", p.id, "vote");
      return;
    }
    updatePlayer((pl) => award(pl, "vote"));
    flyXp(XP.vote);
    const next = await refresh().catch(() => null);
    const r = priorityRanks(next?.list ?? potholes.map((x) => (x.id === p.id ? { ...x, votes: x.votes + 1 } : x))).get(p.id);
    say(r ? `Vote counted. It's #${r} on the fix-first list. You're following it.` : "Vote counted. You're following it.");
  };
  const autoFollow = (id: number) => {
    const p = potholes.find((x) => x.id === id);
    if (p && !player.follows[id]) updatePlayer((pl) => follow(pl, p));
  };
  const emailFollow = async (id: number, email: string) => {
    const r = await fetch("/api/alerts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, potholeId: id, progress: player }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) {
      say(j.error || "Couldn't sign you up. Try again.");
      return false;
    }
    const next = [...new Set([...mailed, id])];
    setMailed(next);
    setSavedEmail(email);
    try {
      localStorage.setItem("nmp_mailed", JSON.stringify(next.slice(-200)));
      localStorage.setItem("nmp_email", email);
      localStorage.setItem("nmp_mail_key", j.key);
    } catch {}
    autoFollow(id);
    say(j.isNew ? "You're in. Check your inbox: we'll email you when it changes." : "You already get emails for this one.");
    return true;
  };
  const findStreet = (pl: Place) => {
    track("find_street");
    leaveIntro();
    setSearchOpen(false);
    setSelectedId(null);
    setReporting(false);
    setSpot({ label: pl.label, lat: pl.lat, lng: pl.lng });
    setTab("near");
    fly(pl.lat, pl.lng);
  };

  /** Zoom to the player's current location (only inside Corpus Christi). */
  const locateMe = (then?: (here: Spot | null) => void) => {
    if (!navigator.geolocation) return then?.(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        if (!inCity(lat, lng)) {
          say("You look outside Corpus Christi, so we kept the citywide view.");
          return then?.(null);
        }
        track("locate");
        const here = { label: "Near you", lat, lng };
        setSpot(here);
        setSearchOpen(false);
        fly(lat, lng);
        then?.(here);
      },
      () => then?.(null),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  };

  /** The locate button: center the map on the player, facing north, with a blue dot that fades out before it goes stale. */
  const [me, setMe] = useState<Fix | null>(null);
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    if (!me) return;
    const t = setTimeout(() => setMe(null), 120000);
    return () => clearTimeout(t);
  }, [me]);
  const goToMe = async () => {
    if (locating) return;
    setLocating(true);
    const fix = await getFix(5000);
    setLocating(false);
    if (!fix) {
      const state = await navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((p) => p.state, () => null);
      return say(
        state === "denied"
          ? "Location is turned off for this site. Allow it in your browser's site settings, then tap again."
          : "Couldn't get your location. Try again, or search for your street.",
      );
    }
    if (!inCity(fix.lat, fix.lng)) return say("You look outside Corpus Christi, so we kept the map where it was.");
    track("locate");
    setMe(fix);
    setSpot({ label: "Near you", lat: fix.lat, lng: fix.lng });
    fly(fix.lat, fix.lng, true);
  };

  /** Locate, then report what the "scan" found nearby. */
  const scanArea = (find: boolean) =>
    locateMe((here) => {
      if (here) {
        const n = potholes.filter((x) => x.status !== "repaired" && distanceMeters(here.lat, here.lng, x.lat, x.lng) < 1609).length;
        sfx("coin");
        buzz(30);
        say(n > 0 ? `Scan complete: ${n} pothole${n === 1 ? "" : "s"} within a mile of you.` : "Scan complete: no known potholes within a mile. Be the first to report one.");
      }
      void find;
      setTab("map");
    });

  /** After the walkthrough: ask in-game first, and only show the browser prompt if they tap Scan. */
  const afterIntro = async (find: boolean) => {
    let state: string = "prompt";
    try {
      state = (await navigator.permissions?.query({ name: "geolocation" as PermissionName }))?.state ?? "prompt";
    } catch {}
    if (!navigator.geolocation || state === "denied") return setTab("map");
    if (state === "granted") return scanArea(find);
    setScanAsk({ find });
  };

  const open = (p: PotholeSummary) => {
    setReporting(false);
    setDraft(null);
    setSelectedId(p.id);
    fly(p.lat, p.lng);
  };
  /* Starter missions: "Accept mission" takes them to a pothole to practice on. */
  const mission = loaded ? nextStarter(player) : null;
  const [accepted, setAccepted] = useState<StarterKey | null>(null);
  const acceptMission = async (key: StarterKey) => {
    track(`accept_${key}`);
    setAccepted(key);
    sfx("coin");
    buzz(25);
    if (key === "install") return startInstall();
    const open_ = potholes.filter((x) => x.status !== "repaired" && !isFixCheck(x));
    const pool = key === "check" ? open_.filter((x) => needsVerification(x) && !isFixCheck(x) && !player.checked.includes(x.id)) : open_;
    const from = spot;
    const target = from
      ? [...pool].sort((a, b) => distanceMeters(from.lat, from.lng, a.lat, a.lng) - distanceMeters(from.lat, from.lng, b.lat, b.lng))[0]
      : key === "check"
        ? nextCheck(potholes, player.neighborhood, undefined, player.checked)
        : priorityRanks(pool).size
          ? pool.find((x) => priorityRanks(pool).get(x.id) === 1)
          : pool[0];
    if (!target) return say("No potholes to practice on yet. Report one when you're out!");
    setTab("map");
    fly(target.lat, target.lng);
    say(
      key === "check"
        ? "Here's the closest pothole that needs a check. Tap it to open it."
        : `Here's the ${from ? "closest pothole to you" : "most-wanted pothole in town"}. Tap it to open it.`,
    );
  };

  const goNextCheck = (near?: { lat: number; lng: number }, fixFirst = false) => {
    const here = selectedId ? [selectedId] : [];
    const check = () => nextCheck(potholes, player.neighborhood, near, [...player.checked, ...here]);
    const fix = () => nextFix(potholes, player.neighborhood, near, [...(player.fixMarked || []), ...here]);
    const p = fixFirst ? fix() ?? check() : check() ?? fix();
    if (p) open(p);
    else say("Every pothole near you is up to date. Nice work!");
  };

  /** "Is it fixed?" mission: take them to the closest pothole that came off the city's list. */
  const startFixMission = () => {
    track("fix_mission");
    sfx("coin");
    buzz(25);
    const go = (from: Spot | null) => {
      const p = nextFix(potholes, player.neighborhood, from ?? undefined, player.fixMarked);
      if (p) open(p);
      else say("Every one of these has been checked. Nice work!");
    };
    if (spot) go(spot);
    else locateMe(go);
  };

  /** Where this week's leaderboard puts the player right after a scoring action. */
  const lastRank = useRef<number | null>(null);
  const rankLine = async (): Promise<Payoff["lines"][number] | null> => {
    const board = await api<LeaderData>("/api/leaderboard").catch(() => null);
    const me = board?.me;
    if (!board || !me?.rank) return null;
    const was = lastRank.current;
    lastRank.current = me.rank;
    // First time in this week's top 10: the arcade moment.
    if (me.rank <= TOP) {
      let entered = false;
      try {
        entered = localStorage.getItem("nmp_top10") !== board.endsAt;
        localStorage.setItem("nmp_top10", board.endsAt);
      } catch {}
      if (entered)
        return { icon: "trophy", color: "#FFC940", text: `New high score! You're #${me.rank} on the Pothole Warriors board.${me.named ? "" : " Go enter your name."}` };
    }
    const text =
      me.rank === 1
        ? "You're #1 on the Pothole Warriors board this week."
        : `${was && me.rank < was ? `You climbed to #${me.rank} this week!` : `You're #${me.rank} this week.`}${me.next ? ` ${me.next.gap.toLocaleString()} point${me.next.gap === 1 ? "" : "s"} to pass ${me.next.name}.` : ""}`;
    return { icon: "trophy", color: "#FFC940", text };
  };

  /** Award XP, refresh, and show what the action moved: the block, the crew, the city. */
  const celebrate = async (action: XpAction | null, title: string, potholeId: number, starterKey?: StarterKey, fix = false) => {
    const prevList = potholes;
    const prevStats = stats;
    if (action) updatePlayer((p) => award(p, action));
    const origin = tapPoint();
    if (action) {
      flyXp(XP[action], origin);
      if (action !== "vote") burst(action === "repair" ? "#76F2B2" : "#FF7800", origin);
      buzz(20);
    }
    let starter: Payoff["starter"];
    if (starterKey && !player.starter.includes(starterKey)) {
      const after = finishStarter(player, starterKey);
      updatePlayer((p) => finishStarter(p, starterKey));
      const n = STARTER.findIndex((m) => m.key === starterKey) + 1;
      title = after.badges.includes(FOUNDING_SCOUT) && !player.badges.includes(FOUNDING_SCOUT) ? "Founding Scout unlocked" : `Starter mission ${n} complete`;
      starter = { done: after.starter.length, next: nextStarter(after)?.key ?? null, badge: after.badges.includes(FOUNDING_SCOUT) && !player.badges.includes(FOUNDING_SCOUT) };
    }
    const [next, standing] = await Promise.all([refresh().catch(() => null), action ? rankLine() : null]);
    const list = next?.list ?? prevList;
    const nextStats = next?.s ?? prevStats;
    const p = list.find((x) => x.id === potholeId) || prevList.find((x) => x.id === potholeId);
    const lines: Payoff["lines"] = standing ? [standing] : [];
    let blockChanged: string | null = null;
    if (p) {
      const id = blockId(p.lat, p.lng);
      const before = buildBlocks(prevList).get(id);
      const after = buildBlocks(list).get(id);
      if (after) {
        const m = BLOCK_META[after.color];
        if (before && before.color !== after.color) blockChanged = m.hex;
        if (!before || before.color !== after.color)
          lines.push({ icon: "map", color: m.hex, text: after.color === "green" || after.color === "gold" ? "Your block just turned green." : after.color === "check" ? "Your block now needs a check." : "Your block now has a confirmed pothole." });
        else if (after.color === "green" || after.color === "gold")
          lines.push({ icon: "map", color: m.hex, text: "Your block is green. Keep it that way." });
        else
          lines.push({
            icon: "map",
            color: m.hex,
            text: `Your block: ${after.open} open, ${after.needsCheck} waiting for a check, ${after.fixed} fixed. Help turn it green.`,
          });
      }
      const hoodName = p.neighborhood;
      const was = crews(prevList, prevStats?.neighborhoods ?? []);
      const now = crews(list, nextStats?.neighborhoods ?? []);
      const r0 = was.findIndex((c) => c.name === hoodName) + 1;
      const r1 = now.findIndex((c) => c.name === hoodName) + 1;
      const mine = now[r1 - 1];
      if (mine && r1 > 0) {
        if (r1 === 1) lines.push({ icon: "flag", text: `${hoodName} leads every crew in Corpus Christi.` });
        else if (r0 > r1) lines.push({ icon: "flag", text: `${hoodName} just moved up to #${r1} of ${now.length} crews.` });
        else {
          const ahead = now[r1 - 2];
          lines.push({
            icon: "flag",
            text: `${hoodName} is #${r1}. ${Math.max(1, ahead.xp - mine.xp + 1).toLocaleString()} crew XP to pass ${ahead.name}.`,
          });
        }
      }
    }
    const fixed = nextStats?.repaired ?? 0;
    lines.push({
      icon: "check",
      color: "#76F2B2",
      text: fixed
        ? `${fixed} pothole${fixed === 1 ? "" : "s"} confirmed fixed since launch. Next stop: a pothole-free Corpus.`
        : "We just launched. Every fix your neighbors confirm gets counted here, on the way to a pothole-free Corpus.",
    });
    // Big moments get the full screen; everything else celebrates in place and keeps you moving.
    const big = Boolean(starter) || Boolean(blockChanged) || action === "repair";
    if (blockChanged) shockwave(blockChanged, origin);
    if (!big) {
      const news = standing ?? lines.find((l) => l.icon === "flag");
      say(`${title}. ${news ? news.text : p ? `${nickname(p)} has been warned.` : ""}`.trim());
      return;
    }
    if (starter?.badge || action === "repair") sfx("fanfare");
    else if (!blockChanged) sfx("fixed");
    setPayoff({
      xp: action ? XP[action] : 0,
      title,
      lines,
      share: p ? { id: p.id, street: p.street } : undefined,
      near: p ? { lat: p.lat, lng: p.lng } : undefined,
      fix,
      starter,
    });
  };
  const sharePothole = async (id: number, street: string) => {
    const url = `${window.location.origin}/?p=${id}`;
    const known = potholes.find((x) => x.id === id);
    const text = `Corpus Christi, who else has met ${known ? nickname(known) : "this pothole"} on ${street || "this street"}? Help get it fixed. Let's make Corpus the first pothole-free city in America.`;
    track("share");
    if (navigator.share) await navigator.share({ title: "No More Potholes", text, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(`${text} ${url}`).catch(() => {});
      say("Link copied. Paste it in your neighborhood group.");
    }
  };

  const leaveIntro = () => {
    setIntro(false);
    try {
      sessionStorage.setItem("nmp_intro", "1");
    } catch {}
  };

  /** Phones: camera first, then pin it where you're standing. Desktop: tap the map. */
  const camRef = useRef<HTMLInputElement>(null);
  const fixRef = useRef<Promise<Fix | null> | null>(null);
  /** Goes up whenever the pin is set or dropped, so a slow location or street lookup can't overwrite a newer pin. */
  const pinSeq = useRef(0);
  const [shot, setShot] = useState<File[] | null>(null);
  const [nudging, setNudging] = useState(false);
  const [pinAsk, setPinAsk] = useState(false); // asking "are you standing at the pothole?"
  const [finding, setFinding] = useState(false); // searching for the pothole's street
  const camOpen = useRef(false);
  useEffect(() => {
    const el = camRef.current;
    if (!el) return;
    const cancel = () => {
      if (!camOpen.current) return;
      camOpen.current = false;
      noShot();
    };
    // Browsers that fire "cancel" tell us directly; others we catch when the page gets focus back with no photo.
    const back = () => setTimeout(() => camOpen.current && !el.files?.length && cancel(), 1200);
    el.addEventListener("cancel", cancel);
    window.addEventListener("focus", back);
    return () => {
      el.removeEventListener("cancel", cancel);
      window.removeEventListener("focus", back);
    };
  });
  const getFix = (maximumAge = 30000) =>
    new Promise<Fix | null>((res) => {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => res({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
        () => res(null),
        { enableHighAccuracy: true, timeout: 15000, maximumAge },
      );
    });
  const startReport = () => {
    leaveIntro();
    setSelectedId(null);
    setTab("map");
    cancelReport();
    const phone = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
    if (phone && camRef.current) {
      fixRef.current = null;
      // If location is already allowed, start the fix now so it matches where the photo is taken.
      navigator.permissions
        ?.query({ name: "geolocation" as PermissionName })
        .then((st) => {
          if (st.state === "granted" && !fixRef.current) fixRef.current = getFix();
        })
        .catch(() => {});
      camRef.current.value = "";
      camOpen.current = true;
      camRef.current.click();
      return;
    }
    setReporting(true);
  };
  /** No photo (camera closed): they may be reporting from home, so ask before using their location. */
  const noShot = () => {
    camOpen.current = false;
    track("camera_skip");
    setShot([]);
    setReporting(true);
    setPinAsk(true);
  };
  const onShot = (files: File[]) => {
    camOpen.current = false;
    track("camera_report");
    setShot(files.slice(0, 4));
    setReporting(true);
    say("Got it. Pinning it to where you're standing…");
    void pinHere();
  };
  /** Pin the report at the phone's location, unless they pick another spot while it loads. */
  const pinHere = async () => {
    setPinAsk(false);
    const seq = ++pinSeq.current;
    const fix = await (fixRef.current ?? getFix());
    if (seq !== pinSeq.current) return;
    fixRef.current = null;
    if (!fix) return say("Couldn't get your location. Find the street or tap the map.");
    place(fix.lat, fix.lng, { here: true });
    fly(fix.lat, fix.lng);
    say(
      fix.accuracy > ROUGH_FIX
        ? "Your phone is only guessing where you are. Check the street before you send it."
        : "Pinned where you're standing. Check that the street is right.",
    );
  };
  const cancelReport = () => {
    pinSeq.current++;
    setReporting(false);
    setDraft(null);
    setShot(null);
    setNudging(false);
    setPinAsk(false);
    setFinding(false);
  };
  const place = async (lat: number, lng: number, from: { here?: boolean; name?: string } = {}) => {
    const seq = ++pinSeq.current;
    setPinAsk(false);
    setFinding(false);
    setDraft({ lat, lng, street: "", here: from.here });
    const street = (await streetAt(lat, lng)) || from.name || "";
    if (seq === pinSeq.current) setDraft({ lat, lng, street, here: from.here, looked: true });
  };
  /** Picked from the street search: go there, then let them tap the exact spot. */
  const placeAt = (pl: Place) => {
    setNudging(true);
    place(pl.lat, pl.lng, { name: pl.label.split(",")[0].trim() });
    fly(pl.lat, pl.lng);
  };

  const showInstall =
    loaded && !nextStarter(player) && isPhone() && !isInstalled() && !player.badges.includes("installed") && !skipped("install");
  const showAlerts =
    loaded && !nextStarter(player) && !showInstall && pushSupported() && pushPermission() === "default" && !player.badges.includes("alerts") && !skipped("alerts");
  // "Is it fixed?" missions: potholes that came off the city's list.
  const offList = potholes.filter((p) => p.ticketStatus === "closed");
  const fixTotal = offList.length;
  // Ones this player already marked fixed count as done on their own card, while neighbors confirm.
  const fixLeft = offList.filter((p) => isFixCheck(p) && !player.fixMarked?.includes(p.id));
  const showFix = loaded && fixLeft.length > 0 && !skipped("fix");
  const packProgress = () => {
    const data = JSON.stringify({ p: player, e: localStorage.getItem("nmp_explained") === "1", v: votedIds });
    return btoa(String.fromCharCode(...new TextEncoder().encode(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  // iPhone apps on the home screen start with empty storage: put progress in the URL they'll save.
  const carryKey = (showInstall || nextStarter(player)?.key === "install") && platform() === "ios" ? `${player.xp}|${player.badges.length}|${followKey}|${player.linkKey ?? ""}` : "";
  useEffect(() => {
    if (!carryKey) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("carry", packProgress());
      window.history.replaceState(null, "", url);
    } catch {}
    return () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("carry");
      window.history.replaceState(null, "", url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carryKey]);

  // Controls stay hidden during the intro cards, then fly in with the first mission.
  const walkthrough = explainer || !!scanAsk;
  const [reveal, setReveal] = useState(false);

  // Bug bounties and idea bonuses: ask when the game opens or comes back to the front, and celebrate once nothing else is on screen.
  const [bounties, setBounties] = useState<{ ids: number[]; ideas: number[] }>({ ids: [], ideas: [] });
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible")
        api<{ ids: number[]; ideas: number[] }>("/api/bounty")
          .then(setBounties)
          .catch(() => {});
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  const won = loaded ? newBounties(player, bounties.ids) : [];
  // One kind at a time: bugs first, then ideas once that screen is closed.
  const wonBugs = won.filter((id) => !bounties.ideas.includes(id));
  const forIdea = won.length > 0 && !wonBugs.length;
  const wonBounties = forIdea ? won : wonBugs;
  const busyScreen = intro || walkthrough || reveal || reporting || !!draft || !!payoff || !!feedback || !!streakWin || guide || searchOpen;
  useEffect(() => {
    if (!wonBounties.length || busyScreen) return;
    const t = setTimeout(() => {
      const n = wonBounties.length;
      updatePlayer((p) => collectBounties(p, wonBounties, forIdea ? GAME_CHANGER : BUG_HUNTER));
      setPayoff({
        xp: XP.bounty * n,
        title: forIdea ? "Your idea is live!" : "Bug squashed!",
        lines: [
          {
            icon: "check",
            color: "#76F2B2",
            text: forIdea
              ? n > 1
                ? `You sent us ${n} ideas, and we built them. Thank you!`
                : "You sent us an idea, and we built it. Thank you!"
              : n > 1
                ? `You told us about ${n} bugs, and we fixed them. Thank you!`
                : "You told us about a bug, and we fixed it. Thank you!",
          },
        ],
        bug: !forIdea,
        idea: forIdea,
      });
      sfx("fanfare");
      burst(forIdea ? "#FFC940" : "#76F2B2");
      buzz(40);
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wonBounties.join(), busyScreen]);
  const wasWalkthrough = useRef(false);
  useEffect(() => {
    if (walkthrough) wasWalkthrough.current = true;
    else if (wasWalkthrough.current) {
      wasWalkthrough.current = false;
      setReveal(true);
      setTimeout(() => sfx("coin"), 650);
      const t = setTimeout(() => setReveal(false), 2600);
      return () => clearTimeout(t);
    }
  }, [walkthrough]);

  const hood = player.neighborhood;
  const rank = rankOf(player.xp);
  const days = streak(player);

  return (
    <div className={`app ${intro ? "in-intro" : ""} ${walkthrough ? "in-walkthrough" : ""} ${reveal ? "reveal" : ""}`}>
      <MapGuard>
        <CityMap
          potholes={shown}
          selectedId={selectedId}
          mode={mode}
          placing={reporting}
          draftPin={draft}
          flyTo={flyTo}
          me={me}
          intro={intro}
          onSelect={(id) => !reporting && setSelectedId(id)}
          onPlace={(lat, lng) => place(lat, lng)}
        />
      </MapGuard>
      <div className="grade" aria-hidden />

      {/* ---------- HUD ---------- */}
      <header className="hud-top">
        <button className="emblem glass" onClick={() => setTab("map")} aria-label="No More Potholes home">
          <Slashes />
          <span>
            <strong>No More Potholes</strong>
            <small>Corpus Christi, TX</small>
          </span>
        </button>

        <nav className="tabs glass" aria-label="Sections">
          {(
            [
              ["map", "Map"],
              ["missions", "Missions"],
              ["leaders", "Warriors"],
              ["impact", "Impact"],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              className={tab === k || (k === "leaders" && tab === "crews") ? "on" : ""}
              onClick={() => setTab((tab === k || (k === "leaders" && tab === "crews")) && k !== "map" ? "map" : k)}
            >
              {label}
              {k === "missions" && checksLeft > 0 && <em>{checksLeft}</em>}
            </button>
          ))}
        </nav>

        <div className="hud-right">
          {days > 0 && (
            <div className="glass streak" title="Days in a row you've helped">
              <Icon name="flame" size={16} /> {days}<span className="label"> day streak</span>
            </div>
          )}
          {!intro && (
            <button className="glass mute-btn search-btn" aria-label="Find my street" onClick={() => setSearchOpen(true)}>
              <Icon name="search" size={17} />
            </button>
          )}
          <button
            className="glass mute-btn"
            aria-label={muted ? "Turn sound on" : "Turn sound off"}
            title={muted ? "Sound off" : "Sound on"}
            onClick={() => {
              setMuted(!muted);
              setMute(!muted);
              if (muted) setTimeout(() => sfx("vote"), 0);
            }}
          >
            {muted ? "🔇" : "🔊"}
          </button>
          <button
            className="glass player"
            onClick={() => setTab(tab === "mine" ? "map" : "mine")}
            title={`My Corpus · ${player.xp} XP · ${rank.toNext} XP to ${rank.next ?? "max"}`}
          >
            {updates.length > 0 && <em className="updates-dot">{updates.length}</em>}
            <span className="lvl">{rank.level}</span>
            <span className="who">
              <strong>{rank.name}</strong>
              <span className="xpbar">
                <i style={{ width: `${Math.round(rank.progress * 100)}%` }} />
              </span>
            </span>
          </button>
        </div>
      </header>

      {!intro && (
        <div className={`search-wrap ${searchOpen ? "open" : ""}`} onClick={() => setSearchOpen(false)}>
          <div className="search-pop" onClick={(e) => e.stopPropagation()}>
            <div className="search-pop-head">
              <strong>Find my street</strong>
              <button className="icon-btn" aria-label="Close" onClick={() => setSearchOpen(false)}>
                ✕
              </button>
            </div>
            <AddressSearch
              key={searchOpen ? "focus" : "idle"}
              autoFocus={searchOpen}
              className="top-search glass"
              placeholder="Find an address or street"
              onPick={findStreet}
            />
            <button
              className="text-btn locate-btn"
              onClick={() =>
                locateMe((here) => {
                  if (!here) say("Couldn't get your location. Type your street instead.");
                  else setTab("near");
                })
              }
            >
              <Icon name="pin" size={16} /> Use my location
            </button>
          </div>
        </div>
      )}

      {!intro && !walkthrough && !reporting && !selectedId && tab === "map" && (
        <button className="glass feedback-tab" onClick={() => setFeedback("Map")}>
          <span aria-hidden>💬</span> Feedback
        </button>
      )}
      {!intro && !walkthrough && !reporting && !selectedId && tab === "map" && (
        <button className={`glass locate-fab ${locating ? "busy" : ""}`} aria-label="Show my location" title="Show my location" aria-busy={locating} onClick={goToMe}>
          <Icon name="location" size={22} />
        </button>
      )}
      {guide && <InstallGuide pack={packProgress} onInstall={startInstall} onClose={closeGuide} />}
      {feedback && <Feedback screen={feedback} onClose={closeFeedback} />}

      {HAS_GOOGLE_3D && !intro && (
        <button className="glass view-toggle" onClick={() => setMode(mode === "photoreal" ? "map" : "photoreal")}>
          {mode === "photoreal" ? "Street map" : "3D city"}
        </button>
      )}

      {!reporting && !selectedId && tab === "map" && nextStarter(player) && (
        <StarterCard
          player={player}
          compact={!!mission && accepted === mission.key && mission.key !== "install"}
          onSkip={skipMission}
          onInstall={startInstall}
        />
      )}

      {!reporting && !selectedId && tab === "map" && showInstall && (
        <InstallCard
          onInstall={startInstall}
          onSkip={() => skip("install")}
        />
      )}

      {!reporting && !selectedId && tab === "map" && showAlerts && <AlertsCard onOn={turnOnAlerts} onSkip={() => skip("alerts")} />}

      {streakWin && <StreakWin win={streakWin} onClose={() => setStreakWin(null)} />}

      {!reporting && !selectedId && tab === "map" && !nextStarter(player) && !showInstall && !showAlerts && showFix && (
        <FixMissionCard left={fixLeft.length} total={fixTotal} onGo={startFixMission} onSkip={() => skip("fix")} />
      )}

      {!reporting && !selectedId && tab === "map" && !nextStarter(player) && !showInstall && !showAlerts && !showFix && (
        <MissionCard
          crew={myCrew}
          hood={hood}
          hoodBlocks={[...blockMap.values()].filter((b) => b.neighborhood === hood)}
          fixed={stats?.repaired ?? 0}
          onNext={() => goNextCheck()}
          onPickHood={() => setTab("crews")}
        />
      )}

      {!selectedId && !reporting && (!mission || mission.key === "report") && (
        <button className="report-btn" onClick={startReport}>
          <Icon name="plus" size={22} /> Report pothole
        </button>
      )}

      {!selectedId && !reporting && tab === "map" && mission && mission.key !== "report" && accepted !== mission.key && (
        <button key={mission.key} className="report-btn accept-btn" onClick={() => acceptMission(mission.key)}>
          <Icon name="flag" size={22} /> Accept mission
        </button>
      )}

      {tab === "map" && !selectedId && !reporting && <Legend />}

      {tab !== "map" && !selectedId && !reporting && (
        <Drawer
          tab={tab}
          onTab={setTab}
          say={say}
          onClose={() => setTab("map")}
          potholes={potholes}
          stats={stats}
          crews={crewList}
          hood={hood}
          player={player}
          spot={spot}
          updates={updates}
          following={following}
          isFollowing={isFollowing}
          onFollow={toggleFollow}
          voted={(id) => votedIds.includes(id)}
          onVote={quickVote}
          onSeen={() => updatePlayer((pl) => markSeen(pl, potholes))}
          onReport={startReport}
          onFind={() => setSearchOpen(true)}
          onFeedback={() => setFeedback("My Corpus")}
          onOpen={open}
          onJoin={(name) => {
            updatePlayer((p) => ({ ...p, neighborhood: name }));
            say(`You're repping ${name}. Let's take it back.`);
          }}
        />
      )}

      <input
        ref={camRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => e.target.files?.length && onShot([...e.target.files])}
      />

      {reporting && pinAsk && (
        <div className="hint ask glass">
          <strong>Are you standing at the pothole?</strong>
          <button className="cta small" onClick={pinHere}>
            Yes, pin it here
          </button>
          <button
            className="cta-ghost small"
            onClick={() => {
              setPinAsk(false);
              setFinding(true);
            }}
          >
            No, find the street
          </button>
          <button className="link" onClick={cancelReport}>
            Cancel
          </button>
        </div>
      )}

      {reporting && finding && (
        <div className="hint ask glass">
          <strong>What street is the pothole on?</strong>
          <AddressSearch autoFocus className="find-street pin-search" placeholder="Type a street or address" onPick={placeAt} />
          <span className="muted small">Or tap the spot on the map.</span>
          <button className="link" onClick={() => (draft ? setFinding(false) : cancelReport())}>
            {draft ? "Back" : "Cancel"}
          </button>
        </div>
      )}

      {reporting && draft && nudging && !finding && (
        <div className="hint glass">
          <Icon name="pin" /> {draft.street ? `${draft.street}: tap` : "Tap"} the exact spot of the pothole
          <button className="cta small" onClick={() => setNudging(false)}>
            Done
          </button>
        </div>
      )}

      {reporting && !draft && !pinAsk && !finding && (
        <div className="hint glass">
          <Icon name="pin" /> Tap the exact spot of the pothole
          <button className="link" onClick={() => setFinding(true)}>
            or find the street
          </button>
          <button className="link" onClick={pinHere}>
            or use my location
          </button>
          <button className="link" onClick={cancelReport}>
            Cancel
          </button>
        </div>
      )}

      {reporting && draft && (
        <ReportForm
          draft={draft}
          initialFiles={shot}
          hidden={nudging || finding}
          onNudge={() => setNudging(true)}
          onWrongStreet={() => setFinding(true)}
          onCancel={cancelReport}
          onOpenExisting={open}
          onDone={async (id, withPhoto) => {
            track("report");
            if (withPhoto) track("photo");
            cancelReport();
            setSelectedId(id);
            await celebrate(withPhoto ? "report" : "quick", withPhoto ? "Pothole on the map, with proof" : "Pothole on the map. Add a photo later for +75 XP", id, "report");
            setTimeout(() => autoFollow(id), 0);
          }}
        />
      )}

      {!reporting && selectedId && (
        <MissionSheet
          detail={detail}
          hood={hood}
          rank={detail ? ranks.get(detail.id) ?? null : null}
          inLineCount={ranks.size}
          following={detail ? isFollowing(detail.id) : false}
          onFollow={() => detail && toggleFollow(detail)}
          mail={
            mailOn && detail
              ? { on: mailed.includes(detail.id), saved: savedEmail, send: (email: string) => emailFollow(detail.id, email) }
              : null
          }
          onClose={() => setSelectedId(null)}
          onNext={() => (detail ? goNextCheck({ lat: detail.lat, lng: detail.lng }, isFixCheck(detail)) : goNextCheck())}
          onChanged={async (d, action) => {
            // What it was before this answer: "still there" ends the mission.
            const fix = !!detail && isFixCheck(detail);
            setDetail(d);
            if (action === "verify" || action === "fixed" || action === "repaired") track("check");
            if (action === "photo" || action === "vote") track(action);
            if (action === "verify" || action === "fixed")
              updatePlayer((p) => follow(markChecked(p, d.id), d));
            if (action === "fixed" || action === "fixed_nophoto" || action === "repaired") updatePlayer((p) => markFixed(p, d.id));
            if (action === "verify") return celebrate("verify", fix ? "Not fixed. Back on the hit list" : "Mission complete", d.id, "check", fix);
            if (action === "fixed") return celebrate("fixPhoto", "Fix proof sent. It turns green as soon as the photo check passes", d.id, "check", fix);
            if (action === "fixed_nophoto") {
              updatePlayer((p) => follow(markChecked(p, d.id), d));
              return celebrate("fixQuick", `Marked fixed. ${REPAIR_THRESHOLD} neighbors turn it green, or snap a photo next time for +${XP.fixPhoto} XP`, d.id, "check", fix);
            }
            if (action === "photo") return celebrate("photo", "Evidence added", d.id, "report");
            if (action === "repaired") return celebrate("repair", "One down, Corpus", d.id, undefined, fix);
            if (action === "vote") voteFx();
            if (action === "vote" && !player.starter.includes("vote")) return celebrate("vote", "Vote counted", d.id, "vote");
            if (action === "vote") {
              updatePlayer((p) => award(p, "vote"));
              flyXp(XP.vote);
              const r = priorityRanks(potholes.map((p) => (p.id === d.id ? { ...p, votes: d.votes } : p))).get(d.id);
              say(r ? `Vote counted. It's #${r} on the fix-first list.` : "Vote counted.");
            }
            await refresh();
          }}
          say={say}
        />
      )}

      {intro && (
        <Landing
          onStart={() => {
            track("start");
            leaveIntro();
            setExplainer(true);
          }}
        />
      )}

      {explainer && (
        <Explainer
          stats={stats}
          onDone={(find) => {
            track("explained");
            setExplainer(false);
            try {
              localStorage.setItem("nmp_explained", "1");
            } catch {}
            afterIntro(find);
          }}
        />
      )}

      {scanAsk && (
        <ScanCard
          onScan={() => {
            const { find } = scanAsk;
            setScanAsk(null);
            track("scan_yes");
            scanArea(find);
          }}
          onSkip={() => {
            const { find } = scanAsk;
            setScanAsk(null);
            track("scan_no");
            setTab("map");
          }}
        />
      )}

      {payoff && (
        <div className="payoff-wrap" onClick={() => setPayoff(null)}>
          <div className="payoff glass clip" role="dialog" aria-live="polite" onClick={(e) => e.stopPropagation()}>
            <span className="kicker green">{payoff.title}</span>
            {payoff.xp > 0 && <strong className="payoff-xp">+{payoff.xp} XP</strong>}
            {payoff.bug && <BugBadge />}
            {payoff.idea && <IdeaBadge />}
            {payoff.starter?.badge && (
              <div className="scout-badge">
                <Icon name="shield" size={34} />
                <span>
                  <b>Founding Scout</b>
                  <small>One of the first in Corpus Christi to finish the starter missions.</small>
                </span>
              </div>
            )}
            {payoff.starter?.badge && <PrizeClaim compact />}
            {payoff.starter && (
              <div className="starter-steps" aria-label={`${payoff.starter.done} of ${STARTER.length} starter missions`}>
                {STARTER.map((m, i) => (
                  <i key={m.key} className={i < payoff.starter!.done ? "on" : ""} />
                ))}
                <b>
                  {payoff.starter.done} of {STARTER.length} starter missions
                </b>
              </div>
            )}
            <ul>
              {payoff.lines.map((l, i) => (
                <li key={i} style={{ animationDelay: `${0.35 + i * 0.35}s` }}>
                  <span className="dot" style={{ color: l.color || "var(--orange)" }}>
                    <Icon name={l.icon} size={18} />
                  </span>
                  {l.text}
                </li>
              ))}
            </ul>
            {payoff.starter?.next && (
              <p className="up-next">
                Up next: <b>{STARTER.find((m) => m.key === payoff.starter!.next)!.title}</b>
              </p>
            )}
            <div className="payoff-actions">
              <button
                className="cta"
                onClick={() => {
                  const near = payoff.near;
                  const nextKey = payoff.starter ? payoff.starter.next : nextStarter(player)?.key;
                  setPayoff(null);
                  if (nextKey) {
                    setSelectedId(null);
                    setTab("map");
                  } else goNextCheck(near, payoff.fix);
                }}
              >
                {payoff.starter?.next ? `Start mission ${STARTER.findIndex((m) => m.key === payoff.starter!.next) + 1}` : "Next mission"}{" "}
                <Icon name="arrow" />
              </button>
              {payoff.share && (
                <button className="cta-ghost" onClick={() => payoff.share && sharePothole(payoff.share.id, payoff.share.street)}>
                  <Icon name="share" size={18} /> Rally neighbors
                </button>
              )}
              <button className="text-btn" onClick={() => setPayoff(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast glass">{toast}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- */

function Slashes() {
  return (
    <svg className="slashes" width="34" height="22" viewBox="0 0 34 22" aria-hidden>
      <path d="M7 0h7L7 22H0zM17 0h7l-7 22h-7zM27 0h7l-7 22h-7z" fill="#FF7800" />
    </svg>
  );
}

function Landing({ onStart }: { onStart: () => void }) {
  const [leaving, setLeaving] = useState(false);
  // Opening clip plays once (car hits the pothole) and holds on the frame that matches the key art.
  // "playing" -> "held" (frozen frame stays as the backdrop) or "off" (still art only).
  const [clip, setClip] = useState<"playing" | "held" | "off">(INTRO_VIDEO ? "playing" : "off");
  const vid = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (clip !== "playing") return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let seen = false;
    try {
      seen = sessionStorage.getItem("nmp_clip") === "1";
    } catch {}
    if (reduce || seen) return setClip("off");
    let raf = 0;
    const tick = () => {
      const v = vid.current;
      if (v?.error) return setClip("off"); // failed before hydration attached onError
      if (v && (v.currentTime >= CLIP_STOP || v.ended)) return hold();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const t = setTimeout(() => setClip((c) => (c === "playing" ? "off" : c)), 9000); // never hold the page hostage
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip]);
  const hold = () => {
    const v = vid.current;
    if (v) {
      v.pause();
      if (Math.abs(v.currentTime - CLIP_STOP) > 0.15) v.currentTime = CLIP_STOP;
    }
    setClip("held");
    try {
      sessionStorage.setItem("nmp_clip", "1");
    } catch {}
  };
  const ready = clip !== "playing";
  return (
    <section className={`landing ${leaving ? "leaving" : ""}`}>
      <picture>
        <source media="(max-aspect-ratio: 4/5)" srcSet="/art/shoreline-hd-portrait.jpg" />
        <img src="/art/shoreline-hd.jpg" alt="" className="landing-art" />
      </picture>
      {INTRO_VIDEO && clip !== "off" && (
        <video
          ref={vid}
          className={`landing-clip ${ready ? "done" : ""}`}
          src={INTRO_VIDEO}
          muted
          autoPlay
          playsInline
          preload="auto"
          onEnded={hold}
          onError={() => setClip("off")}
          onClick={hold}
        />
      )}
      <div className={`landing-shade ${ready ? "" : "hold"}`} />
      {ready && (
        <div className="landing-copy intro-in">
          <div className="place">
            <Slashes /> Corpus Christi / Texas
          </div>
          <h1>
            No more
            <br />
            potholes<span>.</span>
          </h1>
          <p className="mission-line">Let&apos;s make Corpus Christi the first pothole-free city in America.</p>
          <div className="landing-actions">
            <button
              className="cta get-started"
              onClick={() => {
                setLeaving(true);
                setTimeout(onStart, 450);
              }}
            >
              Get started <Icon name="arrow" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Address box with live suggestions (Google Places, OpenStreetMap fallback). */
function AddressSearch({
  onPick,
  className,
  button,
  placeholder = "Search an address or street",
  autoFocus,
}: {
  onPick: (p: Place) => void;
  className: string;
  button?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const [msg, setMsg] = useState("");
  const seq = useRef(0);
  const picked = useRef("");

  useEffect(() => {
    const text = q.trim();
    if (text === picked.current) return;
    if (text.length < 3) {
      setItems(null);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      const r = await suggestPlaces(text).catch(() => []);
      if (n !== seq.current) return;
      setBusy(false);
      setItems(r);
      setActive(0);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const choose = async (s?: Suggestion) => {
    if (!s) return;
    setBusy(true);
    setMsg("");
    const place = await s.resolve().catch(() => null);
    setBusy(false);
    if (!place) {
      setMsg("That address is outside Corpus Christi.");
      return;
    }
    seq.current++;
    setItems(null);
    const parts = place.label.split(",").map((x) => x.trim());
    const short = /^\d+[a-z]?$/i.test(parts[0]) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0];
    picked.current = short;
    setQ(short);
    onPick(place);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (items?.length) return choose(items[active]);
    if (q.trim().length < 3) return;
    setBusy(true);
    const r = await suggestPlaces(q.trim()).catch(() => []);
    setBusy(false);
    if (r.length) choose(r[0]);
    else setItems([]);
  };

  return (
    <form className={className} onSubmit={submit} role="search">
      <Icon name="search" size={20} />
      <input
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setMsg("");
        }}
        onKeyDown={(e) => {
          if (!items?.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Escape") setItems(null);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        enterKeyHint="search"
      />
      {busy && <span className="spinner" />}
      {button && (
        <button className="cta" disabled={busy}>
          {button}
        </button>
      )}
      {(items || msg) && (
        <ul className="results">
          {msg && <li className="muted">{msg}</li>}
          {items && items.length === 0 && !msg && (
            <li className="muted">No matches in Corpus Christi. Try the street name and house number.</li>
          )}
          {items?.map((r, i) => (
            <li key={r.label + i}>
              <button
                type="button"
                className={i === active ? "on" : ""}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(r)}
              >
                <Icon name="pin" size={16} />
                <span>
                  <b>{r.label}</b>
                  {r.sub && <small>{r.sub.replace(/, USA$/, "")}</small>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

interface PrizeInfo {
  name: string;
  limit: number;
  left: number;
  open: boolean;
  claimed: boolean;
  /** Only filled in for a player who already won it. */
  code: string;
}

let prizeCache: Promise<PrizeInfo | null> | null = null;
function loadPrize(fresh = false) {
  if (!prizeCache || fresh) prizeCache = api<PrizeInfo>("/api/prize").catch(() => null);
  return prizeCache;
}

/** Live "X of 50 left" line for the intro and mission cards. */
function PrizeLeft({ prefix = "" }: { prefix?: string }) {
  const [info, setInfo] = useState<PrizeInfo | null>(null);
  useEffect(() => {
    loadPrize().then(setInfo);
  }, []);
  if (!info || !info.open || info.left <= 0) return null;
  return (
    <span className="prize-left">
      🎁 {prefix}
      <b>{info.left}</b> of {info.limit} gift codes left
    </span>
  );
}

/** The "Nice work" screen after a player claims. It matches the email they get (lib/prizeEmail.ts). */
function PrizeWon({ info, code, place, name, email }: { info: PrizeInfo; code: string; place?: number; name?: string; email?: string }) {
  return (
    <div className="prize-card won">
      <b className="prize-nice">Nice work{name ? `, ${name}` : ""}!</b>
      <p>
        You finished the starter missions{place ? ` and you're Founding Scout #${place} of ${info.limit}` : ""}. Here's your {info.name}.
      </p>
      <span className="prize-code">{code}</span>
      <p>Show this code at The Exchange to get {PRIZE_TERMS}.</p>
      <small>
        The Exchange
        <br />
        {PRIZE_ADDRESS}
        <br />
        <a href={PRIZE_URL} target="_blank" rel="noreferrer">
          theexchangecc.com
        </a>
      </small>
      {email && <small>We're emailing this to {email} too.</small>}
    </div>
  );
}

/** The prize claim: shown once all starter missions are done. */
function PrizeClaim({ compact = false }: { compact?: boolean }) {
  const [info, setInfo] = useState<PrizeInfo | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [won, setWon] = useState<{ place: number; code: string } | null>(null);
  useEffect(() => {
    loadPrize(true).then(setInfo);
  }, []);
  if (!info || !info.open) return null;
  if (won) return <PrizeWon info={info} code={won.code} place={won.place} name={name.trim()} email={email} />;
  if (info.claimed)
    return compact ? null : info.code ? (
      <PrizeWon info={info} code={info.code} />
    ) : (
      <div className="prize-card won">
        <span className="prize-emoji">🎁</span>
        <b>Prize claimed</b>
        <small>We have your claim and will email you about your prize.</small>
      </div>
    );
  if (info.left <= 0)
    return compact ? null : (
      <div className="prize-card">
        <b>All {info.limit} gift codes are claimed</b>
        <small>Thanks for being one of the first. More prizes are coming.</small>
      </div>
    );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ place: number; left: number; code: string }>("/api/prize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, name }),
      });
      setWon({ place: r.place, code: r.code });
      track("prize_claim");
      buzz([30, 40, 60]);
      prizeCache = null;
    } catch (e2) {
      setErr((e2 as Error).message);
      loadPrize(true).then(setInfo);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="prize-card claim" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
      <span className="prize-emoji">🎁</span>
      <b>You won a {info.name}!</b>
      <small>
        Only <b>{info.left}</b> of {info.limit} left. Tell us where to send it.
      </small>
      <input type="text" placeholder="First name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="given-name" />
      <input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" />
      {err && <small className="prize-err">{err}</small>}
      <button className="cta small" disabled={busy || !email}>
        {busy ? "Claiming..." : "Send my gift code"}
      </button>
    </form>
  );
}

function walkthrough(stats: Stats | null) {
  void stats;
  return [
    {
      kicker: "The mission",
      title: "Make Corpus Christi pothole-free.",
      body: "Our goal: track every pothole and work with private companies and the city to fix them as fast as possible, so Corpus Christi becomes the first pothole-free city in America.",
      icon: "flame",
    },
    {
      kicker: "How you play",
      title: "Report a hole. Get points and prizes.",
      body: "If you report a pothole, you get points and prizes. The first 50 players to finish the starter missions get a $10 Gift Code to The Exchange. The potholes that get voted on the most are the ones that get fixed first.",
      icon: "thumb",
    },
    {
      kicker: "The payoff",
      title: "Follow it until it's fixed.",
      body: "Keep updated on the status of your potholes and let us know when they are fixed for extra bonus points. If it's not getting fixed, make sure to let us know.",
      icon: "check",
    },
  ];
}

function ScanCard({ onScan, onSkip }: { onScan: () => void; onSkip: () => void }) {
  return (
    <div className="explainer-wrap scan-wrap">
      <div className="scan-card glass clip" role="dialog" aria-label="Find the potholes near you">
        <div className="radar" aria-hidden>
          <i className="sweep" />
          <i className="ring r1" />
          <i className="ring r2" />
          <b className="blip b1" />
          <b className="blip b2" />
          <b className="blip b3" />
          <span className="you">📍</span>
        </div>
        <span className="kicker purple">Unlock your area</span>
        <h3 className="display">Find the potholes near you</h3>
        <p>Scan your neighborhood to see the potholes on your streets. We only use your location to move the map. We never save it.</p>
        <button className="cta wide scan-go" onClick={onScan}>
          📍 Scan my area
        </button>
        <button className="text-btn" onClick={onSkip}>
          Not now
        </button>
      </div>
    </div>
  );
}

function Explainer({ stats, onDone }: { stats: Stats | null; onDone: (find: boolean) => void }) {
  const cards = walkthrough(stats);
  const [i, setI] = useState(0);
  const c = cards[i];
  const last = i === cards.length - 1;
  return (
    <div className="explainer-wrap">
      <div className="explainer glass clip" role="dialog" aria-label="How No More Potholes works" key={i}>
        <div className="sheet-head">
          <span className="kicker orange">
            {String(i + 1).padStart(2, "0")} / {c.kicker}
          </span>
          <button className="skip-chip" onClick={() => onDone(false)}>
            Skip intro <Icon name="close" size={14} />
          </button>
        </div>
        <div className="explainer-icon">
          <Icon name={c.icon} size={40} />
        </div>
        <h2 className="display">{c.title}</h2>
        <p>{c.body}</p>
        {i === 1 && <PrizeLeft />}
        <div className="dots">
          {cards.map((_, k) => (
            <i key={k} className={k === i ? "on" : ""} />
          ))}
        </div>
        <button className="cta wide" onClick={() => (last ? onDone(true) : setI(i + 1))}>
          {last ? "Let's play" : "Next"} <Icon name="arrow" />
        </button>
        {i > 0 ? (
          <button className="text-btn" onClick={() => setI(i - 1)}>
            Back
          </button>
        ) : null}
        <p className="safety">Never play while driving. Independent community project; official repair requests go through Corpus Christi 311.</p>
      </div>
    </div>
  );
}

const ORDINAL = ["first", "second", "third"];

function BonusShell({ xp, eyebrow, title, children }: { xp: number; eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <div className="mission-card starter-card quest bonus glass clip">
      <div className="quest-top">
        <span className="kicker orange">★ Bonus mission</span>
        <span className="quest-xp">+{xp} XP</span>
      </div>
      <span className="quest-eyebrow">{eyebrow}</span>
      <h3 className="quest-title display">{title}</h3>
      {children}
    </div>
  );
}

function Steps({ steps }: { steps: React.ReactNode[] }) {
  return (
    <ol className="quest-steps">
      {steps.map((st, j) => (
        <li key={j} style={{ animationDelay: `${0.55 + j * 0.15}s` }}>
          <span className="n">{j + 1}</span>
          <span>{st}</span>
        </li>
      ))}
    </ol>
  );
}

function InstallCard({ onInstall, onSkip }: { onInstall: () => void; onSkip: () => void }) {
  return (
    <BonusShell xp={XP.install} eyebrow="Unlock the app" title="Add Potholes to your home screen">
      <p className="quest-note">It lives next to your other apps, and you can get pinged when your potholes get fixed.</p>
      <div className="row quest-row">
        <button className="cta small quest-go" onClick={onInstall}>
          📲 Add to home screen
        </button>
        <button className="text-btn" onClick={onSkip}>
          Maybe later
        </button>
      </div>
    </BonusShell>
  );
}

function AlertsCard({ onOn, onSkip }: { onOn: () => void; onSkip: () => void }) {
  return (
    <BonusShell xp={XP.alerts} eyebrow="Never miss a fix" title="Get pinged when your pothole gets fixed">
      <p className="quest-note">Turn on alerts and we&apos;ll buzz you when a pothole you follow gets confirmed, scheduled or fixed. Nothing else.</p>
      <div className="row quest-row">
        <button className="cta small quest-go" onClick={onOn}>
          🔔 Turn on alerts
        </button>
        <button className="text-btn" onClick={onSkip}>
          Not now
        </button>
      </div>
    </BonusShell>
  );
}

function StreakWin({ win, onClose }: { win: { days: number; xp: number }; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4200);
    return () => clearTimeout(t);
  }, [onClose]);
  const next = nextStreakGoal(win.days);
  return (
    <div className="streak-win" onClick={onClose} role="status" aria-live="polite">
      <div className="streak-burst">
        <span className="streak-flame">🔥</span>
        <b className="display">{win.days}-day streak!</b>
        <span className="streak-xp display">+{win.xp} XP</span>
        <small>{next ? `Keep it going: ${next.days} days in a row = +${next.xp} XP` : "Legend status. Corpus thanks you."}</small>
      </div>
    </div>
  );
}

function StarterCard({
  player,
  compact,
  onSkip,
  onInstall,
}: {
  player: Player;
  compact: boolean;
  onSkip: (k: StarterKey) => void;
  onInstall: () => void;
}) {
  const cur = nextStarter(player);
  if (!cur) return null;
  const i = STARTER.findIndex((m) => m.key === cur.key);
  const last = i === STARTER.length - 1;
  const install = cur.key === "install";
  return (
    <div key={cur.key} className={`mission-card starter-card quest glass clip ${compact ? "compact" : ""}`}>
      <div className="quest-top">
        <span className="kicker purple">
          Mission {i + 1} of {STARTER.length}
          <span className="quest-pips" aria-hidden>
            {STARTER.map((m, j) => (
              <i key={m.key} className={player.starter.includes(m.key) ? "done" : (player.skipped || []).includes(m.key) ? "skip" : j === i ? "now" : ""} />
            ))}
          </span>
        </span>
        <span className="quest-xp">+{cur.xp} XP</span>
      </div>
      <span className="quest-eyebrow">{last ? "Your final mission" : `Your ${ORDINAL[i]} mission`}</span>
      <h3 className="quest-title display">{cur.title}</h3>
      {install ? (
        <p className="quest-note">It lives next to your other apps, and you can get pinged when your potholes get fixed.</p>
      ) : (
        <Steps steps={cur.steps} />
      )}
      <div className="row quest-row">
        {install ? (
          <button className="cta small quest-go" onClick={onInstall}>
            📲 Add to home screen
          </button>
        ) : last && !(player.skipped || []).length ? (
          <small className="muted">
            Finish it to earn the Founding Scout badge and a $10 Gift Code to The Exchange. <PrizeLeft />
          </small>
        ) : (
          <span />
        )}
        <button className="text-btn skip-mission" onClick={() => onSkip(cur.key)}>
          Skip mission
        </button>
      </div>
    </div>
  );
}

/** Potholes the city took off its list. Only a neighbor can say if they're really fixed. */
function FixMissionCard({ left, total, onGo, onSkip }: { left: number; total: number; onGo: () => void; onSkip: () => void }) {
  const done = total - left;
  return (
    <div className="mission-card quest fix-quest glass clip">
      <div className="quest-top">
        <span className="kicker">New mission</span>
        <span className="quest-xp">+{XP.fixPhoto} XP</span>
      </div>
      <h3 className="quest-title display">Is it fixed?</h3>
      <p className="quest-note">
        {total === 1 ? "1 pothole" : `${total} potholes`} came off the city&apos;s work list. Filled, or still out there?
      </p>
      <Steps steps={["Go to the pothole and park somewhere safe", "Look for the hole", "Snap the fixed spot, or tell us it's still there"]} />
      <div className="segs fix-segs" aria-label={`${done} of ${total} checked`}>
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} className={i < Math.ceil((done / total) * 10) ? "on" : ""} />
        ))}
        <b>
          {done} of {total} checked
        </b>
      </div>
      <div className="row quest-row">
        <button className="cta small quest-go" onClick={onGo}>
          Find the closest <Icon name="arrow" />
        </button>
        <button className="text-btn skip-mission" onClick={onSkip}>
          Skip mission
        </button>
      </div>
    </div>
  );
}

function MissionCard({
  crew,
  hood,
  hoodBlocks,
  fixed,
  onNext,
  onPickHood,
}: {
  crew: Crew | null;
  hood: string | null;
  hoodBlocks: { color: BlockColor }[];
  fixed: number;
  onNext: () => void;
  onPickHood: () => void;
}) {
  const total = hoodBlocks.length;
  const green = Math.round(greenShare(hoodBlocks as Parameters<typeof greenShare>[0]) * total);
  const segs = Math.min(10, Math.max(total, 1));
  const filled = total ? Math.round((green / total) * segs) : 0;
  return (
    <div className="mission-card glass clip">
      <span className="kicker purple">{hood ? "Neighborhood mission" : "The mission"}</span>
      {hood ? (
        <>
          <h2>Turn {hood} green</h2>
          <p>
            {total ? (
              <>
                {green} of {total} block{total === 1 ? "" : "s"} green
                {crew ? <> · {crew.xp.toLocaleString()} crew XP</> : null}
              </>
            ) : (
              <>No reports here yet. Be the first scout.</>
            )}
          </p>
          {total > 0 && (
            <div className="segs green-segs" aria-label={`${Math.round((green / total) * 100)}% green`}>
              {Array.from({ length: segs }, (_, i) => (
                <i key={i} className={i < filled ? "on" : ""} />
              ))}
              <b>{Math.round((green / total) * 100)}%</b>
            </div>
          )}
        </>
      ) : (
        <>
          <h2>Turn your street green</h2>
          <p>
            <b className="green">{fixed}</b> pothole{fixed === 1 ? "" : "s"} confirmed fixed since launch. Help make
            Corpus the first pothole-free city in America.
          </p>
        </>
      )}
      <div className="row">
        <button className="cta small" onClick={onNext}>
          Next check <Icon name="arrow" />
        </button>
        {!hood && (
          <button className="text-btn" onClick={onPickHood}>
            Pick your crew
          </button>
        )}
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="legend glass">
      {(Object.keys(BEACON) as BeaconKind[]).map((k) => (
        <span key={k} style={{ color: BEACON[k].hex }}>
          <Icon name={BEACON_GLYPH[k]} size={14} />
          <em>{BEACON[k].label}</em>
        </span>
      ))}
      <span className="legend-sep" />
      {(["check", "open", "green"] as BlockColor[]).map((k) => (
        <span key={`b-${k}`} style={{ color: BLOCK_META[k].hex }}>
          <i className="hex-swatch" style={{ background: BLOCK_META[k].hex }} />
          <em>{k === "green" ? "Green block" : k === "open" ? "Open block" : "Unchecked block"}</em>
        </span>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- */

function Drawer({
  tab,
  onTab,
  say,
  onClose,
  potholes,
  stats,
  crews,
  hood,
  player,
  spot,
  updates,
  following,
  isFollowing,
  onFollow,
  voted,
  onVote,
  onSeen,
  onReport,
  onFind,
  onFeedback,
  onOpen,
  onJoin,
}: {
  spot: Spot | null;
  updates: FollowUpdate[];
  following: number;
  isFollowing: (id: number) => boolean;
  onFollow: (p: PotholeSummary) => void;
  voted: (id: number) => boolean;
  onVote: (p: PotholeSummary) => void;
  onSeen: () => void;
  onReport: () => void;
  onFind: () => void;
  onFeedback: () => void;
  tab: Tab;
  onTab: (t: Tab) => void;
  say: (msg: string) => void;
  onClose: () => void;
  potholes: PotholeSummary[];
  stats: Stats | null;
  crews: Crew[];
  hood: string | null;
  player: Player;
  onOpen: (p: PotholeSummary) => void;
  onJoin: (name: string) => void;
}) {
  const titles: Record<Tab, string> = {
    map: "",
    missions: "Missions",
    leaders: "Pothole Warriors",
    crews: "Street Wars",
    impact: "Impact",
    mine: "My Corpus",
    near: "Your street",
  };
  return (
    <aside className="drawer glass clip">
      <div className="sheet-head">
        <h2>{titles[tab]}</h2>
        <button className="icon-btn plain" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>
      {tab === "missions" && <MissionsList potholes={potholes} hood={hood} spot={spot} onOpen={onOpen} />}
      {(tab === "leaders" || tab === "crews") && (
        <div className="seg-toggle board-switch">
          <button className={tab === "leaders" ? "on" : ""} onClick={() => onTab("leaders")}>
            🕹️ Top 10
          </button>
          <button className={tab === "crews" ? "on" : ""} onClick={() => onTab("crews")}>
            🚩 Crews
          </button>
        </div>
      )}
      {tab === "leaders" && <Leaderboard onPlay={onReport} say={say} />}
      {tab === "crews" && <CrewsBoard crews={crews} hood={hood} onJoin={onJoin} />}
      {tab === "impact" && stats && <Impact stats={stats} player={player} potholes={potholes} onOpen={onOpen} />}
      {tab === "near" && spot && (
        <Near
          spot={spot}
          potholes={potholes}
          isFollowing={isFollowing}
          onFollow={onFollow}
          onOpen={onOpen}
          onReport={onReport}
          voted={voted}
          onVote={onVote}
        />
      )}
      {tab === "mine" && (
        <Mine
          player={player}
          potholes={potholes}
          updates={updates}
          following={following}
          onSeen={onSeen}
          onOpen={onOpen}
          onFind={onFind}
          onFeedback={onFeedback}
          onLeaders={() => onTab("leaders")}
        />
      )}
    </aside>
  );
}

/** "1,050 ft northwest" / "0.4 mi east": what a local would say, measured from their search. */
function awayFrom(from: { lat: number; lng: number }, p: { lat: number; lng: number }, meters: number) {
  const ft = meters * 3.28084;
  const dist = ft < 30 ? "right here" : ft < 1000 ? `${Math.round(ft / 50) * 50} ft` : `${(ft / 5280).toFixed(1)} mi`;
  if (ft < 30) return dist;
  const y = p.lat - from.lat;
  const x = (p.lng - from.lng) * Math.cos((from.lat * Math.PI) / 180);
  const dirs = ["east", "northeast", "north", "northwest", "west", "southwest", "south", "southeast"];
  const i = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) / 45) % 8;
  return `${dist} ${dirs[i]}`;
}

function Near({
  spot,
  potholes,
  isFollowing,
  onFollow,
  onOpen,
  onReport,
  voted,
  onVote,
}: {
  spot: Spot;
  potholes: PotholeSummary[];
  isFollowing: (id: number) => boolean;
  onFollow: (p: PotholeSummary) => void;
  voted: (id: number) => boolean;
  onVote: (p: PotholeSummary) => void;
  onOpen: (p: PotholeSummary) => void;
  onReport: () => void;
}) {
  const list = nearby(potholes, spot.lat, spot.lng);
  const open = list.filter((x) => x.p.status !== "repaired").length;
  const block = useMemo(() => buildBlocks(potholes).get(blockId(spot.lat, spot.lng)) ?? null, [potholes, spot]);
  const bm = block ? BLOCK_META[block.color] : null;
  return (
    <>
      <p className="sub">{spot.label}</p>
      <div className="your-block" style={{ borderColor: bm?.hex ?? "var(--line)" }}>
        <span className="kicker" style={{ color: bm?.hex ?? "var(--muted)" }}>
          Your block · {block ? (block.color === "green" || block.color === "gold" ? "Green" : bm!.label) : "No reports yet"}
        </span>
        {block ? (
          <p>
            <b>{block.open}</b> open · <b>{block.needsCheck}</b> waiting for a check · <b className="green">{block.fixed}</b> fixed.{" "}
            {block.color === "green" || block.color === "gold" ? "Keep it green." : "Help finish your block."}
          </p>
        ) : (
          <p>Nothing reported on this block. If you know a pothole here, put it on the map.</p>
        )}
      </div>
      <p className="near-sum">
        {list.length === 0 ? (
          <>No potholes reported within about a third of a mile yet. Know one? Put it on the map and follow it until it&apos;s fixed.</>
        ) : (
          <>
            <b>{open}</b> open pothole{open === 1 ? "" : "s"} near here
            {list.length - open > 0 ? (
              <>
                , <b className="green">{list.length - open}</b> fixed
              </>
            ) : null}
            . Vote for the one you hate most. You&apos;ll follow it and see every update.
          </>
        )}
      </p>
      <ol className="mission-list">
        {list.slice(0, 40).map(({ p, d }) => {
          const k = beaconOf(p);
          return (
            <li key={p.id} className="near-row">
              <button onClick={() => onOpen(p)}>
                <span className="beacon-dot" style={{ color: BEACON[k].hex }}>
                  <Icon name={BEACON_GLYPH[k]} size={15} />
                </span>
                <span className="grow">
                  <strong>{p.street || potholeName(p)}</strong>
                  <em className="aka">{nickname(p)}</em>
                  <small>
                    {BEACON[k].label} · {awayFrom(spot, p, d)}
                  </small>
                </span>
              </button>
              {p.status === "repaired" ? (
                <button className={`follow-btn ${isFollowing(p.id) ? "on" : ""}`} onClick={() => onFollow(p)}>
                  {isFollowing(p.id) ? "Following" : "Follow"}
                </button>
              ) : isFixCheck(p) ? (
                <button className="follow-btn fix-btn" onClick={() => onOpen(p)}>
                  Fixed?
                </button>
              ) : (
                <button
                  className={`follow-btn vote ${voted(p.id) ? "on" : ""}`}
                  disabled={voted(p.id)}
                  onClick={() => onVote(p)}
                  aria-label={`Vote to fix ${p.street || "this pothole"} first`}
                >
                  <Icon name="thumb" size={14} /> {voted(p.id) ? "Voted" : "Vote"}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <button className="cta wide" onClick={onReport}>
        <Icon name="plus" /> Report a pothole here
      </button>
    </>
  );
}

function Mine({
  player,
  potholes,
  updates,
  following,
  onSeen,
  onOpen,
  onFind,
  onFeedback,
  onLeaders,
}: {
  onFeedback: () => void;
  onLeaders: () => void;
  player: Player;
  potholes: PotholeSummary[];
  updates: FollowUpdate[];
  following: number;
  onSeen: () => void;
  onOpen: (p: PotholeSummary) => void;
  onFind: () => void;
}) {
  const rank = rankOf(player.xp);
  const followed = potholes.filter((p) => player.follows[p.id]);
  const fixed = followed.filter((p) => p.status === "repaired").length;
  return (
    <>
      <div className="mine-rank">
        <span className="lvl big">{rank.level}</span>
        <span>
          <strong>{rank.name}</strong>
          <small>
            {player.xp} XP{rank.next ? ` · ${rank.toNext} to ${rank.next}` : ""}
            {player.neighborhood ? ` · ${player.neighborhood} crew` : ""}
          </small>
        </span>
      </div>
      <button className="chip-btn see-leaders" onClick={onLeaders}>
        🕹️ Pothole Warriors top 10
      </button>
      {player.badges.includes(FOUNDING_SCOUT) && (
        <div className="scout-badge">
          <Icon name="shield" size={30} />
          <span>
            <b>Founding Scout</b>
            <small>Finished the starter missions.</small>
          </span>
        </div>
      )}
      {player.badges.includes(FOUNDING_SCOUT) && <PrizeClaim />}
      {player.badges.includes(BUG_HUNTER) && <BugBadge />}
      {player.badges.includes(GAME_CHANGER) && <IdeaBadge />}
      <div className="tiles">
        <Tile label="Following" value={following} />
        <Tile label="Your checks" value={player.checked.length} accent="#CE8AFF" />
        <Tile label="Fixed, that you followed" value={fixed} accent="#76F2B2" />
      </div>
      {updates.length > 0 && (
        <div className="updates">
          <div className="row between">
            <h3>New since your last visit</h3>
            <button className="text-btn" onClick={onSeen}>
              Mark seen
            </button>
          </div>
          {updates.map((u) => (
            <button key={u.pothole.id} className="update" onClick={() => onOpen(u.pothole)}>
              <strong>{u.pothole.street || potholeName(u.pothole)}</strong>
              {u.lines.map((l) => (
                <span key={l}>{l}</span>
              ))}
            </button>
          ))}
        </div>
      )}
      <h3 className="strip-title">Potholes you follow</h3>
      {followed.length > 0 && <p className="muted small">Your reports are here too. Open one to add more photos.</p>}
      {followed.length === 0 ? (
        <div className="empty">
          <p>
            Follow the potholes you hit every day. You&apos;ll see here when neighbors confirm them, when the city opens or
            closes a work order, and when they&apos;re fixed.
          </p>
          <button className="cta small" onClick={onFind}>
            Find my street
          </button>
        </div>
      ) : (
        <ol className="mission-list">
          {followed.map((p) => {
            const k = beaconOf(p);
            return (
              <li key={p.id}>
                <button onClick={() => onOpen(p)}>
                  <span className="beacon-dot" style={{ color: BEACON[k].hex }}>
                    <Icon name={BEACON_GLYPH[k]} size={15} />
                  </span>
                  <span className="grow">
                    <strong>{p.street || potholeName(p)}</strong>
                    <small>
                      {BEACON[k].label} · {TICKET_LABEL[p.ticketStatus]}
                    </small>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <button className="chip-btn see-leaders" onClick={onFeedback}>
        💬 Tell us how to make the game better
      </button>
      <p className="muted small">Saved on this device. No account needed.</p>
    </>
  );
}

function MissionsList({
  potholes,
  hood,
  spot,
  onOpen,
}: {
  potholes: PotholeSummary[];
  hood: string | null;
  spot: Spot | null;
  onOpen: (p: PotholeSummary) => void;
}) {
  const [all, setAll] = useState(!hood);
  const fixes = potholes.filter(isFixCheck);
  const checks = potholes.filter((p) => needsVerification(p) && !isFixCheck(p));
  const [kind, setKind] = useState<"fix" | "check" | null>(null);
  const fix = kind ? kind === "fix" : fixes.length > 0;
  const list = (fix ? fixes : checks).filter((p) => all || !hood || p.neighborhood === hood);
  const away = (p: PotholeSummary) => (spot ? distanceMeters(spot.lat, spot.lng, p.lat, p.lng) : 0);
  const sorted = fix && spot ? [...list].sort((a, b) => away(a) - away(b)) : byPriority(list);
  const look = BEACON[fix ? "fixcheck" : "check"];
  return (
    <>
      {(fixes.length > 0 || fix) && (
        <div className="seg-toggle mission-kinds">
          <button className={fix ? "on fix" : ""} onClick={() => setKind("fix")}>
            Is it fixed? ({fixes.length})
          </button>
          <button className={!fix ? "on" : ""} onClick={() => setKind("check")}>
            Still there? ({checks.length})
          </button>
        </div>
      )}
      {fix ? (
        <p className="muted small">
          These came off the city&apos;s work list. That can mean a crew filled them, but the city doesn&apos;t say. Go
          look and tell everyone. Snap the fixed spot for <b className="gold">+{XP.fixPhoto} XP</b>, or tell us it&apos;s
          still there for <b className="gold">+{XP.verify} XP</b>.
        </p>
      ) : (
        <p className="muted small">
          Each one is a city work order or neighbor report nobody has confirmed lately. Pass by safely, then answer one
          question: is it still there? <b className="purple">+{XP.verify} XP</b> each.
        </p>
      )}
      {hood && (
        <div className="seg-toggle">
          <button className={!all ? "on" : ""} onClick={() => setAll(false)}>
            {hood}
          </button>
          <button className={all ? "on" : ""} onClick={() => setAll(true)}>
            All of Corpus
          </button>
        </div>
      )}
      <ol className="mission-list">
        {sorted.slice(0, 80).map((p) => (
          <li key={p.id}>
            <button onClick={() => onOpen(p)}>
              <span className="beacon-dot" style={{ color: look.hex }}>
                <Icon name={BEACON_GLYPH[fix ? "fixcheck" : "check"]} size={15} />
              </span>
              <span className="grow">
                <strong>{p.street || potholeName(p)}</strong>
                <small>
                  {p.neighborhood} · {fix ? (spot ? awayFrom(spot, p, away(p)) : "Off the city's list") : p.source === "city" ? "City work order" : `Reported ${daysSince(p.createdAt)}d ago`}
                </small>
              </span>
              <span className="xp" style={fix ? { color: look.hex } : undefined}>+{fix ? XP.fixPhoto : XP.verify}</span>
            </button>
          </li>
        ))}
        {!list.length && <li className="muted small">Nothing to check here. Try All of Corpus.</li>}
      </ol>
    </>
  );
}

function CrewsBoard({ crews, hood, onJoin }: { crews: Crew[]; hood: string | null; onJoin: (n: string) => void }) {
  return (
    <>
      <p className="muted small">
        Every neighborhood is a crew. Crews earn XP for what neighbors control: checks, new finds, photos and votes.
        Repairs are up to the city, so they count toward the citywide goal, not the race.
      </p>
      <ol className="crew-list">
        {crews.map((c, i) => (
          <li key={c.name} className={c.name === hood ? "mine" : ""}>
            <span className="pos">{i + 1}</span>
            <span className="grow">
              <strong>{c.name}</strong>
              <span className="bar">
                <i style={{ width: `${crews[0]?.xp ? Math.round((c.xp / crews[0].xp) * 100) : 0}%` }} />
              </span>
              <small>
                {c.xp ? `${c.xp.toLocaleString()} crew XP · ${c.checks} checks · ${c.finds} finds · ${c.photos} photos` : "No activity yet"}
              </small>
            </span>
            {c.name === hood ? (
              <span className="tag">Your crew</span>
            ) : (
              <button className="text-btn" onClick={() => onJoin(c.name)}>
                Join
              </button>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

function Impact({
  stats,
  player,
  potholes,
  onOpen,
}: {
  stats: Stats;
  player: Player;
  potholes: PotholeSummary[];
  onOpen: (p: PotholeSummary) => void;
}) {
  const fixFirst = useMemo(() => byPriority(potholes.filter((p) => inLine(p) && p.votes > 0)).slice(0, 10), [potholes]);
  const pct = stats.discovered ? (stats.repaired / stats.discovered) * 100 : 0;
  const cityAwaiting = stats.needsVerification;
  return (
    <>
      <div className="big-stat">
        <strong>{stats.repaired}</strong>
        <span>potholes confirmed fixed since launch · {pct.toFixed(0)}% of all reported</span>
      </div>
      <div className="tiles">
        <Tile label="Awaiting verification" value={cityAwaiting} accent="#CE8AFF" />
        <Tile label="Confirmed hazards" value={stats.byStatus.verified} accent="#FF4D4D" />
        <Tile label="Fixed" value={stats.repaired} accent="#76F2B2" />
        <Tile label="On the city's list" value={stats.filed} />
        <Tile label="Neighbors helping" value={stats.contributors} />
        <Tile label="Median days to fix" value={stats.medianDaysToRepair ?? "–"} />
      </div>
      <p className="muted small">
        Your progress: <b>{player.xp} XP</b> from {player.actions} contribution{player.actions === 1 ? "" : "s"}.
      </p>
      {fixFirst.length > 0 && (
        <BoardList
          title="Fix-first list"
          items={fixFirst}
          onPick={onOpen}
          right={(p) => `${p.votes} vote${p.votes === 1 ? "" : "s"}`}
        />
      )}
      <p className="muted small">
        {fixFirst.length ? "" : "No votes yet. Open any pothole and vote to put it on the list. "}The more neighbors vote for a
        pothole, the higher it climbs. Severity, photos and how long it has waited break ties.
      </p>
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
      <p className="muted small">
        Potholes from the City of Corpus Christi&apos;s public work orders sync automatically. One that leaves the city&apos;s list
        isn&apos;t counted as fixed until a photo proves it or {REPAIR_THRESHOLD} neighbors confirm it.
      </p>
    </>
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
  return (
    <div className="board-list">
      <h3>{title}</h3>
      <ol>
        {items.map((p) => (
          <li key={p.id}>
            <button onClick={() => onPick(p)}>
              <i style={{ background: BEACON[beaconOf(p)].hex }} />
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

const ROAD_OWNER: Record<Exclude<RoadOwner, "">, { label: string; who: string; color: string }> = {
  city: { label: "City street", who: "The City of Corpus Christi fixes this road.", color: "#76F2B2" },
  txdot: { label: "State highway", who: "TxDOT (the state) fixes this road, not the city.", color: "#FFC940" },
  county: { label: "County road", who: "Nueces County fixes this road.", color: "#CE8AFF" },
  private: { label: "Private property", who: "A private lot or road: the owner fixes it, and a private contractor can do the work.", color: "#FF7800" },
  unknown: { label: "Owner not sure yet", who: "We couldn't tell who maintains this spot from the road maps.", color: "rgba(255,245,223,.6)" },
};

function RoadOwnerTag({ owner, name }: { owner: RoadOwner; name: string }) {
  if (!owner) return null;
  const m = ROAD_OWNER[owner];
  return (
    <p className="road-owner" style={{ ["--c" as string]: m.color }}>
      <b>
        {m.label}
        {name && owner === "txdot" ? ` · ${name}` : ""}
      </b>
      <span>{m.who}</span>
    </p>
  );
}

function ReportForm({
  draft,
  initialFiles,
  hidden,
  onNudge,
  onWrongStreet,
  onCancel,
  onDone,
  onOpenExisting,
}: {
  draft: Draft;
  initialFiles: File[] | null;
  hidden: boolean;
  onNudge: () => void;
  onWrongStreet: () => void;
  onCancel: () => void;
  onDone: (id: number, withPhoto: boolean) => void;
  onOpenExisting: (p: PotholeSummary) => void;
}) {
  const [nickname, setNickname] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState(5);
  const [street, setStreet] = useState(draft.street);
  const [ticketNumber, setTicketNumber] = useState("");
  const [files, setFiles] = useState<File[]>(initialFiles ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<PotholeSummary | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => setStreet(draft.street), [draft.street]);
  useEffect(() => setDuplicate(null), [draft.lat, draft.lng]);

  const addFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files || [])];
    e.target.value = ""; // so the same photo can be picked again after removing it
    setFiles((old) => [...old, ...picked].slice(0, 4));
  };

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
      onDone(id, files.length > 0);
    } catch (e) {
      const err = e as Error & { status?: number; body?: { duplicateOf?: PotholeSummary } };
      if (err.status === 409 && err.body?.duplicateOf) setDuplicate(err.body.duplicateOf);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="sheet glass clip" hidden={hidden}>
      <div className="sheet-head">
        <div>
          <span className="kicker orange">
            New report · +{files.length ? XP.report : XP.quick} XP{files.length ? "" : ` (+${XP.report} with a photo)`}
          </span>
          <h2 className="display">{street || "Report a pothole"}</h2>
        </div>
        <button className="icon-btn plain" onClick={onCancel} aria-label="Cancel">
          <Icon name="close" />
        </button>
      </div>
      <p className="muted small pin-line">
        {draft.here ? "Pinned where you're standing." : "Pin dropped. Tap the map again to move it."}{" "}
        <button className="text-btn" onClick={onWrongStreet}>
          Wrong street?
        </button>{" "}
        <button className="text-btn" onClick={onNudge}>
          Nudge the pin
        </button>
      </p>

      <div className="photo-pick">
        <label className="photo-drop from-camera">
          <Icon name="camera" size={22} />
          <span>Take a photo</span>
          <input type="file" accept="image/*" capture="environment" onChange={addFiles} />
        </label>
        <label className="photo-drop">
          <Icon name="plus" size={22} />
          <span>Choose photos</span>
          <input type="file" accept="image/*" multiple onChange={addFiles} />
        </label>
      </div>
      {!files.length && <p className="muted small">No photo yet. You can also add one later.</p>}
      {files.length > 0 && (
        <div className="thumbs">
          {files.map((f, i) => (
            <button key={i} aria-label={`Remove photo ${i + 1}`} onClick={() => setFiles(files.filter((x) => x !== f))}>
              <img src={URL.createObjectURL(f)} alt="" />
              <span aria-hidden>✕</span>
            </button>
          ))}
        </div>
      )}
      {draft.looked && !draft.street && (
        <label>
          <span className="field">We couldn&apos;t look up this street. What is it?</span>
          <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Street name" maxLength={120} />
        </label>
      )}
      <label>
        <span className="field">
          How bad is it? <strong>{severity}/10</strong>
        </span>
        <input type="range" min={1} max={10} value={severity} onChange={(e) => setSeverity(+e.target.value)} />
        <span className="scale muted small">
          <span>Annoying</span>
          <span>Tire-eater</span>
        </span>
      </label>
      <button className="text-btn left" onClick={() => setMore(!more)}>
        {more ? "Fewer details" : "Add nickname, details or a 311 ticket"}
      </button>
      {more && (
        <>
          <label>
            <span className="field">Nickname</span>
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="e.g. The Monster on Horne Road" maxLength={60} />
          </label>
          <label>
            <span className="field">Details</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Which lane, how deep, nearest cross street"
              rows={3}
              maxLength={1000}
            />
          </label>
          <label>
            <span className="field">311 ticket #, if you filed one</span>
            <input value={ticketNumber} onChange={(e) => setTicketNumber(e.target.value)} maxLength={40} />
          </label>
        </>
      )}

      {duplicate && (
        <div className="notice">
          <strong>Someone already reported a pothole right here.</strong>
          <p>Confirm that one instead and earn the check.</p>
          <div className="row">
            <button className="cta small" onClick={() => onOpenExisting(duplicate)}>
              Open it
            </button>
            <button className="text-btn" disabled={busy} onClick={() => submit(true)}>
              It&apos;s a different one
            </button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {!duplicate && (
        <button className="cta wide" disabled={busy} onClick={() => submit()}>
          {busy ? "Sending…" : "Put it on the map"}
        </button>
      )}
      <p className="safety">
        <Icon name="shield" size={15} /> Report from a safe spot, never while driving.
      </p>
    </aside>
  );
}

/* ---------------------------------------------------------------- */

type SheetAction = "verify" | "fixed" | "fixed_nophoto" | "photo" | "repaired" | "vote" | "other";

function EmailMe({ mail }: { mail: { on: boolean; saved: string; send: (email: string) => Promise<boolean> } }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(mail.saved);
  const [busy, setBusy] = useState(false);
  if (mail.on)
    return (
      <p className="mail-on">
        <Icon name="check" size={15} /> Emailing you when this changes
      </p>
    );
  const go = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim()) return setOpen(true);
    setBusy(true);
    const ok = await mail.send(email.trim());
    setBusy(false);
    if (ok) setOpen(false);
  };
  if (!open)
    return (
      <button className="mail-btn" disabled={busy} onClick={() => (mail.saved ? go() : setOpen(true))}>
        <Icon name="alert" size={15} /> {busy ? "Signing you up…" : "Also email me when it changes"}
      </button>
    );
  return (
    <form className="mail-form" onSubmit={go}>
      <input type="email" required autoFocus placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Your email" />
      <button className="cta small" disabled={busy}>
        {busy ? "…" : "Send me updates"}
      </button>
      <small>Only updates on this pothole. One tap to stop. No account.</small>
    </form>
  );
}

function MissionSheet({
  detail,
  hood,
  rank,
  inLineCount,
  following,
  onFollow,
  mail,
  onClose,
  onNext,
  onChanged,
  say,
}: {
  detail: PotholeDetail | null;
  hood: string | null;
  rank: number | null;
  inLineCount: number;
  following: boolean;
  onFollow: () => void;
  mail: { on: boolean; saved: string; send: (email: string) => Promise<boolean> } | null;
  onClose: () => void;
  onNext: () => void;
  onChanged: (d: PotholeDetail, action: SheetAction) => void;
  say: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [uploadKind, setUploadKind] = useState<PhotoKind>("before");
  const [fixAsk, setFixAsk] = useState(false);
  const fixingRef = useRef(false);
  const [more, setMore] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  if (!detail) {
    return (
      <aside className="sheet glass clip">
        <div className="sheet-head">
          <span className="kicker purple">Loading mission…</span>
          <button className="icon-btn plain" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
      </aside>
    );
  }
  const d = detail;
  const reload = async () => api<PotholeDetail>(`/api/potholes/${d.id}`);
  const act = async (fn: () => Promise<PotholeDetail>, action: SheetAction) => {
    setBusy(true);
    try {
      const next = await fn();
      const became = d.status !== "repaired" && next.status === "repaired";
      onChanged(next, became && action !== "fixed_nophoto" ? "repaired" : action);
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
    }, d.mine.voted ? "other" : "vote");
  const report = (kind: "still_there" | "fixed" | "damage") =>
    act(
      () =>
        api<PotholeDetail>(`/api/potholes/${d.id}/reports`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind }),
        }),
      kind === "still_there" ? "verify" : kind === "fixed" ? "fixed" : "other",
    );
  /** "It's fixed" without a photo: allowed when you're standing near it, but earns no points. */
  const fixedHere = () => {
    setFixAsk(false);
    if (!navigator.geolocation) return say("Your phone can't share its location, so snap a photo instead.");
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        act(
          () =>
            api<PotholeDetail>(`/api/potholes/${d.id}/reports`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ kind: "fixed", lat: pos.coords.latitude, lng: pos.coords.longitude }),
            }),
          "fixed_nophoto",
        ),
      () => {
        setBusy(false);
        say("We need your location to mark it fixed without a photo.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
  };
  const snapFix = () => {
    setFixAsk(false);
    fixingRef.current = true;
    pickPhoto("after");
  };
  const pickPhoto = (kind: PhotoKind, gallery = false) => {
    if (kind !== "after") fixingRef.current = false;
    setUploadKind(kind);
    (gallery ? galleryRef : fileRef).current?.click();
  };
  const upload = (files: File[]) =>
    act(async () => {
      let sent = 0;
      try {
        for (const file of files.slice(0, 4)) {
          const fd = new FormData();
          fd.set("photo", await shrinkPhoto(file));
          fd.set("kind", uploadKind);
          await api(`/api/potholes/${d.id}/photos`, { method: "POST", body: fd });
          sent++;
        }
      } catch (e) {
        // Keep the ones that made it, and say so.
        if (!sent) throw e;
        say(`${sent} of ${Math.min(files.length, 4)} photos made it. Try the rest again.`);
      }
      if (fixingRef.current && uploadKind === "after" && !d.mine.fixed) {
        fixingRef.current = false;
        return api<PotholeDetail>(`/api/potholes/${d.id}/reports`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "fixed" }),
        });
      }
      return reload();
    }, fixingRef.current && uploadKind === "after" && !d.mine.fixed ? "fixed" : "photo");
  const share = async () => {
    const url = `${window.location.origin}/?p=${d.id}`;
    const text =
      d.status === "repaired"
        ? `Remember that pothole on ${d.street || "this street"}? It's fixed! Neighbors documented it and confirmed the repair. Let's find the next one.`
        : `Corpus Christi, who else has hit this pothole on ${d.street || "this street"}? If you've seen it, confirm it here so it gets fixed. You can check your own street too.`;
    track("share");
    if (navigator.share) await navigator.share({ title: "No More Potholes", text, url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(`${text} ${url}`);
      say("Link copied");
    }
  };

  const kind = beaconOf(d);
  const repaired = d.status === "repaired";
  const stale = needsVerification(d);
  const fix = isFixCheck(d);
  const city = d.source === "city";
  const before = d.photos.filter((p) => p.kind === "before");
  const after = d.photos.filter((p) => p.kind === "after");
  const answered = d.mine.stillThere && !fix && (!stale || recentlyChecked(d));
  const neverChecked = d.stillThereCount === 0;
  const unrated = city && d.proSeverity === null;
  const kicker = repaired ? "Fixed" : fix ? BEACON.fixcheck.label : stale ? "Field check" : BEACON[kind].label;

  const priorityBar = !repaired && (
    <div className="priority-bar">
      <div className="priority-rank">
        <span className="kicker">Fix-first list</span>
        <b className="display">{rank ? `#${rank}` : d.status === "scheduled" ? "Scheduled" : "Unranked"}</b>
        {rank ? (
          <span className="muted small">of {inLineCount} with votes</span>
        ) : d.status !== "scheduled" ? (
          <span className="muted small">needs a first vote</span>
        ) : null}
      </div>
      <div className="priority-votes">
        {d.votes ? (
          <span>
            <b>{d.votes}</b> neighbor{d.votes === 1 ? "" : "s"} want{d.votes === 1 ? "s" : ""} it fixed
          </span>
        ) : (
          <span>No votes yet. Be the first; it puts this pothole on the list.</span>
        )}
        <button className={`vote-btn ${d.mine.voted ? "on" : ""}`} disabled={busy} onClick={vote}>
          <Icon name="thumb" size={16} /> {d.mine.voted ? "You voted" : "Vote to fix first"}
        </button>
      </div>
    </div>
  );

  return (
    <aside className="sheet mission-sheet glass clip">
      <div className="sheet-head">
        <span className={`kicker ${fix ? "gold" : "purple"}`}>
          {d.neighborhood} / {kicker}
        </span>
        <span className="row tight">
          {!repaired && stale && <span className={`xp-badge ${fix ? "gold" : ""}`}>+{fix ? XP.fixPhoto : XP.verify} XP</span>}
          <button className="icon-btn plain" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </span>
      </div>
      <h2 className="display">{d.street || `Pothole #${d.id}`}</h2>
      <p className="persona">
        aka <b>{nickname(d)}</b>. <i>{oneLiner(d)}</i>
      </p>
      <RoadOwnerTag owner={d.roadOwner} name={d.roadName} />
      <div className="row">
        <button className={`follow-btn big ${following ? "on" : ""}`} onClick={onFollow}>
          {following ? <Icon name="check" size={16} /> : <Icon name="plus" size={16} />}
          {following ? "Following" : "Follow this pothole"}
        </button>
        <button className="chip-btn" onClick={share}>
          <Icon name="share" size={15} /> Share
        </button>
      </div>
      {mail && !repaired && following && <EmailMe key={d.id} mail={mail} />}
      <p className="sub">
        {fix
          ? `Off the city's work list since ${new Date(d.ticketClosedAt!).toLocaleDateString("en-US", { month: "short", day: "numeric" })}${d.ticketNumber ? ` · Work order ${d.ticketNumber}` : ""}`
          : city
          ? `City work order${d.ticketNumber ? ` ${d.ticketNumber}` : ""} · ${neverChecked ? "awaiting first verification" : `${d.stillThereCount} neighbor check${d.stillThereCount === 1 ? "" : "s"}`}`
          : `Reported ${daysSince(d.createdAt) === 0 ? "today" : `${daysSince(d.createdAt)} days ago`} · ${TICKET_LABEL[d.ticketStatus]}`}
      </p>

      {!fix && priorityBar}

      {before.length > 0 && <PhotoStrip title={after.length ? "Before" : undefined} photos={before} onOpen={setLightbox} label="Original report" />}
      {!repaired && !fix && (
        <div className="add-photos">
          <p>
            {before.length ? "Got another angle, or has it grown?" : `${city ? "The city's record has no photo." : "No photo yet."} Be the first to add one.`}{" "}
            <b>+{XP.photo} XP</b>
          </p>
          <div className="photo-pick">
            <button className="photo-drop from-camera" disabled={busy} onClick={() => pickPhoto("before")}>
              <Icon name="camera" size={20} /> Take a photo
            </button>
            <button className="photo-drop" disabled={busy} onClick={() => pickPhoto("before", true)}>
              <Icon name="plus" size={20} /> {busy ? "One moment…" : "Choose photos"}
            </button>
          </div>
        </div>
      )}
      {after.length > 0 && <PhotoStrip title="After" photos={after} onOpen={setLightbox} />}

      {repaired ? (
        <div className="done-banner">
          <Icon name="check" size={22} /> Neighbors confirmed this one is fixed.
        </div>
      ) : (
        <>
          <h3 className="question">{answered || (fix && d.mine.fixed) ? "Thanks for checking" : fix ? "Is it fixed?" : "Is it still there?"}</h3>
          {fix && !d.mine.fixed && (
            <p className="fix-why">The city took this one off its list but doesn&apos;t say why. You&apos;re the proof.</p>
          )}
          <div className={`answer-row ${fix ? "fix-first" : ""}`}>
            <button className="answer still" disabled={busy || answered} onClick={() => report("still_there")}>
              <Icon name="alert" size={22} /> {answered ? "Confirmed" : "Still there"}
            </button>
            <button className="answer fixed" disabled={busy || d.mine.fixed} onClick={() => setFixAsk(!fixAsk)}>
              <Icon name="check" size={22} /> {d.mine.fixed ? `Fixed ${d.fixedCount}/${REPAIR_THRESHOLD}` : fix ? "It's fixed" : "Looks fixed"}
            </button>
          </div>
          {fixAsk && !d.mine.fixed && (
            <div className="fix-ask">
              <button className="cta small" disabled={busy} onClick={snapFix}>
                <Icon name="camera" size={16} /> Snap the fixed spot <b>+{XP.fixPhoto} XP</b>
              </button>
              <button className="text-btn" disabled={busy} onClick={fixedHere}>
                Can&apos;t get a photo? I&apos;m right here (+{XP.fixQuick} XP)
              </button>
            </div>
          )}
          {answered || (fix && d.mine.fixed) ? (
            <button className="cta wide" onClick={onNext}>
              Next mission <Icon name="arrow" />
            </button>
          ) : (
            <div className="row center small-links">
              <button className="text-btn" onClick={onNext}>
                Can&apos;t tell
              </button>
              <span>·</span>
              <button className="text-btn" onClick={onNext}>
                Skip to next
              </button>
            </div>
          )}
          <p className="safety">
            <Icon name="shield" size={15} /> Check from a safe spot, away from traffic.
          </p>
          {fix && priorityBar}
        </>
      )}

      <button className="text-btn left more-toggle" onClick={() => setMore(!more)}>
        {more ? "Hide details" : "Details and damage reports"}
      </button>
      {more && (
        <>
          <dl className="facts">
            <div>
              <dt>Location</dt>
              <dd>{d.street || `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`}</dd>
            </div>
            <div>
              <dt>Severity</dt>
              <dd>
                {unrated ? "Unrated" : `${d.severity}/10`}
                {d.proSeverity !== null && <span className="muted small"> · city {d.proSeverity}/10</span>}
              </dd>
            </div>
            <div>
              <dt>Neighbors confirming</dt>
              <dd>{neverChecked ? "Awaiting first check" : `${d.stillThereCount} of ${VERIFY_THRESHOLD}`}</dd>
            </div>
            <div>
              <dt>{city ? "City status" : "With the city"}</dt>
              <dd>{TICKET_LABEL[d.ticketStatus]}</dd>
            </div>
            <div>
              <dt>Votes to fix</dt>
              <dd>{d.votes}</dd>
            </div>
            <div>
              <dt>Vehicle damage reports</dt>
              <dd>{d.damageReports}</dd>
            </div>
          </dl>
          {d.description && <p className="desc">{d.description}</p>}
          <div className="row">
            {fix && (
              <button className="chip-btn" disabled={busy} onClick={() => pickPhoto("before")}>
                <Icon name="camera" size={15} /> Add photo
              </button>
            )}
            {fix && (
              <button className="chip-btn from-gallery" disabled={busy} onClick={() => pickPhoto("before", true)}>
                <Icon name="plus" size={15} /> From gallery
              </button>
            )}
            {(repaired || d.mine.fixed) && (
              <button className="chip-btn" disabled={busy} onClick={() => pickPhoto("after")}>
                <Icon name="camera" size={15} /> After photo
              </button>
            )}
            {!repaired && (
              <button className="chip-btn" disabled={busy} onClick={() => report("damage")}>
                <Icon name="car" size={15} /> It damaged my car
              </button>
            )}
          </div>
          <p className="muted small">
            Turns into a confirmed hazard once {VERIFY_THRESHOLD} neighbors check it, and green once {REPAIR_THRESHOLD}{" "}
            say it&apos;s fixed.{" "}
            {d.ticketStatus === "not_filed" ? "The city doesn't have a work order for this yet; 311 or MyCC311 starts one. " : ""}
            <a href={CITY_311_URL} target="_blank" rel="noreferrer">
              City 311 info
            </a>
          </p>
          {hood && hood !== d.neighborhood && (
            <p className="muted small">This one counts for {d.neighborhood}, not your crew ({hood}).</p>
          )}
        </>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = [...(e.target.files ?? [])];
          if (f.length) upload(f);
          e.target.value = "";
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const f = [...(e.target.files ?? [])];
          if (f.length) upload(f);
          e.target.value = "";
        }}
      />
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
  label,
}: {
  title?: string;
  photos: { id: number }[];
  onOpen: (id: number) => void;
  label?: string;
}) {
  return (
    <div>
      {title && <h3 className="strip-title">{title}</h3>}
      <div className="gallery">
        {photos.map((ph, i) => (
          <button key={ph.id} onClick={() => onOpen(ph.id)}>
            <img src={`/api/photos/${ph.id}`} alt={`${title || "Pothole"} photo`} loading="lazy" />
            {i === 0 && label && <span className="photo-label">{label}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
