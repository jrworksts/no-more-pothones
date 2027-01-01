"use client";

import { useEffect, useRef, useState } from "react";
import { api, track } from "@/lib/client";
import { buzz, sfx } from "@/lib/fx";
import { XP } from "@/lib/xp";
import { FEEDBACK_KINDS, FEEDBACK_MAX, FeedbackKind } from "@/lib/types";

/** "Talk to us" pop-up: pick a face, say a little, done. */
export default function Feedback({ screen, onClose }: { screen: string; onClose: () => void }) {
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const picked = FEEDBACK_KINDS.find((k) => k.id === kind);
  const canSend = !!kind && (kind === "love" || !!message.trim());

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend || busy) return;
    setBusy(true);
    setErr("");
    try {
      await api("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, message, email, website, screen }),
      });
      track("feedback");
      sfx("coin");
      buzz([20, 30, 40]);
      setSent(true);
    } catch (e2) {
      // A dropped connection has no status; the typed message stays put either way.
      setErr((e2 as { status?: number }).status ? (e2 as Error).message : "Couldn't send that. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    // Tapping outside closes it only while there is nothing typed to lose.
    <div className="payoff-wrap" onClick={() => (sent || !message) && onClose()}>
      <div ref={box} tabIndex={-1} className="payoff feedback glass clip" role="dialog" aria-modal="true" aria-labelledby="feedback-title" onClick={(e) => e.stopPropagation()}>
        {sent ? (
          <div className="feedback-done" role="status">
            <span className="feedback-burst">🙌</span>
            <h2 className="display" id="feedback-title">
              Got it. You rock.
            </h2>
            <p>You just helped make the game better for all of Corpus.</p>
            {kind === "broken" && <p>If it&apos;s a bug, you&apos;ll get +{XP.bounty} XP here when it&apos;s fixed.</p>}
            <button className="cta" onClick={onClose} autoFocus>
              Back to the hunt
            </button>
          </div>
        ) : (
          <form onSubmit={send}>
            <div className="sheet-head">
              <h2 className="display" id="feedback-title">
                How&apos;s the game?
              </h2>
              <button type="button" className="icon-btn plain" onClick={onClose} aria-label="Close">
                ✕
              </button>
            </div>
            <div className="feedback-kinds" role="group" aria-label="Pick one">
              {FEEDBACK_KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  className={kind === k.id ? "on" : ""}
                  aria-pressed={kind === k.id}
                  onClick={() => {
                    setKind(k.id);
                    setErr("");
                    sfx("vote");
                  }}
                >
                  <span>{k.emoji}</span>
                  {k.label}
                </button>
              ))}
            </div>
            {picked && (
              <>
                <textarea rows={3} maxLength={FEEDBACK_MAX} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={picked.ask} aria-label={picked.ask} />
                {kind === "broken" && (
                  <p className="bounty-hint">
                    🐛 Bug bounty: <b>+{XP.bounty} XP</b> and a Bug Hunter badge when we fix it.
                  </p>
                )}
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email, if you want a reply (optional)" aria-label="Email, optional" autoComplete="email" maxLength={254} />
                <input className="feedback-trap" type="text" value={website} onChange={(e) => setWebsite(e.target.value)} name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
                {err && (
                  <p className="error" role="alert">
                    {err}
                  </p>
                )}
                <button className="cta" disabled={!canSend || busy}>
                  {busy ? "Sending..." : "Send it"}
                </button>
              </>
            )}
            <small className="muted">Only our team sees this. Found a pothole? Use Report pothole instead.</small>
          </form>
        )}
      </div>
    </div>
  );
}
