// Race calendar page, from data/gare.json (built from gare/calendario.csv). Past races are hidden by default,
// using today's date in the visitor's browser, so the page never needs updating for that.
import { boot, t, el, fmtNum, loadJSON, onLangChange, icon, lang } from './common.js';

boot();

const NEAR = ['tn', 'bz', 'veneto', 'lombardia'];
const state = { races: [], area: 'all', dist: 'all', query: '', past: false };
const box = document.getElementById('races');
const countEl = document.getElementById('count');
const today = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time

const locale = () => (lang === 'it' ? 'it-IT' : 'en-GB');
const dateOf = (iso) => new Date(iso.length === 7 ? iso + '-01T12:00:00' : iso + 'T12:00:00');
const fmt = (iso, opts) => new Intl.DateTimeFormat(locale(), opts).format(dateOf(iso));
const lastDay = (r) => r.end || r.start;

const AREAS = {
  all: () => true,
  near: (r) => NEAR.includes(r.region),
  italia: (r) => r.region === 'italia',
  estero: (r) => r.region === 'estero',
};
const kms = (r) => r.distances.map((d) => d.km).filter((x) => x != null);
const DISTS = {
  all: () => true,
  short: (r) => kms(r).some((k) => k < 25),
  mid: (r) => kms(r).some((k) => k >= 25 && k <= 60),
  ultra: (r) => kms(r).some((k) => k > 60),
};

// A race is past when its last day is before today. Races with only a month or a year
// stay visible until that month or year is over.
function isPast(r) {
  const d = lastDay(r);
  if (r.precision === 'year' && !r.end) return d < today.slice(0, 4);
  if (r.precision === 'month' && !r.end) return d < today.slice(0, 7);
  return d < today;
}

function visible() {
  const q = state.query.trim().toLowerCase();
  return state.races.filter((r) => (state.past || !isPast(r)) && AREAS[state.area](r) && DISTS[state.dist](r) &&
    (!q || [r.name, r.location, r.notes].some((s) => (s || '').toLowerCase().includes(q))));
}

// ---------- one race ----------
// "21.1" → "21,1 km"; "75-85" → "75-85 km"; "Half marathon" stays as written.
const distLabel = (d) => (/^[\d.,]+$/.test(d.label) && d.km != null ? `${fmtNum(d.km, d.km % 1 ? 1 : 0)} km`
  : /\d/.test(d.label) && !/km|marat/i.test(d.label) ? `${d.label} km` : d.label);

function dateBox(r) {
  if (r.precision === 'year') return el('div', { class: 'race-date is-tbd' }, el('span', { class: 'race-day', text: '?' }), el('span', { class: 'race-mon', text: r.start }));
  if (r.precision === 'month') return el('div', { class: 'race-date is-tbd' }, el('span', { class: 'race-day', text: '?' }), el('span', { class: 'race-mon', text: fmt(r.start, { month: 'short' }) }));
  const s = dateOf(r.start), e = r.end ? dateOf(r.end) : null;
  let day = String(s.getDate());
  let mon = fmt(r.start, { month: 'short' });
  if (e) {
    day += '–' + e.getDate();
    if (e.getMonth() !== s.getMonth()) mon += '–' + fmt(r.end, { month: 'short' });
  }
  return el('div', { class: 'race-date' + (r.tentative ? ' is-tbd' : '') }, el('span', { class: 'race-day', text: day }), el('span', { class: 'race-mon', text: mon }));
}

function longDate(r) {
  if (r.precision === 'year') return t('dateTbdYear', { y: r.start });
  if (r.precision === 'month') return t('dateTbdMonth', { m: fmt(r.start, { month: 'long', year: 'numeric' }) });
  const opts = { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' };
  if (!r.end) return fmt(r.start, opts);
  const { year, ...noYear } = opts; // "sab 16 – dom 17 gennaio 2027", year shown once
  return `${fmt(r.start, r.start.slice(0, 4) === r.end.slice(0, 4) ? noYear : opts)} – ${fmt(r.end, opts)}`;
}

function raceCard(r) {
  const badges = [
    el('span', { class: 'chip chip-region', text: t('region_' + r.region) }),
    r.tentative && el('span', { class: 'chip chip-warn', text: t('tbd') }),
    r.nonCompetitive && el('span', { class: 'chip', text: t('nonComp') }),
    isPast(r) && el('span', { class: 'chip', text: t('past') }),
  ];
  const dists = r.distances.length
    ? el('ul', { class: 'race-dists', 'aria-label': t('racesDistance') }, r.distances.map((d) => el('li', { text: distLabel(d) })))
    : el('p', { class: 'help', text: t('distTbd') });
  return el('li', { class: 'race' + (isPast(r) ? ' is-past' : '') },
    dateBox(r),
    el('div', { class: 'race-body' },
      el('h3', { class: 'race-name', text: r.name }),
      el('p', { class: 'race-when', text: longDate(r) }),
      el('p', { class: 'race-where' }, icon('pin', 14), el('span', { text: r.location || t('placeTbd') })),
      el('div', { class: 'race-badges' }, badges),
      dists,
      r.notes && el('p', { class: 'race-notes', text: r.notes }),
    ),
    r.url
      ? el('a', { class: 'btn race-link', href: r.url, target: '_blank', rel: 'noopener', 'aria-label': t('siteOf', { name: r.name }) }, icon('link'), el('span', { text: t('site') }))
      : el('span', { class: 'race-link help', text: t('noSite') }),
  );
}

// ---------- list, grouped by month ----------
function render() {
  const list = visible();
  const all = state.races.filter((r) => state.past || !isPast(r)).length;
  countEl.textContent = list.length === all ? t('racesCount', { n: list.length }) : t('racesCountOf', { n: list.length, all });
  box.replaceChildren();
  if (!list.length) { box.append(el('p', { class: 'empty', text: t('racesNone') })); return; }

  // Dated races by month; races with only a year go at the end of that year.
  const groups = new Map();
  for (const r of list) {
    const key = r.precision === 'year' ? r.start + '-99' : r.start.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const key of [...groups.keys()].sort()) {
    const title = key.endsWith('-99') ? t('dateTbdYear', { y: key.slice(0, 4) }) : fmt(key, { month: 'long', year: 'numeric' });
    box.append(el('section', { class: 'race-month' },
      el('h2', { class: 'display', text: title }),
      el('ul', { class: 'race-list' }, groups.get(key).map(raceCard))));
  }
}

// ---------- controls ----------
function wireGroup(id, attr, key) {
  const g = typeof id === 'string' ? document.getElementById(id) : id;
  g.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state[key] = b.dataset[attr];
    g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }));
}
wireGroup('area', 'area', 'area');
wireGroup('dist', 'dist', 'dist');
document.getElementById('q').addEventListener('input', (e) => { state.query = e.target.value; render(); });
document.getElementById('past').addEventListener('change', (e) => { state.past = e.target.checked; render(); });

// "Proponi una gara": an email to the club address, with a template to fill in.
const submit = document.getElementById('submit-race');
const adminEmail = submit.getAttribute('href').replace(/^mailto:/, '');
function wireSubmit() {
  if (!adminEmail) { submit.hidden = true; return; }
  const q = new URLSearchParams({ subject: t('raceMailSubject'), body: t('raceMailBody') }).toString().replace(/\+/g, '%20');
  submit.setAttribute('href', `mailto:${adminEmail}?${q}`);
}
wireSubmit();
onLangChange(() => { wireSubmit(); render(); });

try {
  state.races = await loadJSON('data/gare.json');
  render();
} catch {
  box.replaceChildren(el('p', { class: 'empty', text: t('racesLoadError') }));
}
