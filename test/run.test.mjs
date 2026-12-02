// End-to-end runs of scrape.mjs against the saved pages, in a temporary folder (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../scrape.mjs';
import { parseRobots, isAllowed, robotsChecker } from '../lib/robots.mjs';

const SNAP = new URL('./snapshots/', import.meta.url);
const snap = (f) => readFileSync(new URL(f, SNAP), 'utf8');
const config = JSON.parse(readFileSync(new URL('../masjids.json', import.meta.url), 'utf8'));
const URLS = { ianwc: 'https://www.ianwc.ca/', jumaa: 'https://www.ianwc.ca/jumaa-prayer/', tma: 'https://the-masjid-app.vercel.app/129172/prayers' };
const T0 = Date.parse('2026-12-02T19:16:00Z'); // Wed 13:16 in Calgary (UTC−6)

function setup(weekday = null) {
  const root = mkdtempSync(join(tmpdir(), 'masjid-times-'));
  const masjids = config.masjids.map((m) => ({ ...m, updateWeekday: weekday }));
  writeFileSync(join(root, 'masjids.json'), JSON.stringify({ masjids }));
  return root;
}
function fetcher(pages, calls = []) {
  return async (url) => {
    calls.push(url);
    if (url.endsWith('/robots.txt')) return { status: 200, text: 'User-agent: *\nDisallow: /wp-admin/\n' };
    if (!(url in pages)) return { status: 404, text: '' };
    if (pages[url] instanceof Error) throw pages[url];
    return { status: 200, text: pages[url] };
  };
}
const good = { [URLS.ianwc]: snap('ianwc-home-2026-12-02.html'), [URLS.jumaa]: snap('ianwc-jumaa-2026-12-02.html'), [URLS.tma]: snap('themasjidapp-129172-2026-12-02.html') };
const read = (root, f) => JSON.parse(readFileSync(join(root, 'public', f), 'utf8'));
const quiet = () => {};

test('first run: both enabled masjids succeed; index lists only enabled ones', async () => {
  const root = setup();
  const out = await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  assert.deepEqual(out.due.sort(), ['akram-jomaa', 'maryam-masjid']);
  assert.equal(out.results['maryam-masjid'].outcome, 'success');
  assert.equal(out.results['akram-jomaa'].outcome, 'success');
  const idx = read(root, 'index.json');
  assert.deepEqual(idx, { schema: 1, masjids: [
    { id: 'maryam-masjid', name: 'Maryam Masjid', city: 'Calgary', file: 'maryam-masjid.json' },
    { id: 'akram-jomaa', name: 'Akram Jomaa Islamic Centre', city: 'Calgary', file: 'akram-jomaa.json' },
  ] });
  const m = read(root, 'maryam-masjid.json');
  assert.equal(m.status, 'ok');
  assert.equal(m.iqamah.maghrib, '+10');
  assert.equal(read(root, 'akram-jomaa.json').via[0], URLS.tma);
  assert.equal(existsSync(join(root, 'public', 'cic-sw.json')), false);
});

test('nothing due: a second run in the same day fetches nothing (exits fast)', async () => {
  const root = setup();
  await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  const calls = [];
  const out = await run({ root, nowMs: T0 + 2 * 3600_000, fetchText: fetcher(good, calls), log: quiet });
  assert.deepEqual(out.due, []);
  assert.deepEqual(calls, []);
  assert.deepEqual(out.wrote, []);
});

test('daily: the next local day is due again', async () => {
  const root = setup();
  await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  const out = await run({ root, nowMs: Date.parse('2026-12-03T07:10:00Z'), fetchText: fetcher(good), log: quiet });
  assert.equal(out.due.length, 2);
});

test('EMPTY-SLOTS page the next day: nothing erased, status parser-broken (nothing recognisable), retried in an hour', async () => {
  const root = setup();
  await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  const before = read(root, 'maryam-masjid.json');
  const t1 = Date.parse('2026-12-03T07:10:00Z');
  const out = await run({ root, nowMs: t1, fetchText: fetcher({ ...good, [URLS.ianwc]: snap('ianwc-home-empty-slots.html'), [URLS.tma]: snap('themasjidapp-empty-slots.html') }), log: quiet });
  const after = read(root, 'maryam-masjid.json');
  assert.deepEqual(after.iqamah, before.iqamah);
  assert.deepEqual(after.jumuah, before.jumuah);
  assert.deepEqual(read(root, 'akram-jomaa.json').iqamah, read(root, 'akram-jomaa.json').byDate['2026-12-02']);
  assert.equal(out.results['akram-jomaa'].outcome, 'retry'); // Jumu'ah still found, so not broken
  assert.equal(read(root, 'akram-jomaa.json').status, 'ok');
  // Retried an hour later, not before.
  assert.deepEqual((await run({ root, nowMs: t1 + 30 * 60_000, fetchText: fetcher(good), log: quiet })).due, []);
  assert.equal((await run({ root, nowMs: t1 + 60 * 60_000, fetchText: fetcher(good), log: quiet })).due.length, 2);
});

