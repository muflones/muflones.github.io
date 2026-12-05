// Race calendar: reads gare/calendario.csv and turns it into data/gare.json for the "Gare" page.
//
// The CSV file can be edited in Excel, Numbers or Google Sheets. Columns, in any order
// (English or Italian headers):
//   Start date / Data inizio   2027-05-14, or 2027-05 (month only), or 2027 (date not known yet).
//                              14/05/2027 is accepted too.
//   End date / Data fine       optional, for races over several days
//   Race / Gara                name
//   Location / Luogo           "Arco, TN": the province code picks the region on the page
//   Distances / Distanze       km, separated by ";" (e.g. 12; 30; 75)
//   Website / Sito             must start with https://
//   Notes / Note               shown on the page; words like "provisional", "tentative",
//                              "TBD", "unverified", "da confermare" mark the race as not confirmed
//   Region / Regione           optional: tn, bz, veneto, lombardia, italia, estero
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const FILE = 'calendario.csv';

const PROVINCES = {
  tn: ['TN'],
  bz: ['BZ'],
  veneto: ['BL', 'PD', 'RO', 'TV', 'VE', 'VI', 'VR'],
  lombardia: ['BG', 'BS', 'CO', 'CR', 'LC', 'LO', 'MB', 'MI', 'MN', 'PV', 'SO', 'VA'],
};
const PLACES = { // places written without a province code
  trento: 'tn', rovereto: 'tn', lagorai: 'tn', bolzano: 'bz', merano: 'bz',
  vicenza: 'veneto', verona: 'veneto', belluno: 'veneto', padova: 'veneto', venezia: 'veneto', treviso: 'veneto',
  'reggio emilia': 'italia', bergamo: 'lombardia', brescia: 'lombardia', milano: 'lombardia', como: 'lombardia', lecco: 'lombardia', sondrio: 'lombardia',
  italy: 'italia', italia: 'italia',
};
const ABROAD = /\b(austria|croatia|croazia|slovenia|switzerland|svizzera|france|francia|germany|germania|morocco|marocco|spain|spagna)\b/i;
const REGIONS = ['tn', 'bz', 'veneto', 'lombardia', 'italia', 'estero'];

const HEADERS = [
  ['start', /^(start|data inizio|inizio|data)\b/i],
  ['end', /^(end|data fine|fine)\b/i],
  ['name', /^(race|name|gara|nome)\b/i],
  ['location', /^(location|luogo|località|localita)\b/i],
  ['distances', /^(distanc|distanz)/i],
  ['url', /^(website|link|sito|url)/i],
  ['notes', /^(notes?)\b/i],
  ['region', /^(region|regione)\b/i],
];
const TENTATIVE = /provisional|tentative|tbd|to be confirmed|unverified|unconfirmed|probable|da confermare|provvisori|da definire/i;
const NONCOMP = /non[- ]?competitiv/i;

function clean(v, max = 200) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Minimal CSV reader: quoted fields, "" escapes, CRLF, BOM; comma or semicolon separated. */
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.split(';').length > firstLine.split(',').length) ? ';' : ',';
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

function parseDate(s) {
  s = clean(s, 20);
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/))) s = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T12:00:00Z'))) return { iso: s, precision: 'day' };
  if (/^\d{4}-\d{2}$/.test(s) && +s.slice(5) >= 1 && +s.slice(5) <= 12) return { iso: s, precision: 'month' };
  if (/^\d{4}$/.test(s)) return { iso: s, precision: 'year' };
  return undefined; // not understood
}

function regionOf(location, explicit) {
  const ex = clean(explicit, 20).toLowerCase();
  if (REGIONS.includes(ex)) return ex;
  const loc = clean(location);
  if (ABROAD.test(loc)) return 'estero';
  const code = loc.match(/,\s*([A-Z]{2})\s*$/)?.[1];
  if (code) {
    for (const [r, list] of Object.entries(PROVINCES)) if (list.includes(code)) return r;
    return 'italia';
  }
  const first = loc.split(/[,(]/)[0].trim().toLowerCase();
  return PLACES[first] ?? null;
}

function parseDistances(s) {
  return clean(s, 300).split(';').map((x) => x.trim()).filter(Boolean).slice(0, 15).map((label) => {
    const n = parseFloat(label.replace(',', '.').replace(/^[~≈]/, ''));
    return { label: label.replace(/\s*km$/i, ''), km: Number.isFinite(n) ? n : null };
  });
}

async function readList(dir, file, errors, warnings) {
  let text;
  try { text = await readFile(join(dir, file), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const col = {};
  head.forEach((h, i) => {
    const hit = HEADERS.find(([k, re]) => !(k in col) && re.test(h.trim()));
    if (hit) col[hit[0]] = i;
  });
  for (const k of ['start', 'name']) if (!(k in col)) { errors.push(`gare/${file}: no "${k === 'start' ? 'Start date' : 'Race'}" column`); return []; }
  const out = [];
  rows.forEach((r, i) => {
    const line = i + 2;
    const get = (k) => (k in col ? r[col[k]] ?? '' : '');
    const name = clean(get('name'), 120);
    if (!name) return;
    const start = parseDate(get('start'));
    if (!start) { errors.push(`gare/${file} line ${line} (${name}): start date "${clean(get('start'), 20)}" should look like 2027-05-14, 2027-05 or 2027`); return; }
    const end = parseDate(get('end'));
    if (end === undefined) warnings.push(`gare/${file} line ${line} (${name}): end date "${clean(get('end'), 20)}" not understood — ignored`);
    const rawUrl = clean(get('url'), 300);
    const url = /^https:\/\/[^\s"'<>]+$/i.test(rawUrl) ? rawUrl : '';
    if (rawUrl && !url) warnings.push(`gare/${file} line ${line} (${name}): link must start with https:// — left out`);
    const location = clean(get('location'), 120);
    const region = regionOf(location, get('region'));
    if (!region) warnings.push(`gare/${file} line ${line} (${name}): can't tell the region of "${location}" — add the province (e.g. "Arco, TN") or a Region column`);
    const notes = clean(get('notes'), 300);
    out.push({
      start: start.iso, precision: start.precision,
      end: end && end.precision === 'day' && end.iso > start.iso ? end.iso : null,
      name, location, region: region ?? 'italia',
      distances: parseDistances(get('distances')),
      url, notes,
      // "293 km provisional" is about one distance, not the race date.
      tentative: start.precision !== 'day' || TENTATIVE.test(notes.replace(/[\d.,]+\s*km\s+\w+/gi, '')),
      nonCompetitive: NONCOMP.test(notes),
    });
  });
  out.sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  return out;
}

export async function buildRaces(root, { errors, warnings }) {
  return readList(join(root, 'gare'), FILE, errors, warnings);
}
