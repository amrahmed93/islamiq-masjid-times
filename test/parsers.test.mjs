// Parsers against the pages saved on 2026-12-02 (one fetch per site, S14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse as ianwc } from '../parsers/ianwc.mjs';
import { parse as tma } from '../parsers/themasjidapp.mjs';
import { ParserBroken } from '../lib/merge.mjs';
import { normTime, dayOfYear365 } from '../lib/time.mjs';

const snap = (f) => readFileSync(new URL(`./snapshots/${f}`, import.meta.url), 'utf8');
const cfg = JSON.parse(readFileSync(new URL('../masjids.json', import.meta.url), 'utf8')).masjids;
const maryam = cfg.find((m) => m.id === 'maryam-masjid');
const akram = cfg.find((m) => m.id === 'akram-jomaa');
const ranch = cfg.find((m) => m.id === 'ranchlands-musallah');

test('normTime: page formats to schema form', () => {
  assert.equal(normTime('8:00am'), '08:00');
  assert.equal(normTime('2:00 pm'), '14:00');
  assert.equal(normTime('12:15 PM'), '12:15');
  assert.equal(normTime('12:05am'), '00:05');
  assert.equal(normTime('+10min.'), '+10');
  assert.equal(normTime('+ 5 min'), '+5');
  assert.equal(normTime('1:00', { assumePm: true }), '13:00');
  assert.equal(normTime('12:15', { assumePm: true }), '12:15');
  assert.equal(normTime(''), null);
  assert.equal(normTime('TBA'), null);
  assert.equal(normTime('25:00'), null);
});

test('ianwc: Maryam Masjid table, tomorrow column and Jumu\'ah (snapshot 2026-12-02)', () => {
  const r = ianwc({ home: snap('ianwc-home-2026-12-02.html'), jumuah: snap('ianwc-jumaa-2026-12-02.html') }, { today: '2026-12-02', cfg: maryam });
  assert.equal(r.primaryDate, '2026-12-02');
  assert.deepEqual(r.days['2026-12-02'], { fajr: '08:00', dhuhr: '14:00', asr: '16:00', maghrib: '+10', isha: '20:00' });
  assert.deepEqual(r.days['2026-12-03'], { fajr: '08:00', dhuhr: '14:00', asr: '16:00', maghrib: '+10', isha: '20:00' });
  assert.deepEqual(r.athan['2026-12-02'], { fajr: '07:49', sunrise: '09:19', dhuhr: '13:26', asr: '15:14', maghrib: '17:32', isha: '19:02' });
  assert.deepEqual(r.jumuah, ['12:15', '13:00', '13:45']);
});

test('ianwc: the page date wins over the run date', () => {
  const r = ianwc({ home: snap('ianwc-home-2026-12-02.html') }, { today: '2026-12-03', cfg: maryam });
  assert.equal(r.primaryDate, '2026-12-02');
  assert.equal(r.jumuah, null); // no jumuah page given → not found (not "empty")
});

test('ianwc: Ranchlands (closed) has a heading but no times → empty Jumu\'ah list', () => {
  const r = ianwc({ home: snap('ianwc-home-2026-12-02.html'), jumuah: snap('ianwc-jumaa-2026-12-02.html') }, { today: '2026-12-02', cfg: ranch });
  assert.deepEqual(r.jumuah, []);
});

test('ianwc: empty-slots and half-filled pages parse to nulls, not errors', () => {
  const e = ianwc({ home: snap('ianwc-home-empty-slots.html') }, { today: '2026-12-02', cfg: maryam });
  assert.deepEqual(e.days['2026-12-02'], { fajr: null, dhuhr: null, asr: null, maghrib: null, isha: null });
  assert.equal(e.athan['2026-12-02'].fajr, '07:49');
  const h = ianwc({ home: snap('ianwc-home-half-filled.html') }, { today: '2026-12-02', cfg: maryam });
  assert.deepEqual(h.days['2026-12-02'], { fajr: '08:15', dhuhr: '13:45', asr: null, maghrib: null, isha: null });
});

test('ianwc: a page without the table is ParserBroken (redesign, or the IISC bot wall)', () => {
  assert.throws(() => ianwc({ home: snap('ianwc-home-broken.html') }, { today: '2026-12-02', cfg: maryam }), ParserBroken);
  assert.throws(() => ianwc({ home: snap('iisc-iqamah-403-2026-12-02.html') }, { today: '2026-12-02', cfg: maryam }), ParserBroken);
});

test('themasjidapp: Akram Jomaa day-of-year table, athans and khutbahs (snapshot 2026-12-02)', () => {
  const r = tma({ home: snap('themasjidapp-129172-2026-12-02.html') }, { today: '2026-12-02', cfg: akram });
  assert.equal(r.primaryDate, '2026-12-02');
  // Matches the page's visible "Iqama" column for December 2.
  assert.deepEqual(r.days['2026-12-02'], { fajr: '08:00', dhuhr: '14:00', asr: '15:30', maghrib: '17:42', isha: '19:30' });
  assert.deepEqual(r.athan['2026-12-02'], { fajr: '07:50', sunrise: '09:20', dhuhr: '13:26', asr: '15:14', maghrib: '17:32', isha: '19:02' });
  assert.equal(Object.keys(r.days).length, 15); // today + 14
  assert.deepEqual(r.days['2026-12-09'], { fajr: '08:08', dhuhr: '14:00', asr: '15:30', maghrib: '17:40', isha: '19:30' });
  assert.deepEqual(r.jumuah, ['13:30', '14:45']);
});

test('themasjidapp: no __NEXT_DATA__ is ParserBroken', () => {
  assert.throws(() => tma({ home: '<html><body>maintenance</body></html>' }, { today: '2026-12-02', cfg: akram }), ParserBroken);
});

test('dayOfYear365: 2 Dec 2026 is 336; leap-year days after Feb share the 365 numbering', () => {
  assert.equal(dayOfYear365('2026-12-02'), 336);
  assert.equal(dayOfYear365('2028-12-02'), 336);
  assert.equal(dayOfYear365('2028-02-29'), 59);
  assert.equal(dayOfYear365('2028-03-01'), 60);
  assert.equal(dayOfYear365('2026-03-01'), 60);
});