test('HALF-FILLED page: filled slots replace, the rest kept, not a success (retry next hour)', async () => {
  const root = setup();
  await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  const out = await run({ root, nowMs: Date.parse('2026-12-03T07:10:00Z'), fetchText: fetcher({ ...good, [URLS.ianwc]: snap('ianwc-home-half-filled.html') }), log: quiet });
  assert.equal(out.results['maryam-masjid'].outcome, 'retry');
  assert.deepEqual(read(root, 'maryam-masjid.json').iqamah, { fajr: '08:15', dhuhr: '13:45', asr: '16:00', maghrib: '+10', isha: '20:00' });
});

test('parser-broken: values kept, status parser-broken, an ::error:: line for the Actions log', async () => {
  const root = setup();
  await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  const lines = [];
  await run({ root, nowMs: Date.parse('2026-12-03T07:10:00Z'), fetchText: fetcher({ ...good, [URLS.ianwc]: snap('ianwc-home-broken.html') }), log: (l) => lines.push(l) });
  const f = read(root, 'maryam-masjid.json');
  assert.equal(f.status, 'parser-broken');
  assert.equal(f.iqamah.fajr, '08:00');
  assert.ok(lines.some((l) => l.startsWith('::error title=parser-broken maryam-masjid::')));
  // A good page later recovers it.
  await run({ root, nowMs: Date.parse('2026-12-03T08:20:00Z'), fetchText: fetcher(good), log: quiet });
  assert.equal(read(root, 'maryam-masjid.json').status, 'ok');
});

test('fetch failure: nothing changes but checkedAt; not parser-broken', async () => {
  const root = setup();
  await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet });
  const before = read(root, 'maryam-masjid.json');
  const out = await run({ root, nowMs: Date.parse('2026-12-03T07:10:00Z'), fetchText: fetcher({ ...good, [URLS.ianwc]: new Error('ECONNRESET') }), log: quiet });
  const after = read(root, 'maryam-masjid.json');
  assert.equal(out.results['maryam-masjid'].outcome, 'fetch-failed');
  assert.deepEqual({ ...after, checkedAt: null }, { ...before, checkedAt: null });
});

test('weekly mode end to end: Wed success, quiet Thu–Tue, unchanged page on next Wed retried until 23:00', async () => {
  const root = setup('wednesday');
  assert.equal((await run({ root, nowMs: T0, fetchText: fetcher(good), log: quiet })).results['maryam-masjid'].outcome, 'success');
  for (const iso of ['2026-12-03T19:00:00Z', '2026-12-06T19:00:00Z', '2026-12-09T05:30:00Z']) {
    assert.deepEqual((await run({ root, nowMs: Date.parse(iso), fetchText: fetcher(good), log: quiet })).due, [], iso);
  }
  // Next Wednesday, same content: retry …
  const r1 = await run({ root, nowMs: Date.parse('2026-12-09T07:07:00Z'), fetchText: fetcher(good), log: quiet });
  assert.equal(r1.results['maryam-masjid'].outcome, 'retry');
  // … until 23:00 local (05:00Z Thursday) or later, when unchanged-all-day counts as success.
  const r2 = await run({ root, nowMs: Date.parse('2026-12-10T06:07:00Z'), fetchText: fetcher(good), log: quiet });
  assert.equal(r2.results['maryam-masjid'].outcome, 'success');
  assert.match(r2.results['maryam-masjid'].why, /unchanged all update day/);
  // A changed page on the update day succeeds at once.
  const r3 = await run({ root, nowMs: Date.parse('2026-12-16T07:07:00Z'), fetchText: fetcher({ ...good, [URLS.jumaa]: snap('ianwc-jumaa-2026-12-02.html').replace('3rd Salah@1:45', '3rd Salah@2:00') }), log: quiet });
  assert.equal(r3.results['maryam-masjid'].outcome, 'success');
  assert.deepEqual(read(root, 'maryam-masjid.json').jumuah, ['12:15', '13:00', '14:00']);
});

test('robots: rules, wildcards, and a 403 bot wall means no fetch', async () => {
  const rules = parseRobots('User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\nUser-agent: badbot\nDisallow: /\n');
  assert.equal(isAllowed(rules, '/'), true);
  assert.equal(isAllowed(rules, '/wp-admin/x'), false);
  assert.equal(isAllowed(rules, '/wp-admin/admin-ajax.php'), true);
  const tma = parseRobots(snap('robots-the-masjid-app-2026-12-02.txt'));
  assert.equal(isAllowed(tma, '/129172/prayers'), true);
  assert.equal(isAllowed(tma, '/129172/admin/x'), false);
  const check = robotsChecker(async () => ({ status: 403, text: '<html>Checking your request</html>' }));
  assert.equal((await check('https://www.iisc.ca/iqamah')).ok, false);
  const none = robotsChecker(async () => ({ status: 404, text: '' }));
  assert.equal((await none('https://example.org/x')).ok, true);
  const mine = parseRobots('User-agent: masjid-times\nDisallow: /\n\nUser-agent: *\nAllow: /\n');
  assert.equal(isAllowed(mine, '/x'), false);
});

test('a disallowed page is never fetched', async () => {
  const root = setup();
  const calls = [];
  const f = async (url) => { calls.push(url); return url.endsWith('/robots.txt') ? { status: 200, text: 'User-agent: *\nDisallow: /\n' } : { status: 200, text: '' }; };
  const out = await run({ root, nowMs: T0, fetchText: f, log: quiet });
  assert.equal(out.results['maryam-masjid'].outcome, 'fetch-failed');
  assert.ok(calls.every((u) => u.endsWith('/robots.txt')));
});
