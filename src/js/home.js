// Home page: the full list of tracks + a map you can browse.
//
// - The list always contains every track that matches the search and filters.
// - The map draws the tracks inside the current view, up to `mapMaxTracks` (50) lines,
//   nearest to the centre first. Start points of all matching tracks are shown,
//   grouped into numbered pins when they are close together on screen.
// - Searching a place (Nominatim, on request only) moves the map there and sorts the
//   list by distance from that place.
import { boot, t, el, fmtKm, fmtNum, fmtDate, loadJSON, trackUrl, gpxUrl, makeMap, wireStyleSwitch, trackLine, divMarker, onLangChange, icon, lang, COLORS } from './common.js';
import { sparkline } from './profile.js';
import { haversine } from './lib/stats.js';

boot();

const PAGE = 10; // cards shown at first, and added by each "show more"
const state = { site: null, tracks: [], filter: 'all', query: '', selected: null, listLimit: PAGE, place: null, placeAlts: [] };
const cardsEl = document.getElementById('cards');
const selectedEl = document.getElementById('selected');
const mapBox = document.getElementById('home-map');
const qEl = document.getElementById('q');
const placeBox = document.getElementById('place-box');
const narrow = window.matchMedia('(max-width: 900px)');
let M = null;            // { map, layers }
let selLayer = null;     // selected track line
let linesLayer = null;   // other tracks drawn in the current view
let startLayer = null;   // start points / groups
let placeLayer = null;   // marker of the searched place
let homeBounds = null;

// One colour per track (the selected one is always drawn in the accent orange).
const PALETTE = ['#1F4E79', '#6D28D9', '#0F766E', '#BE185D', '#4D7C0F', '#334155', '#0369A1', '#9F1239'];
const colorOf = (slug) => PALETTE[Math.max(0, state.tracks.findIndex((x) => x.slug === slug)) % PALETTE.length];
const mapCap = () => state.site?.mapMaxTracks ?? 50;

const FILTERS = {
  all: () => true,
  short: (tr) => tr.stats.distance < 25000,
  mid: (tr) => tr.stats.distance >= 25000 && tr.stats.distance <= 60000,
  ultra: (tr) => tr.stats.distance > 60000 || tr.tags.some((x) => x.toLowerCase() === 'ultra'),
};

// Shortest distance (km) from a point to a track's simplified line.
function distanceKm(p, tr) {
  let best = Infinity;
  for (const [lat, lon] of tr.line) {
    const d = haversine(p, { lat, lon });
    if (d < best) best = d;
  }
  return best / 1000;
}

// Every track matching the name search and distance filter. Sorted by distance when a place is set.
function visible() {
  const q = state.query.trim().toLowerCase();
  const list = state.tracks.filter((tr) => FILTERS[state.filter](tr) &&
    (!q || [tr.name, tr.author, ...tr.tags].some((s) => (s || '').toLowerCase().includes(q))));
  if (state.place) {
    for (const tr of list) tr._dist = distanceKm(state.place, tr);
    list.sort((a, b) => a._dist - b._dist);
  }
  return list;
}

// ---------- list ----------
function renderCount() {
  const n = state.tracks.length;
  const date = fmtDate(state.tracks[0]?.added);
  document.getElementById('home-count').textContent =
    n === 0 ? t('homeCountNone') : n === 1 ? t('homeCountOne', { date }) : t('homeCount', { n, date });
}

