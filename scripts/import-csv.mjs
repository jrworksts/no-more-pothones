// Bulk-load existing potholes (e.g. from a city public-records response) into the app.
// Usage: node scripts/import-csv.mjs potholes.csv [https://your-site]
// CSV header must include: lat,lng   Optional: street,nickname,description,severity
// Each row is posted through the public API, so duplicates within 15 m are skipped.
import { readFileSync } from "fs";

const [file, base = "http://localhost:3000"] = process.argv.slice(2);
if (!file) {
  console.error("Usage: node scripts/import-csv.mjs potholes.csv [base-url]");
  process.exit(1);
}

function parse(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const [header, ...rows] = parse(readFileSync(file, "utf8"));
const col = Object.fromEntries(header.map((h, i) => [h.trim().toLowerCase(), i]));
if (col.lat === undefined || col.lng === undefined) throw new Error("CSV needs lat and lng columns");

let ok = 0, dup = 0, bad = 0;
for (const r of rows) {
  const fd = new FormData();
  for (const k of ["lat", "lng", "street", "nickname", "description", "severity"]) {
    if (col[k] !== undefined && r[col[k]] !== undefined) fd.set(k, r[col[k]].trim());
  }
  const res = await fetch(`${base}/api/potholes`, { method: "POST", body: fd });
  if (res.status === 201) ok++;
  else if (res.status === 409) dup++;
  else { bad++; console.warn("Skipped row:", r.join(","), (await res.json()).error); }
}
console.log(`Imported ${ok}, skipped ${dup} duplicates, ${bad} errors.`);
