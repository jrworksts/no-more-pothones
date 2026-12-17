"use client";

import { CITY_BOUNDS, inCity } from "./types";
import type { Place } from "./client";

/**
 * Address search. Google Places autocomplete (through the Maps JavaScript API, so the
 * website-restricted key works) understands house numbers, units and partial input.
 * OpenStreetMap Nominatim is the fallback when Google isn't available.
 */

export interface Suggestion {
  label: string;
  sub?: string;
  resolve: () => Promise<Place | null>;
}

const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;
let loading: Promise<G | null> | null = null;

function loadGoogle(): Promise<G | null> {
  if (!KEY) return Promise.resolve(null);
  if (loading) return loading;
  loading = new Promise((resolve) => {
    const w = window as unknown as { google?: G; __nmpGmaps?: () => void };
    if (w.google?.maps?.importLibrary) return resolve(w.google);
    w.__nmpGmaps = () => resolve(w.google);
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&loading=async&callback=__nmpGmaps`;
    s.async = true;
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
    setTimeout(() => resolve(w.google ?? null), 8000);
  });
  return loading;
}

let token: G = null;

async function googleSuggest(q: string): Promise<Suggestion[] | null> {
  const g = await loadGoogle();
  if (!g?.maps?.importLibrary) return null;
  try {
    const places = await g.maps.importLibrary("places");
    token ??= new places.AutocompleteSessionToken();
    const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input: q,
      sessionToken: token,
      includedRegionCodes: ["us"],
      locationRestriction: {
        west: CITY_BOUNDS.minLng,
        south: CITY_BOUNDS.minLat,
        east: CITY_BOUNDS.maxLng,
        north: CITY_BOUNDS.maxLat,
      },
    });
    return (suggestions as G[])
      .map((s) => s.placePrediction)
      .filter(Boolean)
      .slice(0, 6)
      .map((p: G) => ({
        label: p.mainText?.text || p.text?.text || "",
        sub: p.secondaryText?.text,
        resolve: async () => {
          const place = p.toPlace();
          await place.fetchFields({ fields: ["location", "formattedAddress"] });
          token = null; // a session ends when a place is picked
          const lat = place.location?.lat();
          const lng = place.location?.lng();
          if (typeof lat !== "number" || !inCity(lat, lng)) return null;
          return { label: (place.formattedAddress || p.text?.text || "").replace(/, USA$/, ""), lat, lng };
        },
      }));
  } catch (e) {
    console.warn("[places] Google autocomplete failed, using OpenStreetMap", e);
    return null;
  }
}

/** Strip unit/apartment parts that OpenStreetMap can't match. */
export function cleanAddress(q: string) {
  return q
    .replace(/\s*(,\s*)?(unit|apt|apartment|suite|ste|bldg|building|lot|#)\s*[\w-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

async function osmSuggest(q: string): Promise<Suggestion[]> {
  const base = cleanAddress(q);
  const query = /corpus/i.test(base) ? base : `${base}, Corpus Christi, TX`;
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=us&viewbox=-97.75,27.95,-97.1,27.45&bounded=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { "Accept-Language": "en" } }).catch(() => null);
  if (!res?.ok) return [];
  const rows: { display_name: string; lat: string; lon: string }[] = await res.json();
  return rows
    .map((r) => ({ label: r.display_name.split(", Nueces County")[0], lat: +r.lat, lng: +r.lon }))
    .filter((p) => inCity(p.lat, p.lng))
    .map((p) => ({ label: p.label, resolve: async () => p }));
}

/** OpenStreetMap lists each piece of a long road separately; show each name once. */
function uniq(list: Suggestion[]) {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = `${s.label}|${s.sub ?? ""}`.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function suggestPlaces(q: string): Promise<Suggestion[]> {
  if (q.trim().length < 3) return [];
  const g = await googleSuggest(q.trim());
  if (g && g.length) return uniq(g);
  return uniq(await osmSuggest(q.trim()));
}