function card(tr) {
  const s = tr.stats;
  const isSel = state.selected === tr.slug;
  const color = isSel ? COLORS.accent : colorOf(tr.slug);
  const meta = [tr.author ? t('byAuthor', { author: tr.author }) : null, tr.added ? t('addedOn', { date: fmtDate(tr.added) }) : null].filter(Boolean).join(' · ');
  const body = [
    el('span', { class: 'card-top' },
      el('span', { class: 'card-name' }, el('span', { class: 'swatch', style: { background: color } }), tr.name),
      state.place
        ? el('span', { class: 'dist-badge', text: t('distAway', { km: fmtNum(tr._dist, tr._dist < 10 ? 1 : 0) }) })
        : el('span', { class: 'card-meta', text: s.loop ? t('loop') : t('p2p') })),
    tr.spark ? sparkline(tr.spark, color) : null,
    el('span', { class: 'card-stats' },
      el('span', {}, el('strong', { text: fmtKm(s.distance) }), ' ', el('span', { class: 'muted', text: 'km' })),
      el('span', {}, el('strong', { text: '+' + fmtNum(s.gain) }), ' ', el('span', { class: 'muted', text: 'm' })),
      el('span', {}, el('strong', { text: fmtNum(s.maxEle) }), ' ', el('span', { class: 'muted', text: t('maxShort') }))),
    el('span', { class: 'card-meta', text: meta }),
  ];
  // On phones a tap opens the track page directly.
  const node = narrow.matches
    ? el('a', { class: 'card', href: trackUrl(tr.slug) }, body)
    : el('button', { type: 'button', class: 'card', 'aria-pressed': String(isSel), onclick: () => select(tr.slug, { fit: true }) }, body);
  return el('li', {}, node);
}

function renderList(focusFrom = null) {
  const list = visible();
  // Make sure a track selected on the map is in the visible part of the list.
  const selIdx = list.findIndex((x) => x.slug === state.selected);
  if (selIdx >= state.listLimit) state.listLimit = Math.ceil((selIdx + 1) / PAGE) * PAGE;
  const shown = list.slice(0, state.listLimit);
  cardsEl.replaceChildren(...(list.length ? shown.map(card) : [el('li', { class: 'empty', text: state.tracks.length ? t('noResults') : t('homeCountNone') })]));
  const left = list.length - shown.length;
  document.getElementById('more-box').replaceChildren(...(left > 0 ? [el('button', {
    type: 'button', class: 'btn more-btn',
    onclick: () => { const from = state.listLimit; state.listLimit += PAGE; renderList(from); },
  }, t('showMore', { n: left }))] : []));
  document.getElementById('to-list-label').textContent = t('toList', { n: list.length });
  if (focusFrom != null) cardsEl.children[focusFrom]?.querySelector('.card')?.focus();
}

// ---------- place search (Nominatim: on request only, cached, max 1 request/second) ----------
const geoCache = new Map();
let lastGeo = 0;

async function geocode(q) {
  const key = `${lang}:${q.toLowerCase()}`;
  if (geoCache.has(key)) return geoCache.get(key);
  try { const c = sessionStorage.getItem('geo:' + key); if (c) { const v = JSON.parse(c); geoCache.set(key, v); return v; } } catch { /* storage off */ }
  const wait = 1100 - (Date.now() - lastGeo);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastGeo = Date.now();
  const h = state.site.home;
  const span = 1.2; // degrees around the home area, used only to prefer nearby results
  const url = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
    q, format: 'jsonv2', limit: '5', countrycodes: 'it,at,ch', 'accept-language': lang,
    viewbox: [h.lon - span, h.lat + span, h.lon + span, h.lat - span].join(','), bounded: '0',
  });
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(String(res.status));
  const out = (await res.json()).map((r) => ({
    name: String(r.name || r.display_name || '').slice(0, 80),
    detail: String(r.display_name || '').split(',').slice(1, 3).join(',').trim().slice(0, 80),
    lat: Number(r.lat), lon: Number(r.lon),
  })).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon) && r.name);
  geoCache.set(key, out);
  try { sessionStorage.setItem('geo:' + key, JSON.stringify(out)); } catch { /* fine */ }
  return out;
}

const placeEnabled = () => state.site?.placeSearch !== false;

