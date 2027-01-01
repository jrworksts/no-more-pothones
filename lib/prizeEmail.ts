import type { PRIZE } from "./prize";

/* The email a winner gets the moment they claim: their code, how it works, and where to use it.
 * Tables and inline styles, because mail apps ignore most CSS. */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function prizeEmail(prize: typeof PRIZE, code: string, name: string, place: number | null, site: string) {
  const hi = `Nice work${name ? `, ${name}` : ""}!`;
  const did = `You finished the No More Potholes starter missions${place ? ` and you're Founding Scout #${place} of ${prize.limit}` : ""}.`;
  const how = `Show this code at The Exchange to get ${prize.terms}.`;
  const subject = `Your ${prize.name}: ${code}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"></head>
<body style="margin:0;padding:0;background:#101727">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#101727"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#18213A" style="max-width:560px;font-family:Arial,Helvetica,sans-serif;color:#FFF5DF;border:1px solid #2F3950;border-radius:12px">
<tr><td style="padding:26px 22px;text-align:center">
<div style="font-size:26px;font-weight:bold;color:#FFC940;padding-bottom:8px">${esc(hi)}</div>
<div style="font-size:16px;line-height:1.5;padding-bottom:18px">${esc(did)} Here's your ${esc(prize.name)}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="#101727" style="padding:20px 10px;border:2px dashed #FFC940;border-radius:8px;text-align:center;font-size:30px;font-weight:bold;letter-spacing:3px;color:#FFC940">${esc(code)}</td></tr></table>
<div style="font-size:16px;line-height:1.5;padding:18px 0">${esc(how)}</div>
<div style="font-size:15px;line-height:1.5;color:#C9C5B8">The Exchange<br>${esc(prize.address)}<br><a href="${esc(prize.url)}" style="color:#CE8AFF">${esc(prize.url.replace(/^https?:\/\/(www\.)?/, ""))}</a></div>
<div style="padding-top:22px"><a href="${esc(site)}" style="display:inline-block;padding:14px 22px;background:#FF7800;color:#1A0D00;font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px">Keep hunting potholes</a></div>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${hi} ${did}\n\nYour ${prize.name}: ${code}\n${how}\n\nThe Exchange\n${prize.address}\n${prize.url}\n\nKeep hunting potholes: ${site}`;
  return { subject, html, text };
}
