import type { Feedback } from "./feedback";
import type { ReplyBanner } from "./types";
import { XP } from "./xp";

/* The email a player gets when the team answers their feedback.
 * Tables and inline styles, because mail apps ignore most CSS.
 * Banners are public/art/mail/reply-<banner>.jpg, 1120x480. */

const LOOK: Record<ReplyBanner, { title: string; color: string }> = {
  fixed: { title: "Bug squashed!", color: "#76F2B2" },
  idea: { title: "Your idea is live!", color: "#FFC940" },
  thanks: { title: "Thanks, scout!", color: "#FF7800" },
};
const TEAM = "The No More Potholes team";

/** Ready-made answer for a fixed bug: the "Bug fixed" button in /admin, and fixes that go live (lib/shippedFixes.ts). */
export const fixedReply = (fixed = "We tracked the problem down and fixed it.") => ({
  subject: "You found a bug, and we fixed it",
  message: `Hi,

Thank you for telling us something wasn't working. ${fixed}

If you spot anything else, tap Feedback on the map. Every note goes straight to our team.`,
  banner: "fixed" as ReplyBanner,
});
/** Ready-made answer for an idea we built: the "Idea live" button in /admin, and ideas that go live (lib/shippedFixes.ts). */
export const ideaReply = (built = "It's in the game right now, so go take a look.") => ({
  subject: "Your idea is live in the game",
  message: `Hi,

Thanks for the idea! It was great, and we've now pushed it live.

${built}

Got another one? Tap Feedback on the map. Every note goes straight to our team.`,
  banner: "idea" as ReplyBanner,
});
const COLLECT = "To collect, open the game on the same device and browser you wrote to us from.";
/** Banners that promise a reward. Sending one always pays it (see the admin feedback route). */
const BOUNTY: Partial<Record<ReplyBanner, { title: string; text: string }>> = {
  fixed: { title: `Bug bounty: +${XP.bounty} XP`, text: `You also earned the Bug Hunter badge. ${COLLECT}` },
  idea: { title: `Idea bonus: +${XP.bounty} XP`, text: `You also earned the Game Changer badge. ${COLLECT}` },
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function replyEmail(f: Pick<Feedback, "message">, reply: { subject: string; message: string; banner: ReplyBanner }, site: string) {
  const look = LOOK[reply.banner];
  const paragraphs = reply.message.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:17px;line-height:1.55;color:#FFF5DF">${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n");
  const preview = (paragraphs.find((p) => p.length > 30) ?? reply.subject).replace(/\s+/g, " ").slice(0, 120);
  const quote = f.message
    ? `<tr><td style="padding:0 24px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="#101727" style="padding:14px 16px;border-left:4px solid #CE8AFF;border-radius:6px;font-size:14px;line-height:1.5;color:#C9C5B8;word-break:break-word"><b style="color:#CE8AFF">You wrote:</b><br>${esc(f.message).replace(/\n/g, "<br>")}</td></tr></table></td></tr>`
    : "";
  const paid = BOUNTY[reply.banner];
  const bounty = paid
    ? `<tr><td style="padding:0 24px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#101727" style="padding:18px 16px;border:2px solid ${look.color};border-radius:8px"><div style="font-size:24px;font-weight:bold;color:${look.color}">${paid.title}</div><div style="padding-top:6px;font-size:15px;line-height:1.5;color:#FFF5DF">${paid.text}</div></td></tr></table></td></tr>`
    : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background:#101727">
<div style="display:none;max-height:0;overflow:hidden">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#101727"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#18213A" style="max-width:560px;font-family:Arial,Helvetica,sans-serif;color:#FFF5DF;border:1px solid #2F3950;border-radius:12px;overflow:hidden">
<tr><td style="padding:0"><img src="${site}/art/mail/reply-${reply.banner}.jpg" width="560" alt="${look.title}" style="display:block;width:100%;height:auto;border:0;color:${look.color};font-size:30px;font-weight:bold;font-style:italic;text-transform:uppercase"></td></tr>
<tr><td style="padding:26px 24px 8px">
${body}
<p style="margin:0 0 20px;font-size:17px;line-height:1.55;font-weight:bold;color:${look.color}">${TEAM}</p>
</td></tr>
${bounty}
${quote}
<tr><td align="center" style="padding:0 24px 26px"><a href="${esc(site)}" style="display:inline-block;padding:14px 24px;background:#FF7800;color:#1A0D00;font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px">Open the map</a></td></tr>
</table>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#A9A79F;padding:16px">You're getting this because you sent us feedback.<br>Making Corpus Christi the first pothole-free city in America.</div>
</td></tr></table></body></html>`;
  const text = `${paragraphs.join("\n\n")}\n\n${TEAM}\n${site}${paid ? `\n\n${paid.title}\n${paid.text}` : ""}${f.message ? `\n\nYou wrote:\n${f.message.replace(/^/gm, "> ")}` : ""}`;
  return { subject: reply.subject, html, text };
}
