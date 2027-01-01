"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
type MlMap = maplibregl.Map;
import "maplibre-gl/dist/maplibre-gl.css";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { ScatterplotLayer, LineLayer, TextLayer, IconLayer, PolygonLayer } from "@deck.gl/layers";
import { BLOCK_META, Block, buildBlocks } from "@/lib/blocks";
import { Tile3DLayer } from "@deck.gl/geo-layers";
import type { Layer, PickingInfo } from "@deck.gl/core";
import { PotholeSummary } from "@/lib/types";
import { BEACON, BeaconKind, beaconOf } from "@/lib/game";
import { BEACON_GLYPH, beaconSvg } from "@/lib/icons";

const GOOGLE_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
export const HAS_GOOGLE_3D = Boolean(GOOGLE_KEY);

const STYLE = "https://tiles.openfreemap.org/styles/liberty";
// The game opens facing north over downtown, like any other map. The camera is tilted down enough that the
// old Harbor Bridge (still in Google's imagery, north of downtown) stays above the top of the screen.
const DOWNTOWN = { center: [-97.3935, 27.7905] as [number, number], zoom: 15.7, pitch: 45, bearing: 0 };
const BAY_START = { center: [-97.372, 27.784] as [number, number], zoom: 13.6, pitch: 58, bearing: 285 };
const PIN_HEIGHT = 32; // metres
/** Google 3D tile detail: coarser while the camera moves, sharper once it settles. */
const SSE_MOVING = 24;
const sseStill = () => (window.matchMedia("(max-width: 760px)").matches ? 10 : 8);

export type MapMode = "photoreal" | "map";

interface Props {
  potholes: PotholeSummary[];
  selectedId: number | null;
  mode: MapMode;
  placing: boolean;
  draftPin: { lat: number; lng: number } | null;
  /** Where to go. `north` also turns the map back to north. */
  flyTo: { lat: number; lng: number; key: number; north?: boolean } | null;
  /** The player's own location, shown as a blue dot. */
  me: { lat: number; lng: number; accuracy: number } | null;
  /** While true the landing screen covers the map; the camera waits over the bay so tiles can load. */
  intro: boolean;
  /** Draw the "turn your street green" tiles. */
  showBlocks?: boolean;
  onSelect: (id: number | null) => void;
  onPlace: (lat: number, lng: number) => void;
}

const ICONS = Object.fromEntries(
  (Object.keys(BEACON) as BeaconKind[]).flatMap((k) => [
    [k, { url: beaconSvg(BEACON[k].hex, BEACON_GLYPH[k]), width: 96, height: 96, anchorY: 96, id: k }],
    [`${k}-sel`, { url: beaconSvg(BEACON[k].hex, BEACON_GLYPH[k], true), width: 96, height: 96, anchorY: 96, id: `${k}-sel` }],
  ]),
);

