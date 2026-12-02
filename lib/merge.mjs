// Validate a parser's result and merge it into the stored masjid file (schema 1, PLAN §7).
//
// Never erase: a new value replaces an old one slot by slot. An empty, missing or unbelievable
// slot keeps the last good value. Jumu'ah, taraweeh and the Ramadan/Eid dates are only replaced
// by a found value.

import { createHash } from 'node:crypto';
import { PRAYERS, addDays, toMin } from './time.mjs';

export const BYDATE_PAST_DAYS = 1;    // keep yesterday (a phone may still be on it just after midnight)
export const BYDATE_AHEAD_DAYS = 14;  // and two weeks ahead
export const MAX_PLUS_MIN = 90;       // "+N" above this is not believable
export const STALE_DAYS = { daily: 2, weekly: 8 };

// Used only when the page gives no athan for that day: generous local ranges, minutes after midnight.
const FALLBACK = { fajr: [180, 630], dhuhr: [660, 930], asr: [780, 1110], maghrib: [930, 1350], isha: [1020, 1439] };

/** The parser found nothing it recognises: the page structure changed. */
export class ParserBroken extends Error {}

/**
 * Check one day's iqamah values. [athan] (optional) holds that day's athan times
 * { fajr, sunrise, dhuhr, asr, maghrib, isha } as "HH:MM".
 * A clock iqamah must be at or after its athan and before the next prayer's athan (Fajr: before
 * sunrise; Isha: within 3 h). → { valid: {slot: value}, rejected: {slot: why} }
 */
export function validateDay(day = {}, athan = null) {
  const valid = {};
  const rejected = {};
  PRAYERS.forEach((p, i) => {
    const v = day[p];
    if (v == null || v === '') { rejected[p] = 'empty'; return; }
    if (v.startsWith('+')) {
      const n = Number(v.slice(1));
      if (Number.isInteger(n) && n >= 0 && n <= MAX_PLUS_MIN) valid[p] = v;
      else rejected[p] = `"${v}" out of range`;
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(v)) { rejected[p] = `"${v}" not HH:MM`; return; }
    const t = toMin(v);
    const a = athan?.[p];
    if (a) {
      const next = p === 'fajr' ? athan.sunrise : p === 'isha' ? null : athan[PRAYERS[i + 1]];
      const hi = next ? toMin(next) : toMin(a) + 180;
      if (t < toMin(a)) { rejected[p] = `${v} is before the athan ${a}`; return; }
      if (t >= hi) { rejected[p] = `${v} is not before ${next ?? 'athan + 3 h'}`; return; }
    } else {
      const [lo, hi] = FALLBACK[p];
      if (t < lo || t > hi) { rejected[p] = `${v} outside the usual range`; return; }
    }
    valid[p] = v;
  });
  // Without athans, clock values must still come in prayer order.
  if (!athan) {
    let last = -1;
    for (const p of PRAYERS) {
      if (valid[p] && !valid[p].startsWith('+')) {
        const t = toMin(valid[p]);
        if (t <= last) { rejected[p] = `${valid[p]} is out of order`; delete valid[p]; } else last = t;
      }
    }
  }
  return { valid, rejected };
}

/** "HH:MM" list, in order, no duplicates. Anything else → null (not found). */
export function validJumuah(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  if (!list.every((x) => /^\d{2}:\d{2}$/.test(x) && toMin(x) >= 600 && toMin(x) <= 1080)) return null;
  for (let i = 1; i < list.length; i++) if (toMin(list[i]) <= toMin(list[i - 1])) return null;
  return list;
}

export function emptyFile(cfg) {
  return {
    schema: 1, id: cfg.id, name: cfg.name, city: cfg.city, source: cfg.url,
    status: 'stale', checkedAt: null, acceptedAt: null, weekOf: null,
    iqamah: { fajr: '', dhuhr: '', asr: '', maghrib: '', isha: '' },
    byDate: {}, jumuah: [], taraweeh: null, ramadanStart: null, eidAlFitr: null, eidAlAdha: null,
  };
}

export function sha(x) {
  return createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex').slice(0, 16);
}

/**
 * Merge a parser result [scrape] into [prev] (the stored file, or null). [today] is the masjid's
 * local date. Returns the new file (status/acceptedAt are set by the caller) and the facts the
 * success rule needs.
 * scrape = { primaryDate, days: {date: {fajr…isha}}, athan: {date: {…}}, jumuah, weekOf,
 *            taraweeh, ramadanStart, eidAlFitr, eidAlAdha, contentKey }
 */
export function mergeScrape(prev, scrape, cfg, today) {
  const file = structuredClone(prev ?? emptyFile(cfg));
  Object.assign(file, { schema: 1, id: cfg.id, name: cfg.name, city: cfg.city, source: cfg.url });
  if (cfg.via) file.via = cfg.via;
  const report = { rejected: {}, filled: 0 };

  const primary = scrape.primaryDate ?? today;
  for (const date of Object.keys(scrape.days ?? {}).sort()) {
    const { valid, rejected } = validateDay(scrape.days[date], scrape.athan?.[date] ?? null);
    if (Object.keys(rejected).length) report.rejected[date] = rejected;
    if (date === primary) {
      report.primaryValid = valid;
      report.filled = Object.keys(valid).length;
      file.iqamah = { ...emptyFile(cfg).iqamah, ...file.iqamah, ...valid };
    }
    if (Object.keys(valid).length) file.byDate[date] = { ...(file.byDate[date] ?? {}), ...valid };
  }
  // Keep byDate to a small window around today.
  const lo = addDays(today, -BYDATE_PAST_DAYS);
  const hi = addDays(today, BYDATE_AHEAD_DAYS);
  file.byDate = Object.fromEntries(Object.entries(file.byDate).filter(([d]) => d >= lo && d <= hi).sort(([a], [b]) => a.localeCompare(b)));

  const jumuah = validJumuah(scrape.jumuah);
  if (jumuah) file.jumuah = jumuah;
  else if (scrape.jumuah != null) report.rejected.jumuah = JSON.stringify(scrape.jumuah);
  for (const k of ['taraweeh', 'ramadanStart', 'eidAlFitr', 'eidAlAdha']) if (scrape[k]) file[k] = scrape[k];
  const newerWeek = scrape.weekOf && (!file.weekOf || scrape.weekOf > file.weekOf);
  if (scrape.weekOf && (!file.weekOf || scrape.weekOf >= file.weekOf)) file.weekOf = scrape.weekOf;

  const complete = report.filled === PRAYERS.length && (!cfg.requireJumuah || jumuah != null);
  const hash = sha(scrape.contentKey ?? { d: Object.values(scrape.days ?? {}), j: scrape.jumuah });
  return { file, complete, hash, newerWeek: Boolean(newerWeek), broken: report.filled === 0 && !jumuah, report };
}

/** "ok", "stale" or "parser-broken" for the stored file after an attempt. */
export function statusOf({ broken, acceptedAt, nowMs, mode }) {
  if (broken) return 'parser-broken';
  if (!acceptedAt || nowMs - Date.parse(acceptedAt) > STALE_DAYS[mode] * 86_400_000) return 'stale';
  return 'ok';
}
