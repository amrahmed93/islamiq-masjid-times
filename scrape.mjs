#!/usr/bin/env node
// masjid-times: scrape each due masjid, merge (never erase), and write public/<id>.json and
// public/index.json. Run hourly by .github/workflows/scrape.yml; exits in about a second when
// nothing is due.
//
//   node scrape.mjs                       normal run (network)
//   node scrape.mjs --now 2026-12-02T15:00:00Z   pretend it is that time
//   node scrape.mjs --offline test/snapshots     read pages from saved files (map.json), no network
//   node scrape.mjs --only maryam-masjid --force  scrape one masjid even if not due
//   node scrape.mjs --root <dir>          where state.json and public/ live (default: this folder)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDue, decide, modeOf } from './lib/schedule.mjs';
import { mergeScrape, statusOf, emptyFile, ParserBroken } from './lib/merge.mjs';
import { localParts } from './lib/time.mjs';
import { robotsChecker } from './lib/robots.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const USER_AGENT = process.env.MASJID_TIMES_UA || 'Mozilla/5.0 (compatible; masjid-times/1.0)';
const MAX_BYTES = 3_000_000;

async function readJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(await readFile(path, 'utf8'));
}

async function writeJsonIfChanged(path, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (existsSync(path) && (await readFile(path, 'utf8')) === text) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return true;
}

/** fetch → { status, text }, with our User-Agent, a timeout and a size cap. */
export async function netFetch(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error(`page over ${MAX_BYTES} bytes`);
  return { status: res.status, text };
}

/** Reads pages from a snapshot folder: <dir>/map.json maps URL → file name. Robots: always allowed. */
export async function offlineFetcher(dir) {
  const map = await readJson(join(dir, 'map.json'), {});
  return async (url) => {
    if (url.endsWith('/robots.txt')) return { status: 404, text: '' };
    const file = map[url];
    if (!file) throw new Error(`offline: no snapshot for ${url}`);
    return { status: 200, text: await readFile(join(dir, file), 'utf8') };
  };
}

/**
 * One run. Options: { root, nowMs, fetchText, only, force, log }.
 * Returns { due: [...ids], results: {id: {...}}, wrote: [...paths] }.
 */
export async function run({ root = HERE, nowMs = Date.now(), fetchText = netFetch, only = null, force = false, log = console.log } = {}) {
  const config = await readJson(join(HERE, 'masjids.json'), null);
  const configList = (await readJson(join(root, 'masjids.json'), config)).masjids;
  const statePath = join(root, 'state.json');
  const state = await readJson(statePath, {});
  const robots = robotsChecker(fetchText);
  const nowIso = new Date(nowMs).toISOString();
  const out = { due: [], results: {}, wrote: [] };

  for (const cfg of configList) {
    if (only && cfg.id !== only) continue;
    const st = state[cfg.id] ?? {};
    const d = isDue(nowMs, cfg, st);
    if (!d.due && !(force && cfg.enabled)) { log(`${cfg.id}: skip (${d.reason})`); continue; }
    if (!cfg.parser) { log(`${cfg.id}: enabled but has no parser; skipped`); continue; }
    out.due.push(cfg.id);
    const today = localParts(nowMs, cfg.timeZone).date;
    const filePath = join(root, 'public', `${cfg.id}.json`);
    const prev = await readJson(filePath, null);
    st.lastAttemptAt = nowIso;

    // Fetch every page (robots first). A fetch failure is not a parser failure: keep everything.
    const pages = {};
    let fetchError = null;
    for (const [name, url] of Object.entries(cfg.pages ?? {})) {
      const r = await robots(url);
      if (!r.ok) { fetchError = `${url}: ${r.why}`; break; }
      try {
        const { status, text } = await fetchText(url);
        if (status !== 200) { fetchError = `${url}: HTTP ${status}`; break; }
        pages[name] = text;
      } catch (e) { fetchError = `${url}: ${e.message}`; break; }
    }

    let file;
    let result;
    if (fetchError) {
      file = prev ?? emptyFile(cfg);
      result = { outcome: 'fetch-failed', why: fetchError };
      file.status = statusOf({ broken: false, acceptedAt: file.acceptedAt, nowMs, mode: modeOf(cfg) });
    } else {
      let scrape = null;
      let brokenWhy = null;
      try {
        const parser = await import(`./parsers/${cfg.parser}.mjs`);
        scrape = parser.parse(pages, { today, cfg, log: (m) => log(`${cfg.id}: ${m}`) });
      } catch (e) {
        if (!(e instanceof ParserBroken)) log(`${cfg.id}: parser crashed: ${e.stack}`);
        brokenWhy = e.message;
      }
      if (!scrape) {
        file = prev ?? emptyFile(cfg);
        file.status = 'parser-broken';
        result = { outcome: 'parser-broken', why: brokenWhy };
      } else {
        const m = mergeScrape(prev, scrape, cfg, today);
        file = m.file;
        const changed = m.newerWeek || m.hash !== st.lastHash;
        const dec = m.broken ? { success: false, why: 'nothing recognisable' } : decide({ nowMs, cfg, complete: m.complete, changed });
        if (dec.success) { file.acceptedAt = nowIso; st.lastSuccessAt = nowIso; st.lastHash = m.hash; }
        file.status = statusOf({ broken: m.broken, acceptedAt: file.acceptedAt, nowMs, mode: modeOf(cfg) });
        result = { outcome: m.broken ? 'parser-broken' : dec.success ? 'success' : 'retry', why: dec.why, filled: m.report.filled, complete: m.complete, changed, rejected: m.report.rejected };
      }
    }
    file.checkedAt = nowIso;
    st.lastResult = result.outcome;
    state[cfg.id] = st;
    out.results[cfg.id] = result;
    if (await writeJsonIfChanged(filePath, file)) out.wrote.push(filePath);

    const line = `${cfg.id}: ${result.outcome} (${result.why})`;
    if (result.outcome === 'parser-broken') log(`::error title=parser-broken ${cfg.id}::${line}`);
    else if (result.outcome === 'fetch-failed') log(`::warning title=fetch failed ${cfg.id}::${line}`);
    else log(line);
    if (result.rejected && Object.keys(result.rejected).length) log(`${cfg.id}: kept old values for ${JSON.stringify(result.rejected)}`);
  }

  // index.json: enabled masjids that have a file.
  const index = { schema: 1, masjids: [] };
  for (const cfg of configList) {
    if (cfg.enabled && existsSync(join(root, 'public', `${cfg.id}.json`))) {
      index.masjids.push({ id: cfg.id, name: cfg.name, city: cfg.city, file: `${cfg.id}.json` });
    }
  }
  if (await writeJsonIfChanged(join(root, 'public', 'index.json'), index)) out.wrote.push(join(root, 'public', 'index.json'));
  if (out.due.length) await writeJsonIfChanged(statePath, state);
  if (!out.due.length) log('nothing due');
  return out;
}

// CLI
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  console.log(`masjid-times: node ${process.versions.node}, tzdata ${process.versions.tz}`);
  const nowArg = opt('--now');
  const offline = opt('--offline');
  const rootArg = opt('--root');
  run({
    root: rootArg ?? HERE,
    nowMs: nowArg ? Date.parse(nowArg) : Date.now(),
    fetchText: offline ? await offlineFetcher(offline) : netFetch,
    only: opt('--only'),
    force: args.includes('--force'),
  }).catch((e) => { console.error(e); process.exitCode = 1; });
}
