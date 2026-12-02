// "The Masjid App" pages (https://the-masjid-app.vercel.app/<id>/prayers), which masjid sites
// embed in an iframe (Akram Jomaa: id 129172). The page is server-rendered and carries its data
// in <script id="__NEXT_DATA__">: props.pageProps.masjid with
//   iqamas:   { "1".."365": { fajr, dhuhr, asr, maghrib, isha } }  (day of year, "8:00 AM")
//   azanParams.imported: { "1".."365": { fajr, sunrise, zuhr, asr, maghrib, isha } }  (athan)
//   events:   [ { isJuma: true, timeDesc: "1:30 PM", order } ]   (Jumu'ah khutbahs)
//   timezone: "America/Edmonton"
// The day-of-year table has 365 entries; in a leap year 29 Feb uses 28 Feb's row (an assumption,
// recorded in sessions/S14.md). Built against test/snapshots/themasjidapp-129172-2026-12-02.html.

import { ParserBroken, BYDATE_AHEAD_DAYS } from '../lib/merge.mjs';
import { normTime, addDays, dayOfYear365 } from '../lib/time.mjs';

const KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

export function parse(pages, { today, cfg, log = () => {} }) {
  const m = (pages.home ?? '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new ParserBroken('no __NEXT_DATA__ block');
  let masjid;
  try { masjid = JSON.parse(m[1])?.props?.pageProps?.masjid; } catch { throw new ParserBroken('__NEXT_DATA__ is not JSON'); }
  if (!masjid || typeof masjid.iqamas !== 'object' || masjid.iqamas === null) throw new ParserBroken('no masjid.iqamas table');
  if (masjid.timezone && masjid.timezone !== cfg.timeZone) log(`warning: page time zone ${masjid.timezone} differs from config ${cfg.timeZone}`);

  const days = {};
  const athan = {};
  for (let i = 0; i <= BYDATE_AHEAD_DAYS; i++) {
    const date = addDays(today, i);
    const doy = String(dayOfYear365(date));
    const row = masjid.iqamas[doy] ?? {};
    days[date] = Object.fromEntries(KEYS.map((k) => [k, normTime(row[k])]));
    const a = masjid.azanParams?.imported?.[doy];
    if (a) {
      athan[date] = {
        fajr: normTime(a.fajr), sunrise: normTime(a.sunrise), dhuhr: normTime(a.zuhr ?? a.dhuhr),
        asr: normTime(a.asr), maghrib: normTime(a.maghrib), isha: normTime(a.isha),
      };
    }
  }

  let jumuah = null;
  if (Array.isArray(masjid.events)) {
    const j = masjid.events.filter((e) => e?.isJuma).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    jumuah = j.map((e) => normTime(e.timeDesc, { assumePm: true }));
    if (!jumuah.every(Boolean)) jumuah = [];
  }

  return {
    primaryDate: today,
    days,
    athan,
    jumuah,
    weekOf: null,
    taraweeh: null, ramadanStart: null, eidAlFitr: null, eidAlAdha: null,
    // "New" = the masjid edited its iqamah table or Jumu'ah list.
    contentKey: JSON.stringify({ iqamas: masjid.iqamas, jumuah }),
  };
}
