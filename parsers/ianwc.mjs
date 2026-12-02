// IANWC (https://www.ianwc.ca/): Maryam Masjid, and Ranchlands Musallah when it reopens.
// Pages: `home` holds a "styled-table" with Prayer | Adhan | Iqamah | Tomorrow's Iqamah under a
// date line like "December 02, 2026 (Wednesday)". `jumuah` (/jumaa-prayer/) lists each masjid as
// "<heading> … Juma’a Times: 1st Salah@12:15 2nd Salah@1:00 … Address:".
// Built against test/snapshots/ianwc-*-2026-12-02.html.

import { ParserBroken } from '../lib/merge.mjs';
import { normTime, addDays } from '../lib/time.mjs';

const ROW = { fajr: 'fajr', sunrise: 'sunrise', duhr: 'dhuhr', dhuhr: 'dhuhr', zuhr: 'dhuhr', asr: 'asr', maghrib: 'maghrib', isha: 'isha' };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&#8217;|&rsquo;/g, '’').replace(/\s+/g, ' ').trim();

export function parse(pages, { today, cfg }) {
  const html = pages.home ?? '';
  const table = html.match(/<table[^>]*class="[^"]*styled-table[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!table) throw new ParserBroken('no prayer table (class "styled-table") on the home page');

  // The page's own date; fall back to today's local date if it is missing.
  let primaryDate = today;
  const dm = text(html.slice(Math.max(0, table.index - 1500), table.index)).match(/([A-Z][a-z]+) (\d{1,2}), (\d{4})/);
  if (dm && MONTHS.includes(dm[1].toLowerCase())) {
    primaryDate = `${dm[3]}-${String(MONTHS.indexOf(dm[1].toLowerCase()) + 1).padStart(2, '0')}-${dm[2].padStart(2, '0')}`;
  }
  const tomorrow = addDays(primaryDate, 1);

  const athan = {};
  const iq = {};
  const iqTomorrow = {};
  for (const row of table[1].split(/<tr[^>]*>/i).slice(1)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)(?=<td|<\/tr|$)/gi)].map((c) => text(c[1]));
    const key = ROW[(cells[0] ?? '').toLowerCase()];
    if (!key) continue;
    athan[key] = normTime(cells[1]);
    if (key === 'sunrise') continue;
    iq[key] = normTime(cells[2]);
    iqTomorrow[key] = normTime(cells[3]);
  }
  if (Object.keys(athan).length === 0) throw new ParserBroken('prayer table has no recognisable rows');

  let jumuah = null;
  const heading = cfg.parserOptions?.jumuahHeading;
  if (pages.jumuah && heading) {
    const t = text(pages.jumuah);
    const at = t.indexOf(heading);
    if (at >= 0) {
      const block = t.slice(at + heading.length).split(/Address/i)[0];
      const times = [...block.matchAll(/@\s*(\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?)/gi)].map((m) => normTime(m[1], { assumePm: true }));
      jumuah = times.length && times.every(Boolean) ? times : [];
    } else {
      jumuah = [];
    }
  }

  return {
    primaryDate,
    days: { [primaryDate]: iq, [tomorrow]: iqTomorrow },
    athan: { [primaryDate]: athan },
    jumuah,
    weekOf: null,
    taraweeh: null, ramadanStart: null, eidAlFitr: null, eidAlAdha: null,
    // "New" = the times changed (not the date at the top of the page).
    contentKey: JSON.stringify({ iq, iqTomorrow, jumuah }),
  };
}
