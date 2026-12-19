// Live Husker news for The Cornfield.
// Pulls recent headlines from Google News RSS, keeps only free (no-paywall) outlets,
// sorts them by sport, and caches the result at Vercel's edge for 10 minutes.

const FREE = [
  'huskers.com', 'si.com', 'cornhuskerswire.usatoday.com', 'huskercorner.com',
  'cornnation.com', '1011now.com', 'ketv.com', 'wowt.com', 'klkntv.com', 'klin.com',
  'espn.com', 'sports.yahoo.com', 'dailynebraskan.com', 'huskermax.com', 'nebraska.tv',
  'foxsports.com', 'cbssports.com', 'bigten.org', 'btn.com', 'ncaa.com'
];
// On3 (incl. HuskerOnline / Inside Nebraska) is handled separately by fetchOn3 below,
// which only keeps stories whose full text is free in On3's own feed.
const BLOCKED = [
  'omaha.com', 'journalstar.com', 'hailvarsity.com', '247sports.com', 'on3.com',
  'huskeronline.com', 'theathletic.com', 'nytimes.com'
];
const ON3_FEED = 'https://www.on3.com/teams/nebraska-cornhuskers/feed/';
const ON3_MIN_WORDS = 150; // paid stories carry only a teaser or a premium notice

const SITES = ['huskers.com', 'si.com', 'cornhuskerswire.usatoday.com', 'huskercorner.com',
  'cornnation.com', '1011now.com', 'ketv.com', 'wowt.com', 'klkntv.com', 'espn.com',
  'sports.yahoo.com', 'dailynebraskan.com', 'huskermax.com'];
const SITE_FILTER = '(' + SITES.map(s => 'site:' + s).join(' OR ') + ')';

const SPORTS = [
  { s: 'Football', q: 'Nebraska (Huskers OR Cornhuskers) football', drop: /volleyball|basketball|hoops|women's/i },
  { s: 'Volleyball', q: 'Nebraska Huskers volleyball', drop: /football|basketball|hoops/i },
  { s: "Men's hoops", q: 'Nebraska Huskers basketball (Hoiberg OR men)', drop: /women|volleyball|football/i }
];

const MAX_AGE_DAYS = 10;

// Decide the sport from the headline itself; the search it came from is only a fallback.
const OTHER = /flag football|wrestl|softball|baseball|soccer|golf|track and field|cross country|swim|diving|gymnast|bowling|tennis|rifle|beach volleyball/i;
const WOMENS_HOOPS = /women'?s (basketball|hoops)|amy williams|natalie potts|britt prince|logan nissley|jessica petrie/i;
const HOOPS = /basketball|hoops|hoiberg|nebrasketball|pinnacle bank arena|sandfort|frager|march madness|ncaa tournament|3-point|three-point|\b(?:[6-9]\d|1[0-4]\d)-(?:[4-9]\d|1[0-4]\d)\b/i;
const VOLLEY = /volleyball|busboom|harper murray|john cook arena|bob devaney|\bavca\b|setter|outside hitter|middle blocker|libero|\blovb\b|supernovas|bergen reilly|andi jackson|choboy|skyler pierce|ryan hunter|(?:three|four|five)-set|sweep|regional (?:semi)?final/i;
const FOOTBALL = /football|rhule|bowl|kinnick|coordinator|recruit|commit|portal|raiola|colandrea|blackshirt|memorial stadium|signing day|\b(?:oc|dc|qb|cfp|wr|rb|te|ol|dl|lb|db|cb|edge)\b|quarterback|receiver|lineman|linebacker|tight end|running back|cornerback|safety|kicker|punter|offense|offensive|defense|defensive|touchdown|playoff|signee|pryce tracy|aurich|dannen|reliaquest|spring game|depth chart/i;

// Husker-only outlets are always on topic; for general outlets the headline must be about Nebraska.
const HUSKER_SITES = ['huskers.com', 'cornnation.com', 'huskercorner.com', 'cornhuskerswire.usatoday.com', 'dailynebraskan.com', 'huskermax.com'];
const NEBRASKA = /nebraska|husker|cornhusker|big red|nebrasketball|rhule|hoiberg|busboom|harper murray|raiola|memorial stadium|john cook arena/i;
const OFF_TOPIC = /high school|prep football|state rankings|girls basketball|boys basketball/i;
// Section pages, shop listings and the like that sometimes come through as stories.
const JUNK = /^home page|^nebraska cornhuskers on si$|news, stats & fan|t-shirt|jersey for sale|\bschedule$|^gallery:|tickets|latest prices|stats & leaders|odds,|betting|prediction, pick/i;
// A headline with no sport words of its own can take the sport of the search it came from,
// but only if that search was the only one to find it and the headline is clearly about the Huskers.
const HUSKER_WORDS = /husker|cornhusker|nebrasketball|big red/i;

function classify(title, fallback) {
  if (OTHER.test(title) || WOMENS_HOOPS.test(title)) return null;
  if (HOOPS.test(title)) return /women/i.test(title) ? null : "Men's hoops";
  if (VOLLEY.test(title)) return 'Volleyball';
  if (FOOTBALL.test(title)) return 'Football';
  return null; // headline doesn't clearly name a sport we cover: skip it
}

const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .trim();

const tag = (xml, name) => {
  const m = xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>'));
  return m ? decode(m[1]) : '';
};

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const matches = (host, list) => list.some(d => host === d || host.endsWith('.' + d));

async function fetchSport({ s, q, drop }, days = MAX_AGE_DAYS, sites = true) {
  const url = 'https://news.google.com/rss/search?q=' +
    encodeURIComponent(q + (sites ? ' ' + SITE_FILTER : '') + ' when:' + days + 'd') +
    '&hl=en-US&gl=US&ceid=US:en';
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'TheCornfield/1.0' } });
    if (!r.ok) return [];
    const xml = await r.text();
    const out = [];
    for (const chunk of xml.split('<item>').slice(1)) {
      const item = chunk.split('</item>')[0];
      const link = tag(item, 'link');
      const srcMatch = item.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/);
      const srcUrl = srcMatch ? decode(srcMatch[1]) : '';
      const srcName = srcMatch ? decode(srcMatch[2]) : '';
      const host = hostOf(srcUrl);
      if (!host || !matches(host, FREE) || matches(host, BLOCKED)) continue;
      let title = tag(item, 'title');
      if (srcName && title.endsWith(' - ' + srcName)) title = title.slice(0, -(srcName.length + 3));
      if (!title || /\.(pdf|docx?|xlsx?)$/i.test(title) || OFF_TOPIC.test(title) || JUNK.test(title)) continue;
      if (!matches(host, HUSKER_SITES) && !NEBRASKA.test(title)) continue;
      if (OTHER.test(title) || WOMENS_HOOPS.test(title) || /women/i.test(title)) continue;
      let sport = classify(title);
      // Unclassified: remember which search found it; the handler decides below.
      const maybe = !sport && !drop.test(title) && (matches(host, HUSKER_SITES) || HUSKER_WORDS.test(title)) ? s : null;
      if (!sport && !maybe) continue;
      const when = new Date(tag(item, 'pubDate'));
      if (isNaN(when) || Date.now() - when > MAX_AGE_DAYS * 864e5) continue;
      if (!link.startsWith('https://')) continue;
      out.push({ s: sport, maybe, h: title, src: srcName || host, u: link, d: when.toISOString(), p: '' });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

