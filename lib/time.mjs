// Time helpers. Everything is computed in the masjid's own time zone (IANA name, e.g.
// "America/Edmonton") with the built-in Intl API, so the job gives the same answer on a
// GitHub runner (UTC) as on a laptop in Calgary.

export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const formats = new Map();
function format(tz) {
  if (!formats.has(tz)) {
    formats.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'long',
    }));
  }
  return formats.get(tz);
}

/** The local calendar date ("YYYY-MM-DD"), hour, minute and weekday ("wednesday") of [ms] in [tz]. */
export function localParts(ms, tz) {
  const p = Object.fromEntries(format(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: p.weekday.toLowerCase(),
  };
}

/** The instant (ms) of local midnight at the start of [date] in [tz]. DST-safe. */
export function localMidnight(date, tz) {
  const target = Date.parse(`${date}T00:00:00Z`);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = localParts(guess, tz);
    const shown = Date.parse(`${p.date}T${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}Z`);
    guess += target - shown;
  }
  return guess;
}

/** [date] plus [n] days ("YYYY-MM-DD"). */
export function addDays(date, n) {
  return new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** "wednesday" for a "YYYY-MM-DD". */
export function weekdayOf(date) {
  return WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
}

/** Day of the year (1–365) in a 365-day numbering: in a leap year 29 Feb shares 28 Feb's number. */
export function dayOfYear365(date) {
  const [y, m, d] = date.split('-').map(Number);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  let n = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
  if (leap && m > 2) n -= 1;
  if (leap && m === 2 && d === 29) n -= 1;
  return n;
}

/**
 * A page's time text to schema form: "8:00am", "8:00 AM", "2:00 pm" → "08:00", "14:00";
 * "+10min.", "+ 10 min" → "+10"; "13:05" → "13:05". [assumePm] turns a bare 1:00–7:59 into the
 * afternoon (used for Jumu'ah lists like "1st Salah@12:15 2nd Salah@1:00"). Anything else → null.
 */
export function normTime(text, { assumePm = false } = {}) {
  if (text == null) return null;
  const t = String(text).replace(/&nbsp;/g, ' ').trim().toLowerCase();
  if (!t) return null;
  let m = t.match(/^\+\s*(\d{1,3})\s*(m|min|mins|minute|minutes)?\.?$/);
  if (m) return `+${Number(m[1])}`;
  m = t.match(/^(\d{1,2})[:.](\d{2})\s*([ap])\.?\s*m\.?$/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 1 || h > 12 || min > 59) return null;
    if (m[3] === 'p' && h !== 12) h += 12;
    if (m[3] === 'a' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    if (assumePm && h >= 1 && h < 8) h += 12;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  return null;
}

/** "HH:MM" → minutes after midnight. */
export function toMin(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
