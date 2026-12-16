import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "No More Potholes · Corpus Christi",
  description: "See it. Report it. Vote on it. Fix it. A live 3D map of every pothole in Corpus Christi, Texas.",
  openGraph: {
    title: "No More Potholes · Corpus Christi",
    description: "See it. Report it. Vote on it. Fix it. Help turn the whole city green.",
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f172a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
