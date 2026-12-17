import type { Metadata } from "next";
import App from "@/components/App";
import { getStore } from "@/lib/store";

type Props = { searchParams: Promise<{ p?: string }> };

/** Per-pothole link previews, so a shared /?p=ID shows that pothole's share card. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const id = Number((await searchParams).p);
  if (!(id > 0)) return {};
  const p = await getStore()
    .get(id, "og-card")
    .catch(() => null);
  if (!p) return {};
  const street = p.street || p.nickname || `Pothole #${p.id}`;
  const fixed = p.status === "repaired";
  const title = fixed ? `Fixed: the pothole on ${street}` : `Who else is tired of this pothole on ${street}?`;
  const description = fixed
    ? "Neighbors documented it and confirmed the repair. See the before and after on No More Potholes."
    : "Confirm it, add a photo, and follow it until it's fixed. No More Potholes, Corpus Christi.";
  const images = [`/api/og/${id}`];
  return { title, description, openGraph: { title, description, images }, twitter: { card: "summary_large_image", images } };
}

export default function Page() {
  return <App />;
}
