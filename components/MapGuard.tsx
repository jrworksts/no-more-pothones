"use client";

import { Component, ReactNode, useEffect, useState } from "react";

/** True when this browser can draw WebGL (the map and the 3D city both need it). */
function hasWebGL() {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

function NoMap() {
  return (
    <div className="map map-fallback" role="img" aria-label="Corpus Christi shoreline at sunset">
      <div className="map-fallback-note glass">
        <strong>The live map can't load on this browser.</strong>
        <span>
          You can still find your street, vote and check potholes from the lists. For the full 3D map, open this page
          in Chrome or Safari on a newer phone or computer.
        </span>
      </div>
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error("Map failed, showing the fallback", e);
  }
  render() {
    return this.state.failed ? <NoMap /> : this.props.children;
  }
}

/**
 * Keeps a map failure from taking down the whole app: without WebGL (old phones, some
 * locked-down or GPU-less browsers) the rest of the game still works over a still image.
 */
export default function MapGuard({ children }: { children: ReactNode }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => setOk(hasWebGL()), []);
  if (ok === null) return <div className="map" />;
  if (!ok) return <NoMap />;
  return <Boundary>{children}</Boundary>;
}
