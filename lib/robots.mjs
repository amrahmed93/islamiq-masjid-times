// A small robots.txt check (RFC 9309): the group for our product token, else "*"; the longest
// matching Allow/Disallow wins, and Allow wins a tie. "*" and "$" are supported.
// No robots.txt (404/410 and other 4xx) means everything is allowed. A 401/403, a 5xx or a network
// failure means we do not fetch (a bot wall answers 403, and we never try to get past one).

export const PRODUCT = 'masjid-times';

export function parseRobots(text, product = PRODUCT) {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && product.toLowerCase().startsWith(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules).filter((r) => r.path !== '');
}

function matches(pattern, path) {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`).test(path);
}

export function isAllowed(rules, path) {
  let best = null;
  for (const r of rules) {
    if (!matches(r.path, path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

/** Checks [url] against its site's robots.txt, fetched once per origin per run. */
export function robotsChecker(fetchText) {
  const cache = new Map();
  return async (url) => {
    const u = new URL(url);
    if (!cache.has(u.origin)) {
      cache.set(u.origin, (async () => {
        try {
          const { status, text } = await fetchText(`${u.origin}/robots.txt`);
          if (status >= 200 && status < 300) return { rules: parseRobots(text) };
          if (status === 401 || status === 403 || status >= 500) return { blocked: `robots.txt answered ${status}` };
          return { rules: [] };
        } catch (e) {
          return { blocked: `robots.txt unreachable (${e.message})` };
        }
      })());
    }
    const r = await cache.get(u.origin);
    if (r.blocked) return { ok: false, why: r.blocked };
    return isAllowed(r.rules, u.pathname + u.search) ? { ok: true } : { ok: false, why: 'disallowed by robots.txt' };
  };
}
