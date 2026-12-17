import { cellToBoundary, latLngToCell } from "h3-js";
import { PotholeSummary, needsVerification } from "./types";

/**
 * "Turn your street green." The city is split into small hex tiles (~200 m across,
 * a couple of city blocks). A tile's color comes only from evidence neighbors gave:
 * a tile with no reports is never drawn, so an empty spot can't look "green".
 */
export const BLOCK_RES = 9;

export type BlockColor = "check" | "open" | "green" | "gold";
export const BLOCK_META: Record<BlockColor, { label: string; hex: string; rgb: [number, number, number] }> = {
  check: { label: "Needs a check", hex: "#CE8AFF", rgb: [206, 138, 255] },
  open: { label: "Confirmed pothole", hex: "#FF7800", rgb: [255, 120, 0] },
  green: { label: "Clear: nothing open", hex: "#76F2B2", rgb: [118, 242, 178] },
  gold: { label: "3+ repairs, nothing open", hex: "#FFC940", rgb: [255, 201, 64] },
};

export interface Block {
  id: string;
  color: BlockColor;
  total: number;
  open: number;
  needsCheck: number;
  fixed: number;
  /** [lng, lat] ring for drawing. */
  ring: [number, number][];
  neighborhood: string;
}

export const blockId = (lat: number, lng: number) => latLngToCell(lat, lng, BLOCK_RES);

function colorOf(b: Pick<Block, "open" | "needsCheck" | "fixed">): BlockColor {
  if (b.open > 0) return "open";
  if (b.needsCheck > 0) return "check";
  return b.fixed >= 3 ? "gold" : "green";
}

export function buildBlocks(potholes: PotholeSummary[]): Map<string, Block> {
  const out = new Map<string, Block>();
  const now = Date.now();
  for (const p of potholes) {
    const id = blockId(p.lat, p.lng);
    let b = out.get(id);
    if (!b) {
      const ring = cellToBoundary(id).map(([la, ln]) => [ln, la] as [number, number]);
      b = { id, color: "check", total: 0, open: 0, needsCheck: 0, fixed: 0, ring, neighborhood: p.neighborhood };
      out.set(id, b);
    }
    b.total++;
    if (p.status === "repaired") b.fixed++;
    else if (needsVerification(p, now)) b.needsCheck++;
    else b.open++;
  }
  out.forEach((b) => (b.color = colorOf(b)));
  return out;
}

/** Share of a set of blocks that is green or gold. */
export function greenShare(blocks: Block[]) {
  if (!blocks.length) return 0;
  return blocks.filter((b) => b.color === "green" || b.color === "gold").length / blocks.length;
}

/** What one action changed, for the payoff screen. */
export function blockChange(before: Map<string, Block>, after: Map<string, Block>, lat: number, lng: number) {
  const id = blockId(lat, lng);
  const a = before.get(id);
  const b = after.get(id);
  return { before: a?.color ?? null, after: b?.color ?? null, block: b ?? null };
}