function renderPlaceBox(message = null) {
  const q = qEl.value.trim();
  const parts = [];
  if (state.place) {
    parts.push(el('div', { class: 'place-chip' },
      icon('pin', 16),
      el('span', {}, t('placeNear', { place: state.place.name }), state.place.detail ? el('span', { class: 'muted', text: ' · ' + state.place.detail }) : null),
      el('button', { type: 'button', 'aria-label': t('placeClear'), title: t('placeClear'), onclick: clearPlace }, icon('x', 16))));
    if (state.placeAlts.length) {
      parts.push(el('p', { class: 'place-alts' }, t('placeOthers'), ' ',
        state.placeAlts.flatMap((alt, i) => [i ? ' · ' : '', el('button', { type: 'button', class: 'linklike', onclick: () => setPlace(alt, state.placeAlts.filter((x) => x !== alt).concat([state.place])) }, alt.name + (alt.detail ? ` (${alt.detail.split(',')[0]})` : ''))])));
    }
    parts.push(el('p', { class: 'fineprint', text: t('placeAttribution') }));
  } else if (q && placeEnabled()) {
    parts.push(el('button', { type: 'button', class: 'btn place-btn', onclick: () => searchPlace(q) }, icon('pin', 16), t('placeSearchBtn', { q })));
  }
  if (message) parts.push(el('p', { class: 'alert alert-error', role: 'alert', text: message }));
  placeBox.replaceChildren(...parts);
}

async function searchPlace(q) {
  if (!placeEnabled() || !q) return;
  placeBox.replaceChildren(el('p', { class: 'fineprint', role: 'status', text: t('placeSearching') }));
  let results;
  try { results = await geocode(q); } catch { return renderPlaceBox(t('placeError')); }
  if (!results.length) return renderPlaceBox(t('placeNotFound', { q }));
  setPlace(results[0], results.slice(1, 4));
}

function setPlace(place, alts = []) {
  state.place = place;
  state.placeAlts = alts;
  state.query = '';
  qEl.value = '';
  state.listLimit = PAGE;
  renderPlaceBox();
  placeLayer?.remove();
  placeLayer = divMarker([place.lat, place.lon], 'place-pin', '', { size: [22, 22], anchor: [11, 22], title: place.name, z: 900 }).addTo(M.map);
  M.map.setView([place.lat, place.lon], 12);
  refresh();
  cardsEl.scrollTop = 0;
}

function clearPlace() {
  state.place = null;
  state.placeAlts = [];
  placeLayer?.remove();
  placeLayer = null;
  state.listLimit = PAGE;
  renderPlaceBox();
  refresh();
  qEl.focus();
}

// ---------- map ----------
function circleBounds(h) {
  const dLat = h.radiusKm / 111.32;
  const dLon = h.radiusKm / (111.32 * Math.cos((h.lat * Math.PI) / 180));
  return window.L.latLngBounds([h.lat - dLat, h.lon - dLon], [h.lat + dLat, h.lon + dLon]);
}

function initMap() {
  const L = window.L;
  const h = state.site.home;
  M = makeMap(document.getElementById('map'));
  wireStyleSwitch(document.querySelector('.map-style'), M);
  homeBounds = circleBounds(h);
  M.map.fitBounds(homeBounds, { padding: [20, 20] });
  L.circle([h.lat, h.lon], { radius: h.radiusKm * 1000, color: COLORS.ink, weight: 1.5, opacity: 0.55, dashArray: '7 5', fill: false, interactive: false }).addTo(M.map);
  divMarker([h.lat, h.lon], 'home-pin', '', { size: [14, 14], anchor: [7, 7] }).addTo(M.map);
  L.marker([h.lat, h.lon], { icon: L.divIcon({ html: el('span', { class: 'home-label', text: h.name }), className: '', iconSize: null, iconAnchor: [-12, 12] }), interactive: false, keyboard: false }).addTo(M.map);

  const reset = el('button', { type: 'button', class: 'map-panel map-reset', 'aria-label': t('resetView', { place: h.name }), title: t('resetView', { place: h.name }), onclick: () => M.map.fitBounds(homeBounds, { padding: [20, 20] }) }, icon('fit', 18));
  reset.style.top = '112px';
  mapBox.append(reset);
  onLangChange(() => { reset.setAttribute('aria-label', t('resetView', { place: h.name })); reset.title = t('resetView', { place: h.name }); });

  // Browsing: redraw what's in view after every pan or zoom.
  let timer = null;
  M.map.on('moveend', () => { clearTimeout(timer); timer = setTimeout(drawMap, 80); });
}

const boundsOf = (tr) => window.L.latLngBounds([tr.bbox[0], tr.bbox[1]], [tr.bbox[2], tr.bbox[3]]);

