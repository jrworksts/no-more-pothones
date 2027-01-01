import type { Metadata, Viewport } from "next";
import { Anton, Press_Start_2P, Space_Grotesk } from "next/font/google";
import "./globals.css";

const display = Anton({ weight: "400", subsets: ["latin"], variable: "--font-display", display: "swap" });
const ui = Space_Grotesk({ subsets: ["latin"], variable: "--font-ui", display: "swap" });

// Arcade letters for the Pothole Warriors board; only loaded when it opens.
const arcade = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-arcade", display: "swap", preload: false });

const description =
  "A live 3D map of Corpus Christi's potholes. Pick your neighborhood, check a pothole, earn XP, and help get the city fixed.";

export const metadata: Metadata = {
  metadataBase: new URL("https://nomorepotholescc.com"),
  title: "No More Potholes · Corpus Christi",
  description,
  openGraph: { title: "No More Potholes · Corpus Christi", description, images: ["/art/og-skyline.jpg"] },
  twitter: { card: "summary_large_image", images: ["/art/og-skyline.jpg"] },
  appleWebApp: { capable: true, title: "Potholes", statusBarStyle: "black-translucent" },
  verification: { google: "Owv22XpkfG-on3elnItORNUbdcozXWDrFznPgHSfYTw" }, // Google Search Console; keep it or access is lost
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#101727", viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${ui.variable} ${arcade.variable}`}>
      <head>
        <link rel="preload" as="image" href="/art/shoreline-hd.jpg" media="(min-aspect-ratio: 4/5)" />
        <link rel="preload" as="image" href="/art/shoreline-hd-portrait.jpg" media="(max-aspect-ratio: 4/5)" />
      </head>
      <body>{children}</body>
    </html>
  );
}
