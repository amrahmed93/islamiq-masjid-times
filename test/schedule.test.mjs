// The due-check across a week, in both modes, and the success / stop rules.
// Calgary (America/Edmonton) is UTC−6 all year from March 2026 (Alberta's permanent time; tzdata
// 2026e): local midnight = 06:00Z. 2026-12-02 is a Wednesday.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDue, decide, cycleStartDate, modeOf } from '../lib/schedule.mjs';
import { localMidnight, localParts } from '../lib/time.mjs';

const tz = 'America/Edmonton';
const daily = { id: 'd', enabled: true, updateWeekday: null, timeZone: tz };
const weekly = { id: 'w', enabled: true, updateWeekday: 'wednesday', timeZone: tz };
const at = (iso) => Date.parse(iso);
const local = (date, hhmm) => localMidnight(date, tz) + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000;

test('time helpers: local midnight and weekday in Calgary, DST-safe', () => {
  assert.equal(new Date(localMidnight('2026-12-02', tz)).toISOString(), '2026-12-02T06:00:00.000Z');
  assert.equal(new Date(localMidnight('2027-07-01', tz)).toISOString(), '2027-07-01T06:00:00.000Z');
  // A zone that still changes clocks: Toronto, EST in December, EDT in July, DST starts 2027-03-14.
  assert.equal(new Date(localMidnight('2026-12-02', 'America/Toronto')).toISOString(), '2026-12-02T05:00:00.000Z');
  assert.equal(new Date(localMidnight('2027-07-01', 'America/Toronto')).toISOString(), '2027-07-01T04:00:00.000Z');
  assert.equal(new Date(localMidnight('2027-03-14', 'America/Toronto')).toISOString(), '2027-03-14T05:00:00.000Z');
  assert.equal(new Date(localMidnight('2027-03-15', 'America/Toronto')).toISOString(), '2027-03-15T04:00:00.000Z');
  assert.equal(localParts(at('2026-12-03T05:59:00Z'), tz).date, '2026-12-02');
  assert.equal(localParts(at('2026-12-02T19:00:00Z'), tz).weekday, 'wednesday');
});

test('modes: null weekday = daily, a name = weekly', () => {
  assert.equal(modeOf(daily), 'daily');
  assert.equal(modeOf(weekly), 'weekly');
  assert.throws(() => cycleStartDate(Date.now(), { ...weekly, updateWeekday: 'wed' }));
});

test('disabled masjids are never due', () => {
  assert.equal(isDue(Date.now(), { ...daily, enabled: false }).due, false);
});

test('weekly: cycle starts on the last update weekday (Wed) for every day of the week', () => {
  const expect = { '2026-12-01': '2026-11-25', '2026-12-02': '2026-12-02', '2026-12-03': '2026-12-02', '2026-12-06': '2026-12-02', '2026-12-08': '2026-12-02', '2026-12-09': '2026-12-09' };
  for (const [day, cycle] of Object.entries(expect)) assert.equal(cycleStartDate(local(day, '12:00'), weekly), cycle, day);
});

test('weekly: due across a week — hourly on Wed until success, then quiet until next Wed 00:00', () => {
  const st = { lastSuccessAt: new Date(local('2026-11-25', '09:00')).toISOString() }; // last week's success
  // Tuesday: last week's success covers it.
  assert.equal(isDue(local('2026-12-01', '22:00'), weekly, st).due, false);
  // Wednesday 00:07: due.
  assert.equal(isDue(local('2026-12-02', '00:07'), weekly, st).due, true);
  // Tried at 00:07, 30 min later: not yet (once an hour). An hour later: due again.
  const tried = { ...st, lastAttemptAt: new Date(local('2026-12-02', '00:07')).toISOString() };
  assert.equal(isDue(local('2026-12-02', '00:37'), weekly, tried).due, false);
  assert.equal(isDue(local('2026-12-02', '01:07'), weekly, tried).due, true);
  // Success at 10:07 Wed: nothing until next Wed.
  const ok = { lastAttemptAt: new Date(local('2026-12-02', '10:07')).toISOString(), lastSuccessAt: new Date(local('2026-12-02', '10:07')).toISOString() };
  for (const [d, h] of [['2026-12-02', '11:07'], ['2026-12-02', '23:07'], ['2026-12-03', '00:07'], ['2026-12-05', '12:00'], ['2026-12-08', '23:59']]) {
    assert.equal(isDue(local(d, h), weekly, ok).due, false, `${d} ${h}`);
  }
  assert.equal(isDue(local('2026-12-09', '00:07'), weekly, ok).due, true);
});

test('weekly: no success on Wed → keeps trying hourly on Thu and later (never stops early)', () => {
  const st = { lastSuccessAt: new Date(local('2026-11-25', '09:00')).toISOString(), lastAttemptAt: new Date(local('2026-12-03', '05:07')).toISOString() };
  assert.equal(isDue(local('2026-12-03', '06:07'), weekly, st).due, true);
});

test('daily: one check a day — due at the first run of each local day, quiet after the day\'s success', () => {
  const ok = { lastAttemptAt: new Date(local('2026-12-02', '00:07')).toISOString(), lastSuccessAt: new Date(local('2026-12-02', '00:07')).toISOString() };
  assert.equal(isDue(local('2026-12-02', '01:07'), daily, ok).due, false);
  assert.equal(isDue(local('2026-12-02', '23:59'), daily, ok).due, false);
  assert.equal(isDue(local('2026-12-03', '00:07'), daily, ok).due, true);
  // Every day of the week behaves the same.
  for (const d of ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']) assert.equal(isDue(local(d, '00:07'), daily, ok).due, true, d);
  // A failed day retries hourly that day.
  const failed = { lastSuccessAt: ok.lastSuccessAt, lastAttemptAt: new Date(local('2026-12-03', '00:07')).toISOString() };
  assert.equal(isDue(local('2026-12-03', '00:40'), daily, failed).due, false);
  assert.equal(isDue(local('2026-12-03', '01:07'), daily, failed).due, true);
});

test('success rules: incomplete never succeeds; daily = complete; weekly = complete and new', () => {
  const now = local('2026-12-02', '10:00');
  assert.equal(decide({ nowMs: now, cfg: daily, complete: false, changed: true }).success, false);
  assert.equal(decide({ nowMs: now, cfg: weekly, complete: false, changed: true }).success, false);
  assert.equal(decide({ nowMs: now, cfg: daily, complete: true, changed: false }).success, true);
  assert.equal(decide({ nowMs: now, cfg: weekly, complete: true, changed: true }).success, true);
  assert.equal(decide({ nowMs: now, cfg: weekly, complete: true, changed: false }).success, false);
});

test('stop rule: complete but unchanged all update day counts as success from 23:00, or after the day', () => {
  assert.equal(decide({ nowMs: local('2026-12-02', '22:07'), cfg: weekly, complete: true, changed: false }).success, false);
  assert.equal(decide({ nowMs: local('2026-12-02', '23:07'), cfg: weekly, complete: true, changed: false }).success, true);
  assert.equal(decide({ nowMs: local('2026-12-03', '00:07'), cfg: weekly, complete: true, changed: false }).success, true);
  // …but an incomplete page after the day still does not.
  assert.equal(decide({ nowMs: local('2026-12-03', '00:07'), cfg: weekly, complete: false, changed: false }).success, false);
});
