import { NextResponse } from "next/server";

/** Forget this browser's anonymous device id (used by the ?reset=1 start-over link). */
export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set("nmp_device", "", { path: "/", maxAge: 0 });
  return res;
}
