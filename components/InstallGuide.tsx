"use client";

import { useEffect, useRef, useState } from "react";
import { canPromptInstall, inAppBrowser, platform, realBrowserLink, toolbar, Toolbar } from "@/lib/pwa";
import { track } from "@/lib/client";
import { XP } from "@/lib/game";

const svg = (d: React.ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);
const ICON = {
  share: svg(<path d="M12 15V3m0 0L8 7m4-4 4 4M8 10H6v11h12V10h-2" />),
  lines: svg(<path d="M4 7h16M4 12h16M4 17h10" />),
  menu: svg(<path d="M4 6h16M4 12h16M4 18h16" />),
  dots: svg(<path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="4" />),
  dotsUp: svg(<path d="M12 5h.01M12 12h.01M12 19h.01" strokeWidth="4" />),
  back: svg(<path d="m15 5-7 7 7 7" />),
  next: svg(<path d="m9 5 7 7-7 7" />),
  tabs: svg(<path d="M8 8h12v12H8zM16 4H4v12" />),
  book: svg(<path d="M12 6c-2-2-5-2-8-1v14c3-1 6-1 8 1 2-2 5-2 8-1V5c-3-1-6-1-8 1zm0 0v14" />),
  plus: svg(<path d="M4 4h16v16H4zM12 8v8M8 12h8" />),
};
const Hit = ({ children }: { children: React.ReactNode }) => <span className="btn hit">{children}</span>;
const Btn = ({ children }: { children: React.ReactNode }) => <span className="btn">{children}</span>;
const Url = () => <span className="url">nomorepotholescc.com</span>;
const Item = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
  <div className="pic item" aria-hidden>
    {children} {icon}
  </div>
);

type Step = { text: React.ReactNode; pic?: React.ReactNode; hint?: React.ReactNode };

const bar = (...kids: React.ReactNode[]) => (
  <div className="pic" aria-hidden>
    {kids.map((k, i) => (
      <span key={i} style={{ display: "contents" }}>
        {k}
      </span>
    ))}
  </div>
);
const shareItem: Step = { text: <>Tap <b>Share</b></>, pic: <Item icon={ICON.share}>Share</Item> };
const addItem: Step = {
  text: <>Tap <b>Add to Home Screen</b>, then <b>Add</b></>,
  pic: <Item icon={ICON.plus}>Add to Home Screen</Item>,
  hint: <>Don&apos;t see it? Scroll down or tap <b>View More</b>.</>,
};
const seeShare = <>See a square with an up arrow {ICON.share} instead? That&apos;s Share. Tap it and skip to step 3.</>;

function stepsFor(t: Toolbar): Step[] {
  switch (t) {
    case "safari27":
      return [{ text: <>Tap the <b>lines</b> next to the web address</>, pic: bar(<Hit>{ICON.lines}</Hit>, <Url />, <Btn>{ICON.tabs}</Btn>), hint: seeShare }, shareItem, addItem];
    case "safari26":
      return [{ text: <>Tap the <b>three dots</b> next to the web address</>, pic: bar(<Btn>{ICON.back}</Btn>, <Url />, <Hit>{ICON.dots}</Hit>), hint: seeShare }, shareItem, addItem];
    case "safari18":
      return [
        {
          text: <>Tap the <b>Share</b> button at the bottom of your screen</>,
          pic: (
            <div className="pic tools" aria-hidden>
              <Btn>{ICON.back}</Btn>
              <Btn>{ICON.next}</Btn>
              <Hit>{ICON.share}</Hit>
              <Btn>{ICON.book}</Btn>
              <Btn>{ICON.tabs}</Btn>
            </div>
          ),
          hint: "Can't see the buttons? Tap the web address first.",
        },
        addItem,
      ];
    case "ipad":
      return [{ text: <>Tap the <b>Share</b> button at the top right</>, pic: bar(<Url />, <Hit>{ICON.share}</Hit>, <Btn>{ICON.tabs}</Btn>) }, addItem];
    case "ios-chrome":
      return [{ text: <>Tap the <b>Share</b> button next to the web address</>, pic: bar(<Url />, <Hit>{ICON.share}</Hit>) }, addItem];
    case "ios-other":
      return [{ text: <>Open your browser&apos;s menu and tap <b>Share</b></>, pic: <Item icon={ICON.share}>Share</Item> }, addItem];
    case "samsung":
      return [
        { text: <>Tap the <b>menu</b> at the bottom right</>, pic: bar(<Url />, <Hit>{ICON.menu}</Hit>) },
        { text: <>Tap <b>Add page to</b> or <b>Add to</b>, then <b>Home screen</b></>, pic: <Item icon={ICON.plus}>Home screen</Item> },
      ];
    default:
      return [
        { text: <>Tap the <b>three dots</b> next to the web address</>, pic: bar(<Url />, <Hit>{ICON.dotsUp}</Hit>) },
        { text: <>Tap <b>Add to Home screen</b> or <b>Install app</b></>, pic: <Item icon={ICON.plus}>Add to Home screen</Item> },
      ];
  }
}

