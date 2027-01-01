import "server-only";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { randomUUID, timingSafeEqual } from "crypto";

const COOKIE = "nmp_device";

/** Anonymous per-browser id. No sign-in: this is what makes "one vote per device" work. */
export async function deviceId(): Promise<{ id: string; isNew: boolean }> {
  const jar = await cookies();
  const existing = jar.get(COOKIE)?.value;
  if (existing && /^[0-9a-f-]{36}$/.test(existing)) return { id: existing, isNew: false };
  return { id: randomUUID(), isNew: true };
}

export function withDevice(res: NextResponse, device: { id: string; isNew: boolean }) {
  if (device.isNew) {
    res.cookies.set(COOKIE, device.id, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 365 * 5,
      path: "/",
    });
  }
  return res;
}

export const json = (data: unknown, init?: ResponseInit) => NextResponse.json(data, init);
export const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

export async function clientIp() {
  const h = await headers();
  return (h.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
}

/* Very small in-memory rate limiter (per instance). Enough to stop casual spam. */
const hits = new Map<string, number[]>();
export async function rateLimited(bucket: string, limit: number, windowMs: number) {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > limit;
}

export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Checks the declared type and the file's magic bytes. */
export function validImage(buf: Buffer, mime: string) {
  if (!IMAGE_TYPES.includes(mime) || buf.length === 0 || buf.length > MAX_PHOTO_BYTES) return false;
  if (mime === "image/jpeg") return buf[0] === 0xff && buf[1] === 0xd8;
  if (mime === "image/png") return buf.subarray(0, 4).toString("hex") === "89504e47";
  return buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP";
}

export const parseId = (s: string) => {
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export const clean = (v: FormDataEntryValue | null, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "";

/** The saved token without the stray spaces or line break that pasting into a settings page can leave. */
const adminToken = () => (process.env.ADMIN_TOKEN || "").trim();

/** Why nobody can sign in to /admin, or "" when the token is set up properly. */
export function adminProblem() {
  const n = adminToken().length;
  if (!n) return "ADMIN_TOKEN isn't set on the server, so admin is turned off.";
  if (n < 12) return "ADMIN_TOKEN on the server is shorter than 12 characters, so admin is turned off. Set a longer one.";
  return "";
}

/** True when the request carries the ADMIN_TOKEN bearer token. */
export function isAdmin(req: Request) {
  if (adminProblem()) return false;
  const token = Buffer.from(adminToken());
  const got = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer /, "").trim());
  return got.length === token.length && timingSafeEqual(got, token);
}
