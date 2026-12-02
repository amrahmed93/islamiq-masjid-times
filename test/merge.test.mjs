// Validation and the never-erase merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDay, mergeScrape, statusOf, validJumuah } from '../lib/merge.mjs';

const cfg = { id: 'm', name: 'M', city: 'Calgary', url: 'https://example.org/', requireJumuah: true, timeZone: 'America/Edmonton' };
const athan = { fajr: '07:49', sunrise: '09:19', dhuhr: '13:26', asr: '15:14', maghrib: '17:32', isha: '19:02' };
const full = { fajr: '08:00', dhuhr: '14:00', asr: '16:00', maghrib: '+10', isha: '20:00' };
const scrape = (day, extra = {}) => ({ primaryDate: '2026-12-02', days: { '2026-12-02': day }, athan: { '2026-12-02': athan }, jumuah: ['12:15', '13:00'], contentKey: JSON.stringify(day), ...extra });

test('validateDay: after its athan and before the next prayer; +N in range', () => {
  assert.deepEqual(validateDay(full, athan).valid, full);
  const bad = validateDay({ fajr: '07:30', dhuhr: '15:20', asr: '+120', maghrib: 'soon', isha: '' }, athan);
  assert.deepEqual(bad.valid, {});
  assert.match(bad.rejected.fajr, /before the athan/);
  assert.match(bad.rejected.dhuhr, /not before 15:14/);
  assert.match(bad.rejected.asr, /out of range/);
  assert.match(bad.rejected.maghrib, /not HH:MM/);
  assert.equal(bad.rejected.isha, 'empty');
  assert.match(validateDay({ fajr: '09:30' }, athan).rejected.fajr, /not before 09:19/); // after sunrise
});

test('validateDay without athans: usual ranges and prayer order', () => {
  assert.deepEqual(validateDay(full, null).valid, full);
  const r = validateDay({ fajr: '08:00', dhuhr: '14:00', asr: '13:30', maghrib: '+5', isha: '20:00' }, null);
  assert.equal(r.valid.asr, undefined);
  assert.match(r.rejected.asr, /out of order/);
});

test('first scrape: complete, iqamah and byDate filled, +N kept as +N', () => {
  const m = mergeScrape(null, scrape(full), cfg, '2026-12-02');
  assert.equal(m.complete, true);
  assert.deepEqual(m.file.iqamah, full);
  assert.deepEqual(m.file.byDate['2026-12-02'], full);
  assert.equal(m.file.iqamah.maghrib, '+10');
  assert.deepEqual(m.file.jumuah, ['12:15', '13:00']);
});

test('EMPTY-SLOTS page never erases (values, byDate and Jumu\'ah stay)', () => {
  const prev = mergeScrape(null, scrape(full), cfg, '2026-12-02').file;
  const empty = { fajr: null, dhuhr: null, asr: null, maghrib: null, isha: null };
  const m = mergeScrape(prev, scrape(empty, { jumuah: [] }), cfg, '2026-12-02');
  assert.deepEqual(m.file.iqamah, full);
  assert.deepEqual(m.file.byDate, prev.byDate);
  assert.deepEqual(m.file.jumuah, ['12:15', '13:00']);
  assert.equal(m.complete, false);
  assert.equal(m.broken, true); // nothing recognisable at all
});

test('HALF-FILLED page replaces only the filled slots and is not complete', () => {
  const prev = mergeScrape(null, scrape(full), cfg, '2026-12-02').file;
  const m = mergeScrape(prev, scrape({ fajr: '08:15', dhuhr: '13:45', asr: null, maghrib: '', isha: null }), cfg, '2026-12-02');
  assert.deepEqual(m.file.iqamah, { fajr: '08:15', dhuhr: '13:45', asr: '16:00', maghrib: '+10', isha: '20:00' });
  assert.deepEqual(m.file.byDate['2026-12-02'], { fajr: '08:15', dhuhr: '13:45', asr: '16:00', maghrib: '+10', isha: '20:00' });
  assert.equal(m.complete, false);
  assert.equal(m.broken, false);
});