function copyText(text: string) {
  const old = () => {
    const el = document.createElement("textarea");
    el.value = text;
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  };
  return navigator.clipboard ? navigator.clipboard.writeText(text).then(() => true, old) : Promise.resolve(old());
}

/** Shows exactly what to tap to add the game to the home screen on this phone and browser. */
export default function InstallGuide({ pack, onInstall, onClose }: { pack: () => string; onInstall: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      before?.focus?.();
    };
  }, [onClose]);

  const app = inAppBrowser();
  const real = platform() === "ios" ? "Safari" : "Chrome";
  const appName = app === "webview" ? "this app" : app;
  // The real browser has its own storage, so the link brings the player's progress along.
  const url = app ? `${window.location.origin}/?install=1&carry=${pack()}` : "";
  const link = app ? realBrowserLink(url, app) : null;

  let body: React.ReactNode;
  if (app) {
    body = (
      <>
        <h2 className="display">First, open this in {real}</h2>
        <p>You&apos;re inside {appName}, which can&apos;t add to your home screen. {real} can, and your XP comes with you.</p>
        {link && (
          <a className="cta wide" href={link.href} {...(link.newTab ? { target: "_blank", rel: "noopener" } : {})} onClick={() => track("install_open_browser")}>
            Open in {real}
          </a>
        )}
        <p className="muted">
          {link ? "Nothing happened? " : ""}Tap the menu in the corner of this screen and pick <b>Open in external browser</b> or <b>Open in {real}</b>. Or copy the link and paste it into {real}.
        </p>
        <button className="cta-ghost" onClick={async () => setCopied(await copyText(url))}>
          {copied ? "Copied! Now paste it in " + real : copied === false ? "Couldn't copy. Use the menu instead" : "Copy link"}
        </button>
      </>
    );
  } else if (canPromptInstall()) {
    body = (
      <>
        <h2 className="display">Add Potholes to your home screen</h2>
        <p>Tap the button, then tap <b>Install</b>.</p>
        <button className="cta wide" onClick={onInstall}>
          📲 Add to home screen
        </button>
      </>
    );
  } else {
    body = (
      <>
        <h2 className="display">Add Potholes to your home screen</h2>
        <ol className="guide-steps">
          {[...stepsFor(toolbar()), { text: <>Open <b>Potholes</b> from your home screen to collect <b>+{XP.install} XP</b></> } as Step].map((s, i) => (
            <li key={i}>
              <span className="n">{i + 1}</span>
              <span>{s.text}</span>
              {s.pic}
              {s.hint && <small>{s.hint}</small>}
            </li>
          ))}
        </ol>
      </>
    );
  }
  return (
    <div className="payoff-wrap" onClick={onClose}>
      <div ref={box} tabIndex={-1} className="payoff guide glass" role="dialog" aria-modal="true" aria-label="Add to home screen" onClick={(e) => e.stopPropagation()}>
        {body}
        <button className="text-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
