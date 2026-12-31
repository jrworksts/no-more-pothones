import type { Feedback } from "./feedback";
import type { FeedbackKind } from "./types";

/* The email the site owner gets for each note: a little game card.
 * Tables, inline styles and picture headlines, because mail apps ignore web fonts and most CSS.
 * Banners are public/art/mail/<kind>.jpg, 1120x480. */

const LOOK: Record<FeedbackKind, { emoji: string; title: string; subject: string; color: string; lines: string[] }> = {
  love: { emoji: "🔥", title: "Fan mail!", subject: "Fan mail", color: "#FF7800", lines: ["Somebody out there is having a good time.", "Pin this one to the fridge.", "This is why we hunt potholes."] },
  idea: { emoji: "💡", title: "New idea unlocked", subject: "New idea", color: "#FFC940", lines: ["A player just dropped a power-up.", "Fresh from the streets of Corpus.", "Could be the next big mission."] },
  confused: { emoji: "🤔", title: "Player needs a map", subject: "Lost player", color: "#CE8AFF", lines: ["Somebody took a wrong turn.", "Even heroes miss an exit.", "Time to put up a better sign."] },
  broken: { emoji: "🛠️", title: "Bug on the road", subject: "Bug spotted", color: "#FF4D4D", lines: ["We found a pothole in the pothole game.", "Grab the hot mix and patch it.", "Cone it off. Crew's on the way."] },
};
const PER_LEVEL = 10;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function feedbackEmail(f: Feedback, site: string) {
  const look = LOOK[f.kind];
  const line = look.lines[f.id % look.lines.length];
  const oneLine = f.message.replace(/\s+/g, " ").trim();
  const chars = [...oneLine];
  const subject = `${look.emoji} ${look.subject}: ${chars.length > 60 ? chars.slice(0, 57).join("").trim() + "..." : oneLine}`;
  const when = new Date(f.createdAt).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", minute: "2-digit" });

  // Every ten notes is a level for the owner.
  const level = Math.floor(f.id / PER_LEVEL) + 1;
  const got = f.id % PER_LEVEL;
  const toGo = PER_LEVEL - got;
  const segs = Array.from({ length: PER_LEVEL }, (_, i) => `<td height="10" bgcolor="${i < got ? "#CE8AFF" : "#2A3348"}" style="height:10px;line-height:10px;font-size:0;border-right:3px solid #18213A">&nbsp;</td>`).join("");

  const stat = (label: string, value: string) =>
    `<td width="33%" valign="top" style="padding:12px 8px;text-align:center;border-top:1px solid #2F3950"><div style="font-size:11px;letter-spacing:1.5px;color:#A9A79F;text-transform:uppercase">${label}</div><div style="font-size:15px;font-weight:bold;color:#FFF5DF;padding-top:4px">${esc(value)}</div></td>`;
  const button = (href: string, label: string, bg: string, color: string) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:0 6px 10px 0;padding:14px 22px;background:${bg};color:${color};font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px">${label}</a>`;
  const reply = f.email ? `mailto:${encodeURIComponent(f.email).replace("%40", "@")}?subject=${encodeURIComponent("Thanks for your note about No More Potholes")}` : "";

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background:#101727">
<div style="display:none;max-height:0;overflow:hidden">${line}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#101727"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#18213A" style="max-width:560px;font-family:Arial,Helvetica,sans-serif;color:#FFF5DF;border:1px solid #2F3950;border-radius:12px;overflow:hidden">
<tr><td style="padding:0"><img src="${site}/art/mail/${f.kind}.jpg" width="560" alt="${look.title}" style="display:block;width:100%;height:auto;border:0;color:${look.color};font-size:30px;font-weight:bold;font-style:italic;text-transform:uppercase"></td></tr>
<tr><td style="padding:20px 22px 6px">
<div style="font-size:15px;color:#C9C5B8;padding-bottom:14px">${line}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="#101727" style="padding:18px;border-left:5px solid ${look.color};border-radius:6px;font-size:19px;line-height:1.45;color:#FFF5DF;word-break:break-word">${esc(f.message).replace(/\n/g, "<br>")}</td></tr></table>
</td></tr>
<tr><td style="padding:14px 22px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${stat("Playing on", f.platform)}${stat("Sent from", f.screen || "The map")}${stat("Time", when)}</tr></table></td></tr>
<tr><td style="padding:12px 22px 6px">${button(`${site}/admin`, "Open the inbox", "#FF7800", "#1A0D00")}${reply ? button(reply, "Write back", "#2F3950", "#FFF5DF") : ""}</td></tr>
<tr><td style="padding:10px 22px 22px">
<div style="font-size:13px;font-weight:bold;color:#CE8AFF;padding-bottom:8px">LEVEL ${level} LISTENER <span style="color:#A9A79F;font-weight:normal">&nbsp;Note #${f.id}. ${toGo} more to level ${level + 1}.</span></div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${segs}</tr></table>
</td></tr>
</table>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#A9A79F;padding:16px">Making Corpus Christi the first pothole-free city in America.</div>
</td></tr></table></body></html>`;

  const text = `${look.title}\n${line}\n\n${f.message}\n\n${f.platform}, ${f.screen || "The map"}, ${when}${f.email ? `\nReply to: ${f.email}` : ""}\n\nOpen the inbox: ${site}/admin`;
  return { subject, html, text };
}
