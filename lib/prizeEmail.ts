import type { PRIZE } from "./prize";

/* The email a winner gets the moment they claim: their code, how it works, and where to use it.
 * Tables and inline styles, because mail apps ignore most CSS.
 * The banner is public/art/mail/prize.jpg, 1120x480. */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function prizeEmail(prize: typeof PRIZE, code: string, name: string, place: number | null, site: string) {
  const hi = `Nice work${name ? `, ${name}` : ""}!`;
  // The banner already says "Nice work!".
  const won = `${name ? `${name}, you` : "You"} won a ${prize.name}!`;
  const did = `You finished the starter missions${place ? ` and you're Founding Scout #${place} of ${prize.limit}` : ""}.`;
  const how = `Show this code at The Exchange to get ${prize.terms}.`;
  const host = prize.url.replace(/^https?:\/\/(www\.)?/, "");
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`The Exchange, ${prize.address}`)}`;
  const subject = `🎁 Your ${prize.name}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>
<body style="margin:0;padding:0;background:#101727">
<div style="display:none;max-height:0;overflow:hidden">Your code is ${esc(code)}. ${esc(how)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#101727"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#18213A" style="max-width:560px;font-family:Arial,Helvetica,sans-serif;color:#FFF5DF;border:1px solid #2F3950;border-radius:12px;overflow:hidden">
<tr><td style="padding:0"><img src="${site}/art/mail/prize.jpg" width="560" alt="Nice work!" style="display:block;width:100%;height:auto;border:0;color:#FFC940;font-size:30px;font-weight:bold;font-style:italic;text-transform:uppercase"></td></tr>
<tr><td style="padding:26px 24px 0">
<div style="font-size:22px;font-weight:bold;line-height:1.3;color:#FFC940;padding-bottom:8px">${esc(won)}</div>
<div style="font-size:16px;line-height:1.5;padding-bottom:20px">${esc(did)} Here's your code:</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#101727" style="padding:22px 10px;border:2px dashed #FFC940;border-radius:8px;font-size:30px;line-height:1.2;font-weight:bold;letter-spacing:3px;color:#FFC940">${esc(code)}</td></tr></table>
<div style="font-size:17px;line-height:1.5;padding:20px 0 22px">${esc(how)}</div>
</td></tr>
<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:18px 0;border-top:1px solid #2F3950;border-bottom:1px solid #2F3950;font-size:15px;line-height:1.6;color:#C9C5B8">
<b style="font-size:16px;color:#FFF5DF">The Exchange</b><br><a href="${esc(map)}" style="color:#C9C5B8">${esc(prize.address)}</a><br><a href="${esc(prize.url)}" style="color:#CE8AFF">${esc(host)}</a>
</td></tr></table></td></tr>
<tr><td align="center" style="padding:24px"><a href="${esc(site)}" style="display:inline-block;padding:14px 24px;background:#FF7800;color:#1A0D00;font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px">Keep hunting potholes</a></td></tr>
</table>
<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#A9A79F;padding:16px">Making Corpus Christi the first pothole-free city in America.</div>
</td></tr></table></body></html>`;
  const text = `${hi} ${did}\n\nYour ${prize.name}: ${code}\n${how}\n\nThe Exchange\n${prize.address}\n${prize.url}\n\nKeep hunting potholes: ${site}`;
  return { subject, html, text };
}
