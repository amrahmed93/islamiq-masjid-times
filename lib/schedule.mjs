// When to scrape a masjid (the due-check) and when a scrape counts as a success (PLAN §7, Feature B).
//
// Two modes, chosen by `updateWeekday` in masjids.json:
// - Weekly ("wednesday" …): from local midnight of that weekday, try every hour until a scrape
//   succeeds, then leave the masjid alone until the same weekday next week. Success = complete
//   AND new (changed content or a newer "week of"). A page that stays complete but unchanged
//   all of the update day counts as success once that day is over (from 23:00 local, or any
//   later run).
// - Daily (null, the default until S25): one check a day. The first complete scrape of the
//   local day is the day's success (a day's times need not differ from yesterday's); if it fails
//   or is incomplete, it is retried hourly that day, under the same never-erase rules.
// In both modes a masjid is fetched at most once an hour.

import { WEEKDAYS, localParts, localMidnight, addDays } from './time.mjs';

export const MIN_GAP_MS = 55 * 60_000; // "at most once an hour", with slack for cron jitter
export const END_OF_DAY_HOUR = 23;     // unchanged-but-complete counts as success from this hour

/** "daily" or "weekly". */
export function modeOf(cfg) {
  return cfg.updateWeekday == null ? 'daily' : 'weekly';
}

/** The local date on which the current cycle began: today (daily), or the last update weekday on or before today. */
export function cycleStartDate(nowMs, cfg) {
  const today = localParts(nowMs, cfg.timeZone).date;
  if (modeOf(cfg) === 'daily') return today;
  const want = WEEKDAYS.indexOf(String(cfg.updateWeekday).toLowerCase());
  if (want < 0) throw new Error(`${cfg.id}: updateWeekday "${cfg.updateWeekday}" is not a weekday name`);
  const todayIdx = WEEKDAYS.indexOf(localParts(nowMs, cfg.timeZone).weekday);
  return addDays(today, -((todayIdx - want + 7) % 7));
}

/** Is [cfg] due at [nowMs], given its state entry [st]? → { due, reason } */
export function isDue(nowMs, cfg, st = {}) {
  if (!cfg.enabled) return { due: false, reason: 'disabled' };
  const cycle = cycleStartDate(nowMs, cfg);
  const cycleStart = localMidnight(cycle, cfg.timeZone);
  if (st.lastSuccessAt && Date.parse(st.lastSuccessAt) >= cycleStart) {
    return { due: false, reason: `done for the cycle starting ${cycle}` };
  }
  if (st.lastAttemptAt && nowMs - Date.parse(st.lastAttemptAt) < MIN_GAP_MS) {
    return { due: false, reason: 'tried less than an hour ago' };
  }
  return { due: true, reason: `${modeOf(cfg)} cycle ${cycle}, no success yet` };
}

/**
 * Does this attempt end the cycle? → { success, why }
 * [complete]: every required slot filled and believable. [changed]: content differs from the
 * last accepted scrape (or a newer weekOf).
 */
export function decide({ nowMs, cfg, complete, changed }) {
  if (!complete) return { success: false, why: 'incomplete' };
  if (modeOf(cfg) === 'daily') return { success: true, why: 'complete (daily check)' };
  if (changed) return { success: true, why: 'complete and new' };
  const cycle = cycleStartDate(nowMs, cfg);
  const p = localParts(nowMs, cfg.timeZone);
  if (p.date > cycle || p.hour >= END_OF_DAY_HOUR) return { success: true, why: 'complete, unchanged all update day' };
  return { success: false, why: 'complete but unchanged; retry next hour' };
}