test('an unbelievable value is treated as empty (kept old)', () => {
  const prev = mergeScrape(null, scrape(full), cfg, '2026-12-02').file;
  const m = mergeScrape(prev, scrape({ ...full, asr: '04:00' }), cfg, '2026-12-02');
  assert.equal(m.file.iqamah.asr, '16:00');
  assert.equal(m.complete, false);
});

test('byDate: dates replaced slot by slot, kept to yesterday … +14 days', () => {
  const s1 = { primaryDate: '2026-12-02', days: { '2026-12-02': full, '2026-12-03': { ...full, isha: '20:15' } }, athan: { '2026-12-02': athan }, jumuah: ['12:15'] };
  const a = mergeScrape(null, s1, cfg, '2026-12-02').file;
  assert.equal(a.byDate['2026-12-03'].isha, '20:15');
  // Next day: 03 gets a partial update; 02 stays (yesterday), and later 01 would drop.
  const s2 = { primaryDate: '2026-12-03', days: { '2026-12-03': { ...full, isha: null, fajr: '08:05' } }, athan: {}, jumuah: ['12:15'] };
  const b = mergeScrape(a, s2, cfg, '2026-12-03').file;
  assert.deepEqual(b.byDate['2026-12-03'], { ...full, isha: '20:15', fajr: '08:05' });
  assert.ok(b.byDate['2026-12-02']);
  const c = mergeScrape(b, s2, cfg, '2026-12-05').file;
  assert.equal(c.byDate['2026-12-02'], undefined);
  assert.equal(c.byDate['2026-12-03'], undefined);
  assert.deepEqual(c.iqamah, b.iqamah); // the base stays even when byDate ages out
});

test('Jumu\'ah required for completeness when the config says so; bad lists keep the old one', () => {
  const m = mergeScrape(null, scrape(full, { jumuah: null }), cfg, '2026-12-02');
  assert.equal(m.complete, false);
  assert.equal(mergeScrape(null, scrape(full, { jumuah: null }), { ...cfg, requireJumuah: false }, '2026-12-02').complete, true);
  assert.equal(validJumuah(['13:00', '12:15']), null);
  assert.equal(validJumuah(['03:00']), null);
  const prev = mergeScrape(null, scrape(full), cfg, '2026-12-02').file;
  assert.deepEqual(mergeScrape(prev, scrape(full, { jumuah: ['13:00', '12:15'] }), cfg, '2026-12-02').file.jumuah, ['12:15', '13:00']);
});

test('weekOf: a newer week counts as new; never goes backwards', () => {
  const a = mergeScrape(null, scrape(full, { weekOf: '2026-11-30' }), cfg, '2026-12-02');
  assert.equal(a.newerWeek, true);
  const b = mergeScrape(a.file, scrape(full, { weekOf: '2026-11-23' }), cfg, '2026-12-02');
  assert.equal(b.file.weekOf, '2026-11-30');
  assert.equal(b.newerWeek, false);
});

test('status: parser-broken, stale by mode, ok', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(statusOf({ broken: true, acceptedAt: '2026-12-10T00:00:00Z', nowMs: now, mode: 'daily' }), 'parser-broken');
  assert.equal(statusOf({ broken: false, acceptedAt: null, nowMs: now, mode: 'daily' }), 'stale');
  assert.equal(statusOf({ broken: false, acceptedAt: '2026-12-07T12:00:00Z', nowMs: now, mode: 'daily' }), 'stale');
  assert.equal(statusOf({ broken: false, acceptedAt: '2026-12-07T12:00:00Z', nowMs: now, mode: 'weekly' }), 'ok');
  assert.equal(statusOf({ broken: false, acceptedAt: '2026-12-01T12:00:00Z', nowMs: now, mode: 'weekly' }), 'stale');
});
