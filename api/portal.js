// Transfer portal tracker for The Cornfield.
// Three parts:
//   1. api/_portal.json, a hand-kept list of Husker moves (every sport we cover), each linked to a free source.
//   2. Football entries from CollegeFootballData.com, merged in when the CFBD_KEY env var is set
//      (free key at https://collegefootballdata.com/key). Without it, the hand-kept list stands alone.
//   3. Recent portal headlines from the same free outlets the news feed uses.
// Cached at Vercel's edge for 30 minutes.

const curated = require('./_portal.json');
const { SITE_FILTER, FREE, BLOCKED, HUSKER_SITES, NEBRASKA, OFF_TOPIC, OTHER, WOMENS_HOOPS, classify, decode, tag, hostOf, matches } = require('./news.js').lib;

const PORTAL = /portal|transfer/i;
const MAX_AGE_DAYS = 21;
const MAX_NEWS = 12;

async function get(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, ...opts, headers: { 'user-agent': 'TheCornfield/1.0', ...(opts.headers || {}) } });
    return r.ok ? r : null;
  } catch { return null; } finally { clearTimeout(t); }
}

// Football season the portal feeds into: December 2026 and spring 2027 are both the 2027 class.
const portalYear = () => { const n = new Date(); return n.getUTCMonth() >= 7 ? n.getUTCFullYear() + 1 : n.getUTCFullYear(); };

async function fromCfbd() {
  const key = process.env.CFBD_KEY;
  if (!key) return [];
  const r = await get('https://api.collegefootballdata.com/player/portal?year=' + portalYear(), {
    headers: { authorization: 'Bearer ' + key, accept: 'application/json' }
  });
  if (!r) return [];
  try {
    const rows = await r.json();
    return (Array.isArray(rows) ? rows : [])
      .filter(p => p && (p.origin === 'Nebraska' || p.destination === 'Nebraska') && p.origin !== p.destination)
      .map(p => {
        const out = p.origin === 'Nebraska';
        return {
          s: 'Football',
          dir: out ? 'out' : 'in',
          name: [p.firstName, p.lastName].filter(Boolean).join(' ').trim(),
          pos: p.position || '',
          yr: '',
          stars: Number(p.stars) || 0,
          status: out ? (p.destination ? 'Committed' : 'Entered') : 'Committed',
          school: (out ? p.destination : p.origin) || '',
          d: p.transferDate ? String(p.transferDate).slice(0, 10) : '',
          src: '', u: ''
        };
      })
      .filter(p => p.name);
  } catch { return []; }
}

// How far along a move is. A hand-kept Withdrew always stands.
const rank = st => /withdr/i.test(st) ? 9 : /sign/i.test(st) ? 3 : /commit/i.test(st) ? 2 : /entered/i.test(st) ? 1 : 0;

const key = p => p.s + '|' + p.name.toLowerCase().replace(/[^a-z]/g, '');

function merge(hand, auto) {
  const byKey = new Map();
  for (const p of auto) byKey.set(key(p), p);
  for (const p of hand) {
    const a = byKey.get(key(p));
    if (!a) { byKey.set(key(p), p); continue; }
    // The hand-kept entry wins and fills in its source link, but the data feed fills blanks
    // (stars, school) and can move a player further along (entered, then committed) and later in date.
    const m = { ...a, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v != null)) };
    if (rank(a.status) > rank(p.status)) m.status = a.status;
    if ((a.d || '') > (p.d || '')) m.d = a.d;
    byKey.set(key(p), m);
  }
  return [...byKey.values()];
}

const NEWS_QUERIES = [
  { s: 'Football', q: 'Nebraska (Huskers OR Cornhuskers) football ("transfer portal" OR transfer)' },
  { s: 'Volleyball', q: 'Nebraska Huskers volleyball ("transfer portal" OR transfer)' },
  { s: "Men's hoops", q: 'Nebraska Huskers basketball (Hoiberg OR men) ("transfer portal" OR transfer)' }
];

async function portalNews(players) {
  // A headline naming a player on the tracker takes that player's sport.
  const named = title => { const t = title.toLowerCase(); const p = players.find(x => t.includes(x.name.toLowerCase())); return p ? p.s : null; };
  // Google ignores the date limit when the long site list is in the query, so also run each
  // search for the last 3 days without it (the FREE check below still applies).
  const runs = [...NEWS_QUERIES.map(x => ({ ...x, sites: true, days: MAX_AGE_DAYS })), ...NEWS_QUERIES.map(x => ({ ...x, sites: false, days: 3 }))];
  const lists = await Promise.all(runs.map(async ({ s, q, sites, days }) => {
    const r = await get('https://news.google.com/rss/search?q=' +
      encodeURIComponent(q + (sites ? ' ' + SITE_FILTER : '') + ' when:' + days + 'd') + '&hl=en-US&gl=US&ceid=US:en');
    if (!r) return [];
    const xml = await r.text();
    const out = [];
    for (const chunk of xml.split('<item>').slice(1)) {
      const item = chunk.split('</item>')[0];
      const link = tag(item, 'link');
      const m = item.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/);
      const srcUrl = m ? decode(m[1]) : '', srcName = m ? decode(m[2]) : '';
      const host = hostOf(srcUrl);
      if (!host || !matches(host, FREE) || matches(host, BLOCKED)) continue;
      let title = tag(item, 'title');
      if (srcName && title.endsWith(' - ' + srcName)) title = title.slice(0, -(srcName.length + 3));
      if (!title || !PORTAL.test(title) || OFF_TOPIC.test(title) || OTHER.test(title) || WOMENS_HOOPS.test(title)) continue;
      if (!matches(host, HUSKER_SITES) && !NEBRASKA.test(title)) continue;
      if (!link.startsWith('https://')) continue;
      const when = new Date(tag(item, 'pubDate'));
      if (isNaN(when) || Date.now() - when > MAX_AGE_DAYS * 864e5) continue;
      // Sport: a named player first, then the headline's own words, then the search it came from.
      const sport = named(title) || (/volleyball|basketball|hoops|football/i.test(title) ? classify(title) : null) || s;
      out.push({ s: sport, h: title, src: srcName.split(' | ')[0].trim() || host, u: link, d: when.toISOString() });
    }
    return out;
  }));
  const seen = new Set(), out = [];
  for (const x of lists.flat().sort((a, b) => b.d.localeCompare(a.d))) {
    const k = x.h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out.slice(0, MAX_NEWS);
}

module.exports = async (req, res) => {
  const players = merge(curated.players || [], await fromCfbd())
    .sort((a, b) => (b.d || '').localeCompare(a.d || '') || a.name.localeCompare(b.name));
  const news = await portalNews(players);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=7200');
  res.status(200).send(JSON.stringify({
    updated: new Date().toISOString(),
    cfbd: !!process.env.CFBD_KEY,
    windows: curated.windows || [],
    players,
    news
  }));
};