// On3's Nebraska feed carries the full article for free stories and only a teaser
// (or a "This is premium content" notice) for paid ones, so the word count tells them apart.
async function fetchOn3() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(ON3_FEED, { signal: ctrl.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; TheCornfield/1.0)' } });
    if (!r.ok) return [];
    const xml = await r.text();
    const out = [];
    for (const chunk of xml.split('<item>').slice(1)) {
      const item = chunk.split('</item>')[0];
      const body = tag(item, 'content:encoded');
      if (/premium content/i.test(body)) continue;
      const words = body.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
      if (words < ON3_MIN_WORDS) continue;
      const title = tag(item, 'title');
      const link = tag(item, 'link').replace('https://on3.com/', 'https://www.on3.com/');
      if (!title || !link.startsWith('https://') || OFF_TOPIC.test(title)) continue;
      const teamStory = link.includes('/teams/nebraska-cornhuskers/');
      if (!teamStory && !NEBRASKA.test(title)) continue;
      const cats = (item.match(/<category>[\s\S]*?<\/category>/g) || []).map(c => decode(c.replace(/<\/?category>/g, '')));
      // Use On3's own sport tag when the headline doesn't name the sport.
      const tagged = cats.some(c => / Volleyball$/.test(c)) ? 'Volleyball'
        : cats.some(c => / Basketball$/.test(c)) ? "Men's hoops"
        : cats.some(c => / Football( Recruiting)?$/.test(c)) ? 'Football' : null;
      if (OTHER.test(title) || WOMENS_HOOPS.test(title) || /women/i.test(title)) continue;
      const sport = classify(title, null) || tagged;
      if (!sport) continue;
      const when = new Date(tag(item, 'pubDate'));
      if (isNaN(when) || Date.now() - when > MAX_AGE_DAYS * 864e5) continue;
      const src = cats.some(c => /^HuskerOnline/.test(c)) ? 'HuskerOnline (On3)'
        : cats.some(c => /^Inside Nebraska/.test(c)) ? 'Inside Nebraska (On3)' : 'On3';
      out.push({ s: sport, h: title, src, u: link, d: when.toISOString(), p: '' });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

module.exports = async (req, res) => {
  // Google returns its 100 most relevant results and quietly ignores the date limit when the
  // query carries the long site list, so brand-new stories can miss the cut. A second search per
  // sport covers just the last two days without the site list; the FREE check below still applies.
  const lists = await Promise.all([...SPORTS.map(x => fetchSport(x)), ...SPORTS.map(x => fetchSport(x, 2, false)), fetchOn3()]);
  // Headlines that named no sport: keep one only if exactly one sport's search found it.
  const found = new Map();
  for (const list of lists) for (const x of list) if (!x.s) {
    const k = x.h.toLowerCase();
    (found.get(k) || found.set(k, new Set()).get(k)).add(x.maybe);
  }
  for (const list of lists) for (let i = list.length - 1; i >= 0; i--) {
    const x = list[i];
    if (x.s) { delete x.maybe; continue; }
    const by = found.get(x.h.toLowerCase());
    if (by && by.size === 1) { x.s = x.maybe; delete x.maybe; } else list.splice(i, 1);
  }
  const seen = new Set();
  const stories = [];
  for (const list of lists) {
    let n = 0;
    for (const x of list.sort((a, b) => b.d.localeCompare(a.d))) {
      const key = x.h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (seen.has(key) || n >= 14) continue;
      seen.add(key);
      stories.push(x);
      n++;
    }
  }
  stories.sort((a, b) => b.d.localeCompare(a.d));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=3600');
  res.status(200).send(JSON.stringify({ updated: new Date().toISOString(), count: stories.length, stories }));
};

// Shared with api/portal.js so both use the same free-outlet rules.
module.exports.lib = { FREE, BLOCKED, SITE_FILTER, HUSKER_SITES, NEBRASKA, OFF_TOPIC, OTHER, WOMENS_HOOPS, classify, decode, tag, hostOf, matches };
