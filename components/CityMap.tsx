"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
type MlMap = maplibregl.Map;
import "maplibre-gl/dist/maplibre-gl.css";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { ScatterplotLayer, LineLayer, TextLayer } from "@deck.gl/layers";
import { Tile3DLayer } from "@deck.gl/geo-layers";
import type { Layer, PickingInfo } from "@deck.gl/core";
import { PotholeSummary, STATUS_META } from "@/lib/types";

const GOOGLE_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
export const HAS_GOOGLE_3D = Boolean(GOOGLE_KEY);

const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const DOWNTOWN = { center: [-97.3964, 27.7968] as [number, number], zoom: 14.6, pitch: 62, bearing: -28 };
const GULF_START = { center: [-97.18, 27.70] as [number, number], zoom: 11.2, pitch: 72, bearing: -55 };
const PIN_HEIGHT = 35; // metres

export type MapMode = "photoreal" | "map";

interface Props {
  potholes: PotholeSummary[];
  selectedId: number | null;
  mode: MapMode;
  placing: boolean;
  draftPin: { lat: number; lng: number } | null;
  flyTo: { lat: number; lng: number; key: number } | null;
  onSelect: (id: number | null) => void;
  onPlace: (lat: number, lng: number) => void;
}

export default function CityMap(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [credits, setCredits] = useState("");
  const [ready, setReady] = useState(false);

  // Create the map once, with a fly-in from the Gulf over the bay to downtown.
  useEffect(() => {
    if (!container.current) return;
    maplibregl.setWorkerUrl(new URL("/maplibre/maplibre-gl-worker.mjs", window.location.origin).href);
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLE,
      ...GULF_START,
      maxPitch: 80,
      attributionControl: { compact: true },
      maxBounds: [
        [-98.1, 27.3],
        [-96.8, 28.1],
      ],
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    map.addControl(
      new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
      "bottom-right",
    );

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    overlayRef.current = overlay;
    map.addControl(overlay as unknown as maplibregl.IControl);

    map.on("load", () => {
      add3dBuildings(map);
      setReady(true);
      const params = new URLSearchParams(window.location.search);
      if (!params.get("p") && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        map.flyTo({ ...DOWNTOWN, duration: 7000, curve: 1.2, essential: true });
      } else if (!params.get("p")) {
        map.jumpTo(DOWNTOWN);
      }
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

  // Fly to a requested place (search result, deep link, new report).
  useEffect(() => {
    if (!props.flyTo || !mapRef.current) return;
    mapRef.current.flyTo({
      center: [props.flyTo.lng, props.flyTo.lat],
      zoom: Math.max(mapRef.current.getZoom(), 17),
      pitch: 60,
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

    if (photoreal) {
      layers.push(
        new Tile3DLayer({
          id: "google-3d",
          data: "https://tile.googleapis.com/v1/3dtiles/root.json",
          loadOptions: { fetch: { headers: { "X-GOOG-API-KEY": GOOGLE_KEY } } },
          onTilesetLoad: (tileset) => {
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
    const color = (p: PotholeSummary, a = 255) => [...STATUS_META[p.status].color, a] as [number, number, number, number];
    const noDepth = { depthCompare: "always" as const, depthWriteEnabled: false };
    const base = photoreal ? -20 : 0; // Google tiles sit on the ellipsoid; the bay is ~-25 m here.

    layers.push(
      new LineLayer<PotholeSummary>({
        id: "pin-stalks",
        data,
        getSourcePosition: (p) => [p.lng, p.lat, base],
        getTargetPosition: (p) => [p.lng, p.lat, base + PIN_HEIGHT],
        getColor: (p) => color(p, 200),
        getWidth: (p) => (p.id === sel ? 4 : 2),
        parameters: noDepth,
        updateTriggers: { getWidth: sel },
      }),
      new ScatterplotLayer<PotholeSummary>({
        id: "pin-heads",
        data,
        pickable: true,
        billboard: true,
        stroked: true,
        radiusUnits: "pixels",
        lineWidthUnits: "pixels",
        getPosition: (p) => [p.lng, p.lat, base + PIN_HEIGHT],
        getRadius: (p) => (p.id === sel ? 15 : 7 + p.severity * 0.6 + Math.min(p.votes, 50) * 0.08),
        getFillColor: (p) => color(p),
        getLineColor: (p) => (p.id === sel ? [255, 255, 255, 255] : [15, 23, 42, 220]),
        getLineWidth: (p) => (p.id === sel ? 3 : 1.5),
        parameters: noDepth,
        onClick: (info: PickingInfo<PotholeSummary>) => {
          if (info.object && !propsRef.current.placing) propsRef.current.onSelect(info.object.id);
          return true;
        },
        updateTriggers: { getRadius: sel, getLineColor: sel, getLineWidth: sel },
        transitions: { getRadius: 250 },
      }),
      new TextLayer<PotholeSummary>({
        id: "pin-labels",
        data: data.filter((p) => p.id === sel || p.votes >= 10),
        getPosition: (p) => [p.lng, p.lat, base + PIN_HEIGHT],
        getText: (p) => p.nickname || `#${p.id}`,
        getPixelOffset: [0, -24],
        getSize: 13,
        getColor: [255, 255, 255, 255],
        outlineWidth: 3,
        outlineColor: [15, 23, 42, 255],
        fontSettings: { sdf: true },
        fontWeight: 700,
        characterSet: "auto",
        parameters: noDepth,
      }),
    );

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
          getLineColor: [239, 68, 68, 255],
          getLineWidth: 4,
          parameters: noDepth,
        }),
      );
    }

    overlay.setProps({
      layers,
      getCursor: ({ isHovering }) => (propsRef.current.placing ? "crosshair" : isHovering ? "pointer" : "grab"),
    });
  }, [props.potholes, props.selectedId, props.mode, props.draftPin, ready]);

  return (
    <>
      <div ref={container} className="map" />
      {props.mode === "photoreal" && HAS_GOOGLE_3D && (
        <div className="google-credit">
          <img src="https://www.gstatic.com/images/branding/googlelogo/2x/googlelogo_light_color_68x28dp.png" alt="Google" height={14} />
          {credits && <span>{credits}</span>}
        </div>
      )}
    </>
  );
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
