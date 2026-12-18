import { ImageResponse } from "next/og";
import { promises as fs } from "fs";
import path from "path";
import { getStore } from "@/lib/store";

export const runtime = "nodejs";

let bg: string | null = null;
async function background() {
  if (!bg) bg = `data:image/jpeg;base64,${(await fs.readFile(path.join(process.cwd(), "public/art/og-skyline.jpg"))).toString("base64")}`;
  return bg;
}

let fonts: { name: string; data: Buffer; weight: 400 | 700; style: "normal" }[] | null = null;
async function loadFonts() {
  if (!fonts) {
    const dir = path.join(process.cwd(), "lib/fonts");
    fonts = [
      { name: "Anton", data: await fs.readFile(path.join(dir, "Anton-Regular.ttf")), weight: 400, style: "normal" },
      { name: "Grotesk", data: await fs.readFile(path.join(dir, "SpaceGrotesk-Bold.ttf")), weight: 700, style: "normal" },
    ];
  }
  return fonts;
}

/** Share card for one pothole: the image Facebook, Nextdoor and texts show for /?p=ID. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const store = getStore();
  const p = await store.get(Number(id), "og-card").catch(() => null);
  const art = await background();
  let photo: string | null = null;
  const first = p?.photos.find((x) => x.kind === "after") && p?.status === "repaired"
    ? p.photos.find((x) => x.kind === "after")
    : p?.photos.find((x) => x.kind === "before");
  if (first) {
    const ph = await store.getPhoto(first.id).catch(() => null);
    if (ph && /jpe?g|png/.test(ph.mime)) photo = `data:${ph.mime};base64,${ph.data.toString("base64")}`;
  }
  const fixed = p?.status === "repaired";
  const street = p ? p.street || p.nickname || `Pothole #${p.id}` : "Corpus Christi";
  const days = p ? Math.max(0, Math.floor(((p.repairedAt ? +new Date(p.repairedAt) : Date.now()) - +new Date(p.createdAt)) / 86400000)) : 0;
  const line = !p
    ? "Find your street. Report it. Track the fix."
    : fixed
      ? `Fixed after ${days} day${days === 1 ? "" : "s"} · ${p.fixedCount} neighbors confirmed`
      : p.stillThereCount > 0
        ? `${p.stillThereCount} neighbor${p.stillThereCount === 1 ? " has" : "s have"} confirmed it · ${p.neighborhood}`
        : p.source === "city"
          ? `On the city's work-order list · ${p.neighborhood}`
          : `Reported ${days === 0 ? "today" : `${days} days ago`} · ${p.neighborhood}`;

  return new ImageResponse(
    (
      <div style={{ width: 1200, height: 630, display: "flex", position: "relative", background: "#101727", color: "#FFF5DF", fontFamily: "Grotesk" }}>
        <img src={photo || art} width={1200} height={630} style={{ position: "absolute", top: 0, left: 0, objectFit: "cover" }} />
        <div style={{ position: "absolute", top: 0, left: 0, width: 1200, height: 630, display: "flex", backgroundImage: "linear-gradient(90deg, rgba(16,23,39,0.96) 0%, rgba(16,23,39,0.8) 50%, rgba(16,23,39,0.1) 100%)" }} />
        <div style={{ position: "relative", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 70px", gap: 18, width: 820 }}>
          <div style={{ display: "flex", fontSize: 24, letterSpacing: 4, color: fixed ? "#76F2B2" : "#FF7800", fontWeight: 800 }}>
            {fixed ? "ONE DOWN, CORPUS." : "WHO ELSE IS TIRED OF THIS POTHOLE?"}
          </div>
          <div style={{ display: "flex", fontFamily: "Anton", fontSize: 92, lineHeight: 1, textTransform: "uppercase", transform: "skewX(-8deg)" }}>{street}</div>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 600 }}>{line}</div>
          <div style={{ display: "flex", marginTop: 16, alignSelf: "flex-start", background: fixed ? "#76F2B2" : "#FF7800", color: "#1a0d00", fontFamily: "Anton", fontSize: 34, padding: "12px 26px", borderRadius: 8 }}>
            {fixed ? "SEE THE BEFORE AND AFTER" : "HELP GET IT FIXED"}
          </div>
          <div style={{ display: "flex", fontSize: 22, letterSpacing: 3, marginTop: 10, opacity: 0.8 }}>NO MORE POTHOLES · CORPUS CHRISTI</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts: await loadFonts(), headers: { "cache-control": "public, max-age=600" } },
  );
}