export default function CityMap(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [credits, setCredits] = useState("");
  const [ready, setReady] = useState(false);
  const tilesetRef = useRef<{ options: { maximumScreenSpaceError?: number }; isLoaded?: () => boolean } | null>(null);
  const flewIn = useRef(false);
  /** The player turned the map by hand, so trips around town keep their heading. Until then, north is up. */
  const turned = useRef(false);
  // Cover the map until Google's 3D city is sharp, so nobody sees the placeholder buildings or the
  // blurry first tiles. A shared pothole link (?p=) also waits until the camera has jumped there.
  const [veil, setVeil] = useState(() => props.mode === "photoreal" && HAS_GOOGLE_3D);
  const veilRef = useRef(veil);
  const [jumped, setJumped] = useState(0);
  const pendingJump = useRef(typeof window !== "undefined" && Boolean(new URLSearchParams(window.location.search).get("p")));
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dropVeil = () => {
    if (!veilRef.current) return;
    veilRef.current = false;
    setVeil(false);
  };
  const checkSharp = () => {
    if (!veilRef.current || pendingJump.current) return;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    // Reveal once tiles stop arriving for a moment: the view in front of the camera is done.
    settleTimer.current = setTimeout(() => {
      const map = mapRef.current;
      if (map && !map.isMoving()) dropVeil();
      else checkSharp();
    }, tilesetRef.current?.isLoaded?.() ? 250 : 900);
  };
  useEffect(() => {
    if (!veil) return;
    const t = setTimeout(dropVeil, 7000); // never hold the map hostage on a slow connection
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Create the map once, with a fly-in from the Gulf over the bay to downtown.
  useEffect(() => {
    if (!container.current) return;
    maplibregl.setWorkerUrl(new URL("/maplibre/maplibre-gl-worker.mjs", window.location.origin).href);
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLE,
      ...(props.intro ? BAY_START : DOWNTOWN),
      maxPitch: 80,
      attributionControl: { compact: true },
      maxBounds: [
        [-98.1, 27.3],
        [-96.8, 28.1],
      ],
    });
    mapRef.current = map;
    // No zoom or compass buttons: pinch and drag cover it. The locate button lives in the HUD.
    map.on("rotatestart", (e) => {
      if (e.originalEvent) turned.current = true;
    });
    const setSse = (v: number) => {
      if (tilesetRef.current) tilesetRef.current.options.maximumScreenSpaceError = v;
    };
    map.on("movestart", () => setSse(SSE_MOVING));
    map.on("moveend", () => setSse(sseStill()));

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    overlayRef.current = overlay;
    map.addControl(overlay as unknown as maplibregl.IControl);

    map.on("load", () => {
      add3dBuildings(map);
      setPlaceholderBuildings(map, !(propsRef.current.mode === "photoreal" && HAS_GOOGLE_3D));
      setReady(true);
    });

    // Clicks on empty map: place a pin while reporting, otherwise clear selection.
    map.on("click", (e: maplibregl.MapMouseEvent) => {
      const picked = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 6 });
      if (picked?.object) return;
      const p = propsRef.current;
      if (p.placing) p.onPlace(e.lngLat.lat, e.lngLat.lng);
      else p.onSelect(null);
    });

    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  // When the landing screen is dismissed, sweep in from the bay to downtown, turning north (unless a deep link takes over).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || props.intro || flewIn.current) return;
    flewIn.current = true;
    if (new URLSearchParams(window.location.search).get("p") || props.flyTo) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) map.jumpTo(DOWNTOWN);
    else map.flyTo({ ...DOWNTOWN, duration: 5200, curve: 1.1, essential: true });
  }, [props.intro, ready, props.flyTo]);

  // Fly to a requested place (search result, deep link, new report).
  useEffect(() => {
    if (!props.flyTo || !mapRef.current) return;
    if (props.flyTo.north) turned.current = false;
    const bearing = turned.current ? mapRef.current.getBearing() : 0;
    if (pendingJump.current) {
      // A shared link: go straight there so the 3D tiles load once, sharp, behind the cover.
      pendingJump.current = false;
      mapRef.current.jumpTo({ center: [props.flyTo.lng, props.flyTo.lat], zoom: 17.2, pitch: 52, bearing });
      setJumped(Date.now()); // start loading Google tiles only now, for this spot
      // Reveal once every tile for this view has arrived (checked a few times a second), or after 7 s.
      const started = Date.now();
      const poll = setInterval(() => {
        const done = tilesetRef.current?.isLoaded?.() && Date.now() - started > 800;
        if (done || Date.now() - started > 7000 || !veilRef.current) {
          clearInterval(poll);
          dropVeil();
        }
      }, 200);
      return;
    }
    mapRef.current.flyTo({
      center: [props.flyTo.lng, props.flyTo.lat],
      zoom: Math.max(mapRef.current.getZoom(), 17),
      pitch: 60,
      bearing,
      // On phones the mission card covers the lower half, so land the blue dot above it.
      offset: props.flyTo.north && window.matchMedia("(max-width: 900px)").matches ? [0, -120] : [0, 0],
      duration: 2200,
      essential: true,
    });
  }, [props.flyTo]);

  // Crosshair cursor while placing a pin.
  useEffect(() => {
    if (mapRef.current) mapRef.current.getCanvas().style.cursor = props.placing ? "crosshair" : "";
  }, [props.placing]);

  // Rebuild deck layers whenever data or mode changes.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !ready) return;
    const layers: Layer[] = [];
    const photoreal = props.mode === "photoreal" && HAS_GOOGLE_3D;

    // On a shared link, don't spend the first seconds loading tiles for a view we're about to leave.
    if (photoreal && !pendingJump.current) {
      layers.push(
        new Tile3DLayer({
          id: "google-3d",
          data: "https://tile.googleapis.com/v1/3dtiles/root.json",
          loadOptions: {
            fetch: { headers: { "X-GOOG-API-KEY": GOOGLE_KEY } },
            tileset: { maximumScreenSpaceError: sseStill() },
          },
          onTileLoad: () => checkSharp(),
          onTilesetLoad: (tileset) => {
            tilesetRef.current = tileset as unknown as { options: { maximumScreenSpaceError?: number }; isLoaded: () => boolean };
            tileset.options.onTraversalComplete = (selected) => {
              const set = new Set<string>();
              selected.forEach((t) => {
                const c = (t.content as { gltf?: { asset?: { copyright?: string } } })?.gltf?.asset?.copyright;
                c?.split(";").forEach((s) => s.trim() && set.add(s.trim()));
              });
              setCredits([...set].join("; "));
              return selected;
            };
          },
          operation: "terrain+draw",
        }),
      );
    } else {
      setCredits("");
    }

    const data = props.potholes;
    const sel = props.selectedId;
    const rgba = (p: PotholeSummary, a: number) => [...BEACON[beaconOf(p)].rgb, a] as [number, number, number, number];
    const noDepth = { depthCompare: "always" as const, depthWriteEnabled: false };
    const base = photoreal ? -20 : 0; // Google tiles sit on the ellipsoid; the bay is ~-25 m here.
    const onClick = (info: PickingInfo<PotholeSummary>) => {
      if (info.object && !propsRef.current.placing) propsRef.current.onSelect(info.object.id);
      return true;
    };

    if (props.showBlocks !== false) {
      const blocks = [...buildBlocks(data).values()];
      layers.push(
        new PolygonLayer<Block>({
          id: "blocks",
          data: blocks,
          getPolygon: (b) => b.ring.map(([x, y]) => [x, y, base + 0.3]),
          filled: true,
          stroked: true,
          lineWidthUnits: "pixels",
          getLineWidth: 1.5,
          getFillColor: (b) => [...BLOCK_META[b.color].rgb, b.color === "green" || b.color === "gold" ? 95 : 55],
          getLineColor: (b) => [...BLOCK_META[b.color].rgb, 200],
          parameters: noDepth,
          pickable: false,
        }),
      );
    }

    layers.push(
      new ScatterplotLayer<PotholeSummary>({
        id: "beacon-rings",
        data,
        stroked: true,
        filled: true,
        radiusUnits: "meters",
        lineWidthUnits: "pixels",
        getPosition: (p) => [p.lng, p.lat, base + 0.5],
        getRadius: (p) => (p.id === sel ? 11 : 7),
        getFillColor: (p) => rgba(p, 50),
        getLineColor: (p) => rgba(p, 230),
        getLineWidth: (p) => (p.id === sel ? 3 : 2),
        radiusMinPixels: 4,
        parameters: noDepth,
        updateTriggers: { getRadius: sel, getLineWidth: sel },
      }),
      new LineLayer<PotholeSummary>({
        id: "beacon-stems",
        data,
        getSourcePosition: (p) => [p.lng, p.lat, base],
        getTargetPosition: (p) => [p.lng, p.lat, base + PIN_HEIGHT],
        getColor: (p) => rgba(p, p.id === sel ? 255 : 190),
        getWidth: (p) => (p.id === sel ? 3 : 1.6),
        parameters: noDepth,
        updateTriggers: { getWidth: sel, getColor: sel },
      }),
      new IconLayer<PotholeSummary>({
        id: "beacon-heads",
        data,
        pickable: true,
        billboard: true,
        sizeUnits: "pixels",
        getPosition: (p) => [p.lng, p.lat, base + PIN_HEIGHT],
        getIcon: (p) => ICONS[p.id === sel ? `${beaconOf(p)}-sel` : beaconOf(p)],
        getSize: (p) => (p.id === sel ? 46 : 26 + Math.min(p.votes, 30) * 0.3),
        parameters: noDepth,
        onClick,
        updateTriggers: { getIcon: sel, getSize: sel },
        transitions: { getSize: 200 },
      }),
      new TextLayer<PotholeSummary>({
        id: "beacon-labels",
        data: data.filter((p) => p.id === sel),
        getPosition: (p) => [p.lng, p.lat, base + PIN_HEIGHT],
        getText: (p) => (p.street || p.nickname || `#${p.id}`).toUpperCase(),
        getPixelOffset: [0, -58],
        getSize: 13,
        getColor: [255, 245, 223, 255],
        outlineWidth: 4,
        outlineColor: [16, 23, 39, 255],
        fontFamily: "Space Grotesk, system-ui, sans-serif",
        fontSettings: { sdf: true },
        fontWeight: 700,
        characterSet: "auto",
        parameters: noDepth,
      }),
    );

    if (props.me) {
      const at = props.me;
      const dot = { data: [at], stroked: true, getPosition: () => [at.lng, at.lat, base + 0.6] as [number, number, number], parameters: noDepth };
      layers.push(
        new ScatterplotLayer({
          ...dot,
          id: "me-accuracy",
          radiusUnits: "meters",
          lineWidthUnits: "pixels",
          getRadius: Math.min(at.accuracy, 400),
          getFillColor: [66, 133, 244, 45],
          getLineColor: [66, 133, 244, 130],
          getLineWidth: 1,
        }),
        new ScatterplotLayer({
          ...dot,
          id: "me-dot",
          billboard: true,
          radiusUnits: "pixels",
          lineWidthUnits: "pixels",
          getRadius: 9,
          getFillColor: [66, 133, 244, 255],
          getLineColor: [255, 255, 255, 255],
          getLineWidth: 3,
        }),
      );
    }

    if (props.draftPin) {
      const d = props.draftPin;
      layers.push(
        new LineLayer({
          id: "draft-stalk",
          data: [d],
          getSourcePosition: () => [d.lng, d.lat, base],
          getTargetPosition: () => [d.lng, d.lat, base + PIN_HEIGHT],
          getColor: [255, 255, 255, 230],
          getWidth: 3,
          parameters: noDepth,
        }),
        new ScatterplotLayer({
          id: "draft-head",
          data: [d],
          billboard: true,
          stroked: true,
          radiusUnits: "pixels",
          lineWidthUnits: "pixels",
          getPosition: () => [d.lng, d.lat, base + PIN_HEIGHT],
          getRadius: 13,
          getFillColor: [255, 255, 255, 255],
          getLineColor: [255, 120, 0, 255],
          getLineWidth: 4,
          parameters: noDepth,
        }),
      );
    }

    overlay.setProps({
      layers,
      getCursor: ({ isHovering }) => (propsRef.current.placing ? "crosshair" : isHovering ? "pointer" : "grab"),
    });
  }, [props.potholes, props.selectedId, props.mode, props.draftPin, props.me, props.showBlocks, ready, jumped]);

  // Placeholder buildings only show in the plain street map; under Google 3D they just flash first.
  useEffect(() => {
    if (mapRef.current && ready) setPlaceholderBuildings(mapRef.current, !(props.mode === "photoreal" && HAS_GOOGLE_3D));
  }, [props.mode, ready]);

  return (
    <>
      <div ref={container} className="map" />
      <div className={`map-veil ${veil ? "" : "gone"}`} aria-hidden={!veil}>
        <span className="map-veil-msg">
          <i className="spinner" /> Loading Corpus Christi in 3D
        </span>
      </div>
      {props.mode === "photoreal" && HAS_GOOGLE_3D && (
        <div className="google-credit">
          <img src="https://www.gstatic.com/images/branding/googlelogo/2x/googlelogo_light_color_68x28dp.png" alt="Google" height={14} />
          {credits && <span>{credits}</span>}
        </div>
      )}
    </>
  );
}

function setPlaceholderBuildings(map: MlMap, on: boolean) {
  for (const l of map.getStyle().layers) {
    if (l.type === "fill-extrusion") map.setLayoutProperty(l.id, "visibility", on ? "visible" : "none");
  }
}

/** Make sure buildings are extruded in 3D, whatever the base style ships with. */
function add3dBuildings(map: MlMap) {
  const style = map.getStyle();
  if (style.layers.some((l) => l.type === "fill-extrusion")) return;
  const source = Object.keys(style.sources).find((k) => k === "openmaptiles") || Object.keys(style.sources)[0];
  if (!source) return;
  map.addLayer({
    id: "nmp-3d-buildings",
    source,
    "source-layer": "building",
    type: "fill-extrusion",
    minzoom: 13,
    paint: {
      "fill-extrusion-color": ["interpolate", ["linear"], ["get", "render_height"], 0, "#d6d3cd", 60, "#b9b4ab", 150, "#9b958b"],
      "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": 0.92,
    },
  });
}
