import { alertDb, SITE } from "@/lib/alerts";

export const dynamic = "force-dynamic";

const page = (title: string, body: string) =>
  new Response(
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:#101727;color:#FFF5DF;font-family:Arial,Helvetica,sans-serif"><div style="max-width:520px;margin:0 auto;padding:40px 22px">
<div style="font-weight:900;font-style:italic;color:#FF7800">/// NO MORE POTHOLES</div><h1 style="font-size:26px">${title}</h1>${body}
<p><a style="color:#CE8AFF" href="${SITE}">Back to the map</a></p></div></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );

async function handle(req: Request) {
  const url = new URL(req.url);
  const t = url.searchParams.get("t") || "";
  const db = alertDb();
  const k = url.searchParams.get("k") || "";
  if (url.searchParams.get("all") === "1" && /^[\w-]{20,40}$/.test(k)) {
    const person = await db.person(k);
    const n = person ? await db.unsubscribeAll(person.email) : 0;
    return page("All updates stopped.", `<p>You won't get any more emails from us (${n} pothole${n === 1 ? "" : "s"}).</p>`);
  }
  const sub = /^[\w-]{20,40}$/.test(t) ? await db.unsubscribe(t) : null;
  if (!sub) return page("You're already unsubscribed.", "<p>Nothing to stop here.</p>");
  const person = await db.personByEmail(sub.email);
  return page(
    "Updates stopped for that pothole.",
    person
      ? `<p>Following others too? <a style="color:#CE8AFF" href="${SITE}/api/alerts/unsubscribe?all=1&k=${person.key}">Stop all emails</a>.</p>`
      : "",
  );
}
export const GET = handle;
export const POST = handle; // one-click unsubscribe from mail apps
