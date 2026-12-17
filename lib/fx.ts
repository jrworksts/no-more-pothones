"use client";

/* ------------------------------------------------------------------
 * Game feel: little sounds (synthesized, no files), phone buzzes, and
 * flying XP. Everything here is optional sugar and fails quietly.
 * ------------------------------------------------------------------ */

const MUTE_KEY = "nmp_mute";
let ctx: AudioContext | null = null;
let lastPoint = { x: 0, y: 0 };

export function isMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}
export function setMuted(m: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, m ? "1" : "0");
  } catch {}
}

/** Remember where the last tap landed, so rewards can burst from the button that earned them. */
export function trackTaps() {
  const on = (e: PointerEvent) => (lastPoint = { x: e.clientX, y: e.clientY });
  window.addEventListener("pointerdown", on, { passive: true, capture: true });
  return () => window.removeEventListener("pointerdown", on, { capture: true } as EventListenerOptions);
}
export const tapPoint = () =>
  lastPoint.x || lastPoint.y ? lastPoint : { x: window.innerWidth / 2, y: window.innerHeight / 2 };

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function audio() {
  if (isMuted()) return null;
  try {
    ctx ||= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = "sine", vol = 0.15, slideTo?: number) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export type Sfx = "tap" | "vote" | "coin" | "thump" | "fanfare" | "fixed";
export function sfx(kind: Sfx) {
  switch (kind) {
    case "tap":
      return tone(520, 0, 0.05, "triangle", 0.06);
    case "vote":
      tone(440, 0, 0.08, "triangle", 0.12);
      return tone(660, 0.07, 0.12, "triangle", 0.12);
    case "coin":
      tone(988, 0, 0.08, "square", 0.05);
      return tone(1319, 0.08, 0.22, "square", 0.05);
    case "thump":
      tone(120, 0, 0.35, "sine", 0.35, 45);
      return tone(240, 0, 0.12, "triangle", 0.08, 90);
    case "fixed":
    case "fanfare":
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.28, "triangle", 0.1));
      if (kind === "fanfare") tone(1568, 0.42, 0.5, "sine", 0.06);
      return;
  }
}

export function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {}
}

/** "+50 XP" chip that flies from the tap to the rank badge, then the badge pulses. */
export function flyXp(amount: number, from = tapPoint()) {
  if (!amount) return;
  const target = document.querySelector(".player .lvl") as HTMLElement | null;
  const chip = document.createElement("div");
  chip.className = "fly-xp";
  chip.textContent = `+${amount} XP`;
  chip.style.left = `${from.x}px`;
  chip.style.top = `${from.y}px`;
  document.body.appendChild(chip);
  const end = target?.getBoundingClientRect();
  const dx = end ? end.left + end.width / 2 - from.x : 0;
  const dy = end ? end.top + end.height / 2 - from.y : -120;
  const anim = chip.animate(
    reduced()
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { transform: "translate(-50%,-50%) scale(.6)", opacity: 0 },
          { transform: "translate(-50%,-130%) scale(1.15)", opacity: 1, offset: 0.25 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.5)`, opacity: 0.9 },
        ],
    { duration: 900, easing: "cubic-bezier(.5,0,.3,1)" },
  );
  anim.onfinish = () => {
    chip.remove();
    target?.closest(".player")?.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }],
      { duration: 380, easing: "cubic-bezier(.3,1.6,.5,1)" },
    );
    sfx("coin");
  };
}

/** Sparks bursting from a point (vote, check, photo). */
export function burst(color = "#FF7800", from = tapPoint(), n = 14) {
  if (reduced()) return;
  for (let i = 0; i < n; i++) {
    const s = document.createElement("i");
    s.className = "spark";
    s.style.left = `${from.x}px`;
    s.style.top = `${from.y}px`;
    s.style.background = i % 3 === 0 ? "#FFF5DF" : color;
    document.body.appendChild(s);
    const ang = (Math.PI * 2 * i) / n + Math.random() * 0.5;
    const dist = 40 + Math.random() * 60;
    s.animate(
      [
        { transform: "translate(-50%,-50%) scale(1)", opacity: 1 },
        { transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist + 20}px)) scale(.2)`, opacity: 0 },
      ],
      { duration: 550 + Math.random() * 250, easing: "cubic-bezier(.2,.8,.3,1)" },
    ).onfinish = () => s.remove();
  }
}

/** A glowing ring that sweeps across the screen when your block changes color. */
export function shockwave(color: string, from = tapPoint()) {
  sfx("thump");
  buzz([30, 40, 60]);
  if (reduced()) return;
  for (let k = 0; k < 2; k++) {
    const r = document.createElement("div");
    r.className = "shockwave";
    r.style.left = `${from.x}px`;
    r.style.top = `${from.y}px`;
    r.style.borderColor = color;
    r.style.boxShadow = `0 0 40px ${color}, inset 0 0 40px ${color}`;
    document.body.appendChild(r);
    r.animate(
      [
        { transform: "translate(-50%,-50%) scale(.1)", opacity: 0.9 },
        { transform: "translate(-50%,-50%) scale(9)", opacity: 0 },
      ],
      { duration: 1100, delay: k * 180, easing: "cubic-bezier(.1,.7,.3,1)", fill: "backwards" },
    ).onfinish = () => r.remove();
  }
}
