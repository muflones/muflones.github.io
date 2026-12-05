# Changelog

Changes to how the site works. Newest first. Track additions and removals are logged in [TRACCE.md](TRACCE.md).

## 1.7.0 — 2026-12-05

### Added
- **Race calendar** at `/gare/` ("Gare" in the menu), from `gare/calendario.csv`. One list grouped by month, with search, filters by area and distance, and a link to each race's website. Past races are hidden automatically; races with a provisional date are marked "Da confermare".
- **"Proponi una gara"** button: opens an email to `adminEmail` with a template (name, date, place, distances, website).
- The build turns the CSV file into `data/gare.json` and checks dates and links (a date it can't read stops the deploy, like a bad track).

### Changed
- On phones the menu stays visible (Percorsi · Gare); on very narrow screens the logo shows without the name.

## 1.6.0 — 2026-11-09

### Added
- **Place search.** Type a place in the search box and press Enter (or the "Cerca … come luogo" button): the map moves there and the list is sorted by distance from it, with "a 2,3 km" on every card. A pin marks the place; the × removes it. Places are looked up with Nominatim (OpenStreetMap) only when asked, at most once per second, and cached in the browser. It can be turned off with `placeSearch: false` in `config.json`.
- **Browsable map.** The map now draws the tracks inside the area you are looking at, up to `mapMaxTracks` (now 50), nearest to the centre first, and updates as you pan or zoom. A counter on the map says how many tracks are in the area and when to zoom in to see them all.
- Start points of all matching tracks are shown; when they are close together on screen they merge into a numbered pin that zooms in when clicked.

### Changed
- The list always contains every track matching the search and filters (still shown 10 at a time with "Mostra altre"); it no longer depends on what the map shows.

## 1.5.0 — 2026-10-13

### Added
- Visitor statistics with Cloudflare Web Analytics (free, anonymous, no cookies). The beacon is added to every page by the build when `analytics.cloudflareToken` is set in `config.json`; leave it empty to turn analytics off.
- A line in the footer (and under the home list) telling visitors that visits are counted anonymously.

### Changed
- Content-Security-Policy now also allows Cloudflare's analytics script and endpoint.

## 1.4.0 — 2026-10-13

### Changed
- Home page on phones: the map comes first, at about half the screen height, so there is always page to scroll past it. A "Vai all’elenco delle tracce" button below the map jumps to the list.
- On touch screens one finger scrolls the page and two fingers move the map (a hint appears if you try with one finger). Applies to every map on the site.
- The track list shows 10 tracks, with a "Mostra altre / Show more" button that adds 10 at a time. Search and filters start again from 10; a track picked on the map is always shown in the list.

## 1.3.0 — 2026-10-13

### Changed
- The site now lists only club and personal routes. Tracks of organised races were removed (see TRACCE.md).
- Author "Gabriele" is now shown as "Gabriele Zeni".

### Added
- `CHANGELOG.md` (this file) for changes to the site, and `TRACCE.md` for tracks added or removed.

## 1.2.0 — 2026-09-30

### Changed
- "Proponi una traccia" page: the member previews the GPX in the browser (map, stats, elevation profile), then emails it to the admin address in `config.json`. Buttons to copy the address and open a pre-filled email. Nothing is uploaded.
- The page can download a **cleaned copy** of the GPX (no timestamps, heart rate or device data), already named for the site.

### Fixed
- Elevation profile: km labels now use even steps (1, 2, 5, 10 km…).

## 1.1.0 — 2026-09-30

### Added
- Home map shows all listed tracks at once, each in its own colour (selected track in orange). Up to `mapMaxTracks` tracks (20) are drawn; search and filters choose which.
- Single start points are coloured dots; shared starts show a numbered pin.

### Changed
- Strict track check: any GPX with timestamps, sensor/device data or an email address fails the build and the pull-request check.
- README: steps for a branch ruleset that makes the check mandatory.

## 1.0.0 — 2026-09-30

### Added
- First version of the site at https://muflones.github.io, Italian and English.
- Home page: track list with search and distance filters, map centred on Levico Terme (40 km).
- Track pages: distance, elevation gain/loss, highest/lowest point, effort km, climbs, gradient breakdown, interactive elevation profile linked to the map, GPX download.
- Submit page with in-browser preview.
- Build script (no dependencies) that validates tracks and writes a cleaned GPX for download; GitHub Actions to publish the site and to check pull requests.
