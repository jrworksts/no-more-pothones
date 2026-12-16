# No More Potholes · Corpus Christi

**See it. Report it. Vote on it. Fix it.**

A live 3D map of Corpus Christi where anyone can drop a pin on a pothole, add photos, vote to get it fixed and confirm when it's repaired. The goal: turn the whole city green.

## What it does

- **3D city.** Flies in from the Gulf over the bay to downtown. Uses Google's photorealistic 3D city when a Google Maps key is set, otherwise free OpenStreetMap 3D buildings (OpenFreeMap).
- **Pins by status.** 🔴 reported · 🟠 community verified · 🟡 scheduled · 🔵 funded · 🟢 repaired.
- **Report a pothole.** Tap the map or use your location, add up to 4 photos (shrunk in the browser before upload), severity 1–10, an optional nickname and details. Reports within 15 m of an open pothole are flagged as likely duplicates.
- **Pothole pages.** Photos, votes, days unresolved, neighbor confirmations, vehicle damage reports, share link (`/?p=123`).
- **Community status.** 3 different devices saying "still there" makes a report *verified*; 3 saying "it's been fixed" turns it *green* (with a celebration).
- **Citywide scoreboard.** % of the city green, totals, most wanted, oldest unresolved, worst streets.
- **No sign-in.** Each browser gets an anonymous id cookie, so votes and confirmations count once per device. Basic per-IP rate limits on writes.

## Run it locally

```bash
npm install
npm run dev        # http://localhost:3000
```

With no `DATABASE_URL`, data is stored in `./data/` (JSON + photo files). That's for development only.

## Configuration

Copy `.env.example` to `.env.local`.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Turns on the photorealistic 3D city. Enable **Map Tiles API** for the key and restrict it to your domain (it's visible in the browser). |
| `DATABASE_URL` | Postgres connection string. Tables are created automatically on first start. Photos are stored in the database. |
| `ADMIN_TOKEN` | Lets a city partner/admin set statuses the community can't (`scheduled`, `funded`). |

Admin status change:

```bash
curl -X PATCH https://YOUR-SITE/api/potholes/42 \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" \
  -d '{"status":"scheduled"}'
```

## Loading existing potholes

When the city's public-records response comes back, export it to CSV with at least `lat,lng` (optionally `street,nickname,description,severity`) and run:

```bash
node scripts/import-csv.mjs potholes.csv https://YOUR-SITE
```

## API

| Method | Path | |
| --- | --- | --- |
| GET | `/api/potholes` | All potholes (summary) |
| POST | `/api/potholes` | Create (multipart: `lat`, `lng`, `street`, `nickname`, `description`, `severity`, `photo`×4, `force=1` to skip duplicate check) |
| GET | `/api/potholes/:id` | Detail incl. photos and what this device has done |
| POST | `/api/potholes/:id/vote` | Toggle this device's vote |
| POST | `/api/potholes/:id/reports` | `{"kind": "still_there" \| "fixed" \| "damage"}` |
| POST | `/api/potholes/:id/photos` | Add a photo |
| GET | `/api/photos/:id` | Photo bytes |
| GET | `/api/stats` | Scoreboard |
| PATCH | `/api/potholes/:id` | Admin status change |

## Stack

Next.js 15 (App Router) · MapLibre GL · deck.gl (pins + Google 3D Tiles) · Postgres · OpenStreetMap Nominatim for address search.

## Not yet

- Sending reports to the city's 311 system (the app links residents to it).
- Sponsorships / Adopt-a-Pothole and fundraising, which wait on an authorized repair arrangement with the city.
- AI duplicate/severity checks and photo moderation.