// Tracks drawn as lines: those crossing the current view, nearest to the centre first, up to the cap.
function linesInView(list) {
  const view = M.map.getBounds();
  const c = M.map.getCenter();
  const centre = { lat: c.lat, lon: c.lng };
  const inView = list.filter((tr) => view.intersects(boundsOf(tr)));
  inView.forEach((tr) => { tr._c = haversine(centre, { lat: (tr.bbox[0] + tr.bbox[2]) / 2, lon: (tr.bbox[1] + tr.bbox[3]) / 2 }); });
  inView.sort((a, b) => (b.slug === state.selected) - (a.slug === state.selected) || a._c - b._c);
  return { drawn: inView.slice(0, mapCap()), total: inView.length };
}

// Group start points that are within ~40 px of each other at the current zoom.
function groupStarts(list) {
  const groups = [];
  for (const tr of list) {
    const pt = M.map.latLngToContainerPoint(tr.start);
    const g = groups.find((x) => x.pt.distanceTo(pt) < 40);
    if (g) g.tracks.push(tr); else groups.push({ pt, at: tr.start, tracks: [tr] });
  }
  return groups;
}

function drawStarts(list) {
  const L = window.L;
  startLayer?.remove();
  startLayer = L.layerGroup();
  const view = M.map.getBounds().pad(0.2);
  for (const g of groupStarts(list.filter((tr) => view.contains(tr.start)))) {
    const hasSel = g.tracks.some((x) => x.slug === state.selected);
    const n = g.tracks.length;
    if (n === 1) {
      const tr = g.tracks[0];
      L.marker(g.at, {
        icon: L.divIcon({ html: el('div', { class: 'start-dot', style: { background: hasSel ? COLORS.accent : colorOf(tr.slug) } }), className: '', iconSize: [18, 18], iconAnchor: [9, 9] }),
        keyboard: true, title: t('startsHereOne', { name: tr.name }), riseOnHover: true, zIndexOffset: hasSel ? 600 : 400,
      }).on('click', () => select(tr.slug)).addTo(startLayer);
      continue;
    }
    const b = L.latLngBounds(g.tracks.map((x) => x.start));
    const sameSpot = M.map.distance(b.getSouthWest(), b.getNorthEast()) < 300 || M.map.getZoom() >= M.map.getMaxZoom() - 1;
    const label = sameSpot ? t('startsHere', { n }) : t('clusterLabel', { n });
    const m = divMarker(g.at, 'start-pin' + (hasSel ? ' is-selected' : ''), String(n), { size: [36, 36], anchor: [18, 18], interactive: true, keyboard: true, title: label, z: 500 });
    if (sameSpot) {
      const items = el('ul', { class: 'popup-list' }, g.tracks.map((tr) =>
        el('li', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); M.map.closePopup(); select(tr.slug, { fit: true }); } }, `${tr.name} · ${fmtKm(tr.stats.distance)} km`))));
      m.bindPopup(el('div', {}, el('strong', { text: label }), items));
    } else {
      m.on('click', () => M.map.fitBounds(b, { padding: [60, 60], maxZoom: 15 }));
    }
    m.addTo(startLayer);
  }
  startLayer.addTo(M.map);
}

function drawLines(drawn) {
  const L = window.L;
  linesLayer?.remove();
  const layers = [];
  for (const tr of drawn) {
    if (tr.slug === state.selected) continue;
    layers.push(L.polyline(tr.line, { color: '#FFFFFF', weight: 5, opacity: 0.6, interactive: false }));
    layers.push(L.polyline(tr.line, { color: colorOf(tr.slug), weight: 2.5, opacity: 0.9, lineJoin: 'round' })
      .on('click', () => select(tr.slug))
      .bindTooltip(el('span', { text: `${tr.name} · ${fmtKm(tr.stats.distance)} km` }), { sticky: true }));
  }
  linesLayer = L.layerGroup(layers).addTo(M.map);
  selLayer?.eachLayer((l) => l.bringToFront());
}

function renderMapCount(drawn, total) {
  const box = document.getElementById('map-count');
  box.textContent = total > drawn.length
    ? t('mapCapped', { n: total, cap: drawn.length })
    : total === 0 ? t('mapInViewNone') : total === 1 ? t('mapInViewOne') : t('mapInView', { n: total });
  box.classList.toggle('is-capped', total > drawn.length);
}

