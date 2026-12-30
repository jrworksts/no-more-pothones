import type { BeaconKind } from "./game";

/** SVG glyphs (24×24 viewBox, stroke-based) shared by the HUD and the map beacons. */
export const GLYPH: Record<string, string> = {
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3.2"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.4v.1"/>',
  hazard: '<path d="M12 3.5 22 20H2L12 3.5Z"/><path d="M12 10v4.5"/><path d="M12 17.3v.1"/>',
  wrench:
    '<path d="M14.7 6.3a4.5 4.5 0 0 0-5.9 5.9L3.5 17.5a1.8 1.8 0 0 0 2.5 2.5l5.3-5.3a4.5 4.5 0 0 0 5.9-5.9l-2.7 2.7-2.4-.4-.4-2.4 2.7-2.7Z"/>',
  question: '<path d="M8 8.8a4 4 0 1 1 5.8 3.6c-1.2.6-1.8 1.4-1.8 2.8"/><path d="M12 19v.1"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowUpRight: '<path d="M7 17 17 7M8 7h9v9"/>',
  flame: '<path d="M12 21c4 0 7-2.7 7-6.6 0-3.6-2.6-5.7-3.7-8.9-.3 1.9-1.3 3.2-2.6 3.8C12.9 6 11 3.6 8.9 2.5c.5 3.2-3.9 6-3.9 11 0 4 3 7.5 7 7.5Z"/>',
  pin: '<path d="M12 21s7-6.1 7-11.5a7 7 0 1 0-14 0C5 14.9 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3v11H4V8Z"/><circle cx="12" cy="13.2" r="3.4"/>',
  share: '<path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 12.5V20h14v-7.5"/>',
  thumb: '<path d="M7 10v10H4V10h3Zm0 0 4.5-7c1.6 0 2.5 1 2.2 2.6L13 10h5.5a2 2 0 0 1 2 2.4l-1.4 6A2 2 0 0 1 17.2 20H7"/>',
  car: '<path d="M4 16.5V13l2-5h12l2 5v3.5"/><path d="M3 16.5h18v2H3z"/><circle cx="7.5" cy="13.5" r=".6"/><circle cx="16.5" cy="13.5" r=".6"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6L12 3Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
  map: '<path d="m3 6.5 6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5V6.5Z"/><path d="M9 4v13.5M15 6.5V20"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 5.5H4c0 3 1.2 4.5 3.3 5M17 5.5h3c0 3-1.2 4.5-3.3 5"/><path d="M12 14v3.5M8.5 20h7M10 17.5h4"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2"/><path d="M15.5 5.6a3.2 3.2 0 0 1 0 6M18 14.6c1.6.8 2.7 2.5 3 4.9"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  location: '<circle cx="12" cy="12" r="3.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
};

export const BEACON_GLYPH: Record<BeaconKind, string> = {
  fixcheck: "question",
  check: "eye",
  reported: "alert",
  hazard: "hazard",
  scheduled: "wrench",
  fixed: "check",
};

/** A map beacon head: smoked-glass tile with a clipped corner and a glowing glyph. */
export function beaconSvg(color: string, glyph: string, selected = false) {
  const stroke = selected ? "#FFF5DF" : color;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
<defs><filter id="g" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4"/></filter></defs>
<path d="M18 10h52l16 16v52a8 8 0 0 1-8 8H18a8 8 0 0 1-8-8V18a8 8 0 0 1 8-8Z" fill="${color}" opacity=".55" filter="url(#g)"/>
<path d="M18 10h52l16 16v52a8 8 0 0 1-8 8H18a8 8 0 0 1-8-8V18a8 8 0 0 1 8-8Z" fill="#101727" fill-opacity=".92" stroke="${stroke}" stroke-width="${selected ? 5 : 3.5}"/>
<g transform="translate(24 24) scale(2)" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${GLYPH[glyph]}</g>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
