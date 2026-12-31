/* Client helpers: installed-app detection, the install prompt, and push alerts. */

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();

export function initPwa() {
  if (typeof window === "undefined") return;
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((f) => f());
  });
}
export const onInstallChange = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const canPromptInstall = () => !!deferred;
export async function promptInstall() {
  if (!deferred) return false;
  await deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  return outcome === "accepted";
}

export function isInstalled() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function platform(): "ios" | "android" | "other" {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}
/** Apps whose built-in browser can't add to the home screen. "webview" is any other one. */
const IN_APP: [RegExp, string][] = [
  [/Instagram/, "Instagram"],
  [/Barcelona/, "Threads"],
  [/MessengerForiOS|MessengerLiteForiOS|Orca-Android/, "Messenger"],
  [/FBAN|FBAV|FB_IAB/, "Facebook"],
  [/LinkedInApp/, "LinkedIn"],
  [/musical_ly|BytedanceWebview|TikTok/i, "TikTok"],
  [/Snapchat/, "Snapchat"],
  [/Twitter/, "X"],
];
export function inAppBrowser(): string | null {
  const ua = navigator.userAgent;
  const known = IN_APP.find(([re]) => re.test(ua));
  if (known) return known[1];
  // Real iPhone browsers all say Safari/; Android's embedded view says "; wv".
  const embedded = platform() === "ios" ? !/Safari\//.test(ua) : /; wv\)/.test(ua);
  return embedded ? "webview" : null;
}

/** A link that leaves an app's built-in browser for the real one, or null where the app blocks that. */
export function realBrowserLink(url: string, app: string): { href: string; newTab?: boolean } | null {
  if (["TikTok", "Snapchat", "X"].includes(app) && platform() === "ios") return null;
  const bare = url.replace(/^https?:\/\//, "");
  if (platform() === "android") return { href: `intent://${bare}#Intent;scheme=https;package=com.android.chrome;end` };
  if (app === "Instagram") return { href: `instagram://extbrowser/?url=${encodeURIComponent(url)}` };
  if (app === "Threads") return { href: `barcelona://extbrowser/?url=${encodeURIComponent(url)}` };
  if (app === "Facebook") return { href: url, newTab: true }; // Facebook offers its own "open in Safari" prompt.
  return { href: `x-safari-https://${bare}` };
}

/** Which toolbar to draw in the guide. Safari moved its Share button in 26 and again in 27. */
export type Toolbar = "safari27" | "safari26" | "safari18" | "ipad" | "ios-chrome" | "ios-other" | "samsung" | "android";
export function toolbar(): Toolbar {
  const ua = navigator.userAgent;
  if (platform() !== "ios") return /SamsungBrowser/.test(ua) ? "samsung" : "android";
  if (/CriOS/.test(ua)) return "ios-chrome";
  if (/FxiOS|EdgiOS|OPT\/|OPiOS|DuckDuckGo|Brave|GSA/.test(ua)) return "ios-other";
  if (!/iPhone|iPod/.test(ua)) return "ipad";
  // The iPhone OS number in Safari's name tag is frozen at 18, so read the Safari version.
  const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
  return v >= 27 ? "safari27" : v >= 26 ? "safari26" : "safari18";
}
export const isPhone = () => platform() !== "other";

export function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
export const pushPermission = () => (pushSupported() ? Notification.permission : "denied");

function b64ToBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Ask for permission (must run from a tap), subscribe, and send the welcome ping. */
export async function enablePush(follows: number[]) {
  if (!pushSupported()) return "unsupported" as const;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "denied" as const;
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await fetch("/api/push").then((r) => r.json());
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
  await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON(), follows, welcome: true }),
  });
  try {
    localStorage.setItem("nmp_push", "1");
  } catch {}
  return "on" as const;
}

/** Keep the server's list of followed potholes in step with this device. */
export async function syncPush(follows: number[]) {
  if (!pushSupported() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON(), follows }),
  }).catch(() => {});
}
