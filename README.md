# No More Potholes · Corpus Christi

**See it. Report it. Vote on it. Fix it.**

A live 3D map of Corpus Christi where anyone can drop a pin on a pothole, add photos, vote to get it fixed and confirm when it's repaired. The goal: turn the whole city green.

## What it does

- **3D city.** Flies in from the Gulf over the bay to downtown. Uses Google's photorealistic 3D city when a Google Maps key is set, otherwise free OpenStreetMap 3D buildings (OpenFreeMap).
- **Pins by status.** 🔴 reported · 🟠 community verified · 🟡 scheduled · 🟢 repaired. Funding and the city's 311 ticket are tracked separately from repair status.
- **City work-order sync.** Every 6 hours (and on demand from `/admin`) the server pulls pothole work orders from the City of Corpus Christi's public open-data Work Orders layer (ArcGIS, `services.arcgis.com/0J4ZNc4NaTguvRy0/.../OpenData/FeatureServer/8`). New ones appear on the map as "From city records"; resident reports within 30 m get the city's work order number attached automatically. The feed has no dates or status, so a city pothole's age is "at least" since it was first seen. An order that leaves the feed doesn't prove a repair, so its pothole becomes an **"Is it fixed?" mission**: a photo that passes the check, or 3 neighbors, turns it green; "still there" keeps it open. Set `CITY_SYNC=off` to disable, `CITY_SYNC_HOURS` to change the interval.
- **City tracking page (`/admin`).** MyCC311 has no public API, so an admin files each report by hand: copy the details, file in MyCC311, paste the ticket number. Tracks *filed*, *311 ticket closed*, and *actually fixed* separately, because a closed ticket isn't always a fixed pothole. Residents can also enter their own ticket number when reporting.
- **Needs a check.** New reports and open potholes nobody has confirmed in 14 days show up in a "Needs a check" layer.
- **Neighborhoods.** Each pothole is assigned to the nearest of 11 approximate Corpus Christi neighborhoods for the "Take back your neighborhood" board.
- **Before/after photos** and community vs. city-assessed severity.
- **Report a pothole.** Tap the map or use your location, add up to 4 photos (shrunk in the browser before upload), severity 1–10, an optional nickname and details. Reports within 15 m of an open pothole are flagged as likely duplicates.
- **Pothole pages.** Photos, votes, days unresolved, neighbor confirmations, vehicle damage reports, share link (`/?p=123`).
- **Community status.** 3 different devices saying "still there" makes a report *verified*; 3 saying "it's been fixed" turns it *green* (with a celebration).
- **Citywide scoreboard.** % of reported potholes fixed, filed with 311, median days to fix, neighborhood standings, most wanted, oldest unresolved, worst streets.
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
| `ADMIN_TOKEN` | Password for `/admin` (at least 12 characters). Without it the admin page is disabled. |

Admin status change:

```bash
curl -X PATCH https://YOUR-SITE/api/potholes/42 \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" \
  -d '{"ticketNumber":"12345","ticketStatus":"filed","status":"scheduled","funded":false,"proSeverity":7}'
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
| POST | `/api/potholes/:id/photos` | Add a photo (`kind=before\|after`) |
| GET | `/api/photos/:id` | Photo bytes |
| GET | `/api/stats` | Scoreboard |
| POST | `/api/feedback` | Feedback about the site: `{"kind": "love" \| "idea" \| "confused" \| "broken", "message", "email"?}`. Read it in `/admin`, where Reply emails a styled answer to players who left an address. Bug fixed (or a "Bug squashed!" reply) also pays the player a +100 XP bug bounty, once per note. |
| GET | `/api/bounty` | Bug bounties this device's player has earned |
| PATCH | `/api/potholes/:id` | Admin: `status`, `ticketStatus` (`not_filed\|filed\|closed`), `ticketNumber`, `funded`, `proSeverity` |

## Fixing a bug a player reported, or building their idea

Add a line to `SHIPPED_FIXES` in `lib/shippedFixes.ts` in the same pull request as the fix: the note's number, a few words from the note, and what was fixed in plain words. About three minutes after the deploy goes live, the player gets the bug bounty and the "Bug squashed!" email. For an idea, add `idea: true`: the player gets the "Your idea is live!" email, the same +100 XP and the Game Changer badge. The note's number can be left out if the quote is at least 40 characters and matches only one note. The pull request should show that wording, because nobody presses anything after the merge.

## Stack

Next.js 15 (App Router) · MapLibre GL · deck.gl (pins + Google 3D Tiles) · Postgres · OpenStreetMap Nominatim for address search.

## Not yet

- Automatic 311 submission (no public MyCC311 API yet; filing is manual from `/admin`).
- Sponsorships / Adopt-a-Pothole and fundraising, which wait on an authorized repair arrangement with the city.
- AI duplicate/severity checks and photo moderation.
