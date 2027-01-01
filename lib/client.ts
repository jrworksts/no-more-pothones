"use client";

import { inCity } from "./types";

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status, body });
  return body as T;
}

/** Shrinks a phone photo to at most 1600px JPEG so uploads stay small. */
export async function shrinkPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/* OpenStreetMap Nominatim: free geocoding, used lightly (one request per user action). */
const NOMINATIM = "https://nominatim.openstreetmap.org";

export interface Place {
  label: string;
  lat: number;
  lng: number;
}

export async function searchPlaces(q: string): Promise<Place[]> {
  const url = `${NOMINATIM}/search?format=jsonv2&limit=5&countrycodes=us&bounded=1&viewbox=-97.75,27.95,-97.1,27.45&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { "Accept-Language": "en" } });
  if (!res.ok) return [];
  const rows: { display_name: string; lat: string; lon: string }[] = await res.json();
  return rows
    .map((r) => ({ label: r.display_name.split(", Nueces County")[0], lat: +r.lat, lng: +r.lon }))
    .filter((p) => inCity(p.lat, p.lng));
}

export async function streetAt(lat: number, lng: number): Promise<string> {
  try {
    const res = await fetch(`${NOMINATIM}/reverse?format=jsonv2&zoom=17&lat=${lat}&lon=${lng}`, {
      headers: { "Accept-Language": "en" },
    });
    const r = await res.json();
    const a = r.address || {};
    return a.road || a.pedestrian || a.neighbourhood || "";
  } catch {
    return "";
  }
}

export function daysSince(iso: string, until?: string | null) {
  const end = until ? new Date(until).getTime() : Date.now();
  return Math.max(0, Math.floor((end - new Date(iso).getTime()) / 86400000));
}

/* ------------------------------------------------------------------ */
/* Visit tracking: our own anonymous counts (once per event per day), plus Google Analytics */

const SRC_KEY = "nmp_src";

/** Where this browser first came from: ?utm_source=fb&utm_campaign=everybody -> "fb/everybody". */
export function rememberSource() {
  try {
    const q = new URLSearchParams(window.location.search);
    const utm = [q.get("utm_source"), q.get("utm_campaign")].filter(Boolean).join("/");
    let ref = "";
    if (document.referrer) {
      const host = new URL(document.referrer).hostname.replace(/^www\./, "");
      if (host !== window.location.hostname) ref = host;
    }
    const now = utm || ref;
    if (now && !localStorage.getItem(SRC_KEY)) localStorage.setItem(SRC_KEY, now);
  } catch {}
}

const GA_ID = "G-KBT0TH8K0T";
const GA_HOST = "nomorepotholescc.com";
/** The only URL parameters Google may see. ?restore= and ?carry= hold a player's private key. */
const GA_PARAMS = ["p", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid"];

type GaWindow = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };

/** Starts Google Analytics on the live site only. Call before anything else reads or edits the URL. */
export function startGoogleAnalytics() {
  const w = window as GaWindow;
  if (w.gtag || window.location.hostname !== GA_HOST) return;
  const here = new URL(window.location.href);
  const clean = new URL(here.origin + here.pathname);
  for (const k of GA_PARAMS) {
    const v = here.searchParams.get(k);
    if (v) clean.searchParams.set(k, v);
  }
  // Our Facebook and Instagram ad links carry no medium, so Google would file them under "Unassigned".
  if (/^(fb|ig|an|msg)$/.test(here.searchParams.get("utm_source") || "") && here.searchParams.get("utm_campaign") && !here.searchParams.get("utm_medium"))
    clean.searchParams.set("utm_medium", "paid_social");
  let referrer = document.referrer;
  if (referrer.startsWith(here.origin)) referrer = here.origin + "/";

  const layer = (w.dataLayer = w.dataLayer || []);
  // gtag.js only understands the arguments object itself, not an array.
  w.gtag = function () {
    // eslint-disable-next-line prefer-rest-params
    layer.push(arguments);
  };
  w.gtag("js", new Date());
  w.gtag("config", GA_ID, {
    page_location: clean.toString(),
    page_referrer: referrer,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(s);
}

export function track(event: string) {
  // Google counts the visit itself as a page view.
  if (event !== "visit") (window as GaWindow).gtag?.("event", event);
  let source = "direct";
  try {
    source = localStorage.getItem(SRC_KEY) || "direct";
  } catch {}
  fetch("/api/track", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event, source }),
    keepalive: true,
  }).catch(() => {});
}
