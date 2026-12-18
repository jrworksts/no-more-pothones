import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "No More Potholes · Corpus Christi",
    short_name: "Potholes",
    description: "Find, vote on and report Corpus Christi potholes. Get pinged when yours gets fixed.",
    id: "/",
    // No start_url: the app opens at the page it was saved from. On iPhone that page carries
    // the player's progress (?carry=), because installed iPhone apps get fresh storage.
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#101727",
    theme_color: "#101727",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