function drawMap() {
  if (!M) return;
  const list = visible();
  const { drawn, total } = linesInView(list);
  drawLines(drawn);
  drawStarts(list);
  renderMapCount(drawn, total);
}

function drawSelected(fit) {
  selLayer?.remove();
  selLayer = null;
  const tr = state.tracks.find((x) => x.slug === state.selected);
  mapBox.classList.toggle('has-selection', !!tr);
  if (!tr) { selectedEl.hidden = true; return; }
  selLayer = trackLine(tr.line).addTo(M.map);
  if (fit) M.map.fitBounds(boundsOf(tr), { padding: [40, 40], paddingBottomRight: [40, 200] });
  renderPanel(tr);
}

function renderPanel(tr) {
  const s = tr.stats;
  selectedEl.replaceChildren(...[
    el('div', { class: 'sel-info' },
      el('span', { class: 'label-caps', style: { color: COLORS.accent }, text: t('selected') }),
      el('span', { class: 'display sel-name', text: tr.name }),
      el('span', { class: 'sel-stats' }, el('span', { text: `${fmtKm(s.distance)} km` }), el('span', { text: `+${fmtNum(s.gain)} m` }), el('span', { text: `−${fmtNum(s.loss)} m` }))),
    tr.spark ? el('div', { class: 'sel-prof' },
      sparkline(tr.spark, COLORS.accent, { w: 400, h: 64 }),
      el('div', { class: 'sel-range' }, el('span', { text: '0 km' }), el('span', { text: `${fmtNum(s.minEle)} – ${fmtNum(s.maxEle)} m` }), el('span', { text: `${fmtKm(s.distance, 0)} km` }))) : null,
    el('div', { class: 'sel-actions' },
      el('a', { class: 'btn btn-primary', href: trackUrl(tr.slug), text: t('openTrack') }),
      el('a', { class: 'btn', href: gpxUrl(tr.slug), download: tr.slug + '.gpx', text: t('download') })),
    el('button', { type: 'button', class: 'sel-close', 'aria-label': t('deselect'), onclick: () => select(null) }, icon('x', 18)),
  ].filter(Boolean));
  selectedEl.hidden = false;
}

function select(slug, { fit = false } = {}) {
  state.selected = slug;
  renderList();
  cardsEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
  drawSelected(fit);
  drawMap();
}

function refresh() {
  renderCount();
  renderList();
  if (M) { drawSelected(false); drawMap(); }
}

// ---------- controls ----------
qEl.addEventListener('input', (e) => { state.query = e.target.value; state.listLimit = PAGE; renderPlaceBox(); refresh(); });
qEl.addEventListener('keydown', (e) => {
  // Enter: if no track name matches, look the text up as a place.
  if (e.key === 'Enter' && qEl.value.trim() && !visible().length) { e.preventDefault(); searchPlace(qEl.value.trim()); }
});
document.querySelectorAll('.filters button').forEach((b) => b.addEventListener('click', () => {
  state.filter = b.dataset.filter;
  state.listLimit = PAGE;
  document.querySelectorAll('.filters button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  refresh();
}));
narrow.addEventListener('change', renderList);
onLangChange(() => {
  refresh();
  renderPlaceBox();
  document.getElementById('legend-area').textContent = t('legendArea', { km: state.site.home.radiusKm, place: state.site.home.name });
});

// ---------- start ----------
(async function start() {
  try {
    [state.site, state.tracks] = await Promise.all([loadJSON('data/site.json'), loadJSON('data/index.json')]);
  } catch (e) {
    cardsEl.replaceChildren(el('li', { class: 'alert alert-error', text: t('loadError') }));
    return;
  }
  document.getElementById('legend-area').textContent = t('legendArea', { km: state.site.home.radiusKm, place: state.site.home.name });
  const init = () => {
    initMap();
    state.selected = narrow.matches ? null : state.tracks[0]?.slug ?? null;
    refresh();
  };
  if (window.L) init(); else window.addEventListener('load', init, { once: true });
})();
