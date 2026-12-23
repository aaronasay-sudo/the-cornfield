// Keeps api/_portal.json current without anyone touching it.
// Run by .github/workflows/portal.yml every few hours (and by hand with `node scripts/portal-update.js`).
//   1. Reads recent Husker portal headlines from free outlets and picks out moves:
//      "<Name> enters / plans to enter the transfer portal", "<Name> commits to <School>",
//      "<School> transfer <Name> commits to Nebraska", "<Name> withdraws / returns to Nebraska".
//   2. If the CFBD_KEY secret is set, merges football portal entries from CollegeFootballData.
// Hand-made entries are never removed; the job only adds players and moves them along.
// Prints what changed; writes the file only when something did.

const fs = require('fs');
const path = require('path');
const { SITE_FILTER, FREE, BLOCKED, HUSKER_SITES, NEBRASKA, OFF_TOPIC, OTHER, WOMENS_HOOPS, classify, decode, tag, hostOf, matches } = require('../api/news.js').lib;

const FILE = path.join(__dirname, '..', 'api', '_portal.json');
const DAYS = 45;
const QUERIES = [
  { s: 'Football', q: 'Nebraska (Huskers OR Cornhuskers) football "transfer portal"' },
  { s: 'Football', q: 'Nebraska football transfer (commits OR commitment OR withdraws OR returning)' },
  { s: 'Volleyball', q: 'Nebraska volleyball "transfer portal"' },
  { s: 'Volleyball', q: 'Nebraska volleyball transfer (commits OR commitment)' },
  { s: "Men's hoops", q: 'Nebraska Huskers basketball (Hoiberg OR men) "transfer portal"' },
  { s: "Men's hoops", q: 'Nebraska basketball Hoiberg transfer (commits OR commitment)' }
];

const W = "[A-Z][A-Za-z'’.-]+";
// Surnames of more than one word: Riley Van Poppel, Amon-Ra St. Brown, Juan De La Cruz.
const PARTICLE = '(?:Van|Von|Vander|Vande|Der|Den|De|Del|Della|Di|Da|Dos|Du|La|Le|St\\.?|Ste\\.?|Ter|Ten)';
const NAME = `(${W}(?: ${W})?(?: (?:Jr\\.|Sr\\.|II|III|IV))?)`;
const NAME2 = `(${W} (?:${PARTICLE} )*${W}(?: (?:Jr\\.|Sr\\.|II|III|IV))?)`; // at least two words
const SCHOOL = "([A-Z][A-Za-z&.'’ -]*?[A-Za-z.])";
const ci = s => '(?:' + s.replace(/[a-z]/g, c => '[' + c + c.toUpperCase() + ']') + ')'; // case-insensitive verbs, case-sensitive names
const RE = {
  enter: new RegExp(NAME2 + ' (' + ci('enters|entered|has entered|is entering|entering|to enter|will enter|plans to enter|intends to enter|set to enter|expected to enter|announces (?:he|she|they) (?:will|is) enter(?:ing)?|(?:announces|announced|declares) (?:his |her |their )?(?:intent|intention|intentions|plans|decision) to enter') + ')\\b'),
  inbound: new RegExp(SCHOOL + ' ' + ci('transfer') + ' ' + NAME2 + ' ' + ci('commits to|commit to|signs with|picks|chooses|lands at') + ' (?:Nebraska|' + ci('the huskers|huskers') + ')'),
  inbound2: new RegExp('(?:Nebraska|' + ci('huskers') + ') ' + ci('lands|land|adds|add|gets|get|nabs|secures') + ' (?:' + ci('commitment from|commit from|pledge from') + ' )?' + SCHOOL + ' ' + ci('transfer') + ' (?:[A-Z]{1,3} )?' + NAME2),
  commit: new RegExp(NAME2 + ' (?:' + ci('is|will|set to|has') + ' )?' + ci('commits to|committed to|commit to|commiting to|committing to|signs with|signed with|transfers to|transferring to|transfer to|announces commitment to|announces transfer to|heads to|headed to|heading to|lands at|lands with|joins|picks|chooses') + ' ' + SCHOOL + '(?=$|[,:;!?]| for | after | over | as | in | from | - )'),
  // Told from the new school's side: "Minnesota adds former Nebraska outside hitter Skyler Pierce".
  dest: new RegExp(SCHOOL + ' ' + ci('adds|lands|gets|signs|nabs|secures|picks up|lands commitment from|gets commitment from') + ' (?:[A-Za-z]+ ){0,2}?(?:Nebraska|' + ci('husker') + ') (?:[A-Za-z]+ ){0,3}?' + NAME2 + '(?=$|[,:;!?]| - | to | for | from | as )'),
  withdraw: new RegExp(NAME2 + ' (' + ci('withdraws|withdrawing|pulls name|removes name|returning to nebraska|will return to nebraska|returns to nebraska|staying at nebraska|stays at nebraska') + ')')
};
// Headlines about other schools' players Nebraska is chasing, not Huskers leaving.
const RECRUITING = /target|visit|offer|interest|eyeing|linked|prediction|could|should|might|watch list|top \d+|best available|rank/i;
const NOT_A_NAME = /^(?:Nebraska|Husker|Huskers|Cornhusker|Big Ten|Big Red|Transfer|Portal|Former|Star|Starting|Senior|Junior|Sophomore|Freshman|Redshirt|Report|Breaking|Matt Rhule|Fred Hoiberg|Dani Busboom|Busboom Kelly)\b|\b(?:Nebraska|Portal|Transfer|Huskers?|Football|Volleyball|Basketball)$/;
const POSWORD = [[/quarterback/i, 'QB'], [/running back/i, 'RB'], [/wide receiver|receiver/i, 'WR'], [/tight end/i, 'TE'], [/offensive lineman|offensive tackle/i, 'OL'], [/defensive lineman|defensive tackle/i, 'DL'], [/defensive end|edge rusher/i, 'EDGE'], [/linebacker/i, 'LB'], [/cornerback/i, 'CB'], [/safety/i, 'S'], [/defensive back/i, 'DB'], [/kicker/i, 'K'], [/punter/i, 'P'], [/outside hitter/i, 'OH'], [/opposite/i, 'OPP'], [/middle blocker/i, 'MB'], [/setter/i, 'S'], [/libero/i, 'L'], [/point guard/i, 'PG'], [/guard/i, 'G'], [/forward/i, 'F'], [/center/i, 'C']];
const POSABBR = /\b(QB|RB|WR|TE|OL|OT|IOL|DL|DT|DE|EDGE|LB|DB|CB|OH|OPP|MB)\b/;
const posOf = t => { const a = t.match(POSABBR); if (a) return a[1]; for (const [re, p] of POSWORD) if (re.test(t)) return p; return ''; };
const clean = n => n.replace(/[’']s$/, '').replace(/^(?:QB|RB|WR|TE|OL|OT|IOL|DL|DT|DE|EDGE|LB|DB|CB|OH|OPP|MB) /, '').trim();
const ROLE = /\b(?:Defensive|Offensive|Lineman|Linemen|Linebacker|Receiver|Quarterback|Back|Guard|Forward|Center|Kicker|Punter|Hitter|Setter|Blocker|Libero|Twins|Brothers|Star|Coach|Coordinator|Transfer|Outfielder|Pitcher)\b/;
// "Van Poppel" alone is a surname, not a full name; skip it rather than list the player twice.
const SURNAME_ONLY = new RegExp('^' + PARTICLE + ' (?:' + PARTICLE + ' )*' + W + '$');
// "Jacory Barney Jr. Announces Intent to Enter": headline words are never part of a name.
const HEADLINE_WORD = /\b(?:Announces?|Announced|Intent|Intention|Intentions|Intends|Plans?|Planning|Decision|Decides|Declares|Enters?|Entering|Expected|Reportedly|Officially|Will|Set)\b/i;
const okName = n => n && !HEADLINE_WORD.test(n) && !SURNAME_ONLY.test(n) && n.length <= 40 && !NOT_A_NAME.test(n) && !ROLE.test(n);
// Same player with or without the suffix: "Jacory Barney" is "Jacory Barney Jr."
const norm = n => n.replace(/\s+(?:Jr\.?|Sr\.?|II|III|IV)$/i, '').toLowerCase().replace(/[^a-z]/g, '');
const key = p => p.s + '|' + norm(p.name);
const rank = st => /withdr/i.test(st) ? 9 : /sign/i.test(st) ? 3 : /commit/i.test(st) ? 2 : /entered/i.test(st) ? 1 : 0;
const isNebraska = s => /^(?:nebraska|the huskers|huskers|cornhuskers)$/i.test(s.trim());

async function get(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, ...opts, headers: { 'user-agent': 'TheCornfield/1.0', ...(opts.headers || {}) } });
    return r.ok ? r : null;
  } catch { return null; } finally { clearTimeout(t); }
}

async function headlines() {
  // Google ignores the date limit when the long site list is in the query, so also run each
  // search for the last 3 days without it (the FREE check below still applies).
  const runs = [...QUERIES.map(x => ({ ...x, sites: true, days: DAYS })), ...QUERIES.map(x => ({ ...x, sites: false, days: 3 }))];
  const lists = await Promise.all(runs.map(async ({ s, q, sites, days }) => {
    const r = await get('https://news.google.com/rss/search?q=' + encodeURIComponent(q + (sites ? ' ' + SITE_FILTER : '') + ' when:' + days + 'd') + '&hl=en-US&gl=US&ceid=US:en');
    if (!r) return [];
    const xml = await r.text();
    const out = [];
    for (const chunk of xml.split('<item>').slice(1)) {
      const item = chunk.split('</item>')[0];
      const link = tag(item, 'link');
      const m = item.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/);
      const srcUrl = m ? decode(m[1]) : '', srcName = m ? decode(m[2]) : '';
      const host = hostOf(srcUrl);
      if (!host || !matches(host, FREE) || matches(host, BLOCKED) || !link.startsWith('https://')) continue;
      let h = tag(item, 'title');
      if (srcName && h.endsWith(' - ' + srcName)) h = h.slice(0, -(srcName.length + 3));
      if (!h || OFF_TOPIC.test(h) || OTHER.test(h) || WOMENS_HOOPS.test(h)) continue;
      if (!matches(host, HUSKER_SITES) && !NEBRASKA.test(h)) continue;
      const when = new Date(tag(item, 'pubDate'));
      if (isNaN(when) || Date.now() - when > DAYS * 864e5) continue;
      const sport = /volleyball|basketball|hoops|football/i.test(h) ? (classify(h) || s) : s;
      out.push({ s: sport, h, src: srcName.split(' | ')[0].trim() || host, u: link, d: when.toISOString().slice(0, 10) });
    }
    return out;
  }));
  const seen = new Set();
  return lists.flat().filter(x => { const k = x.h.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.d.localeCompare(b.d)); // oldest first, so later news moves players along
}

// Turn one headline into a move, or null.
function readMove(x, known) {
  const h = x.h.replace(/[“”"]/g, '');
  let m;
  if ((m = h.match(RE.inbound)) || (m = h.match(RE.inbound2))) {
    const school = clean(m[1]), name = clean(m[2]);
    if (okName(name) && !isNebraska(school) && /transfer/i.test(h)) return { s: x.s, dir: 'in', name, status: 'Committed', school, pos: posOf(h) };
  }
  if ((m = h.match(RE.dest))) {
    const school = clean(m[1]).replace(/\s+(?:Volleyball|Football|Basketball|Men's Basketball|Hoops)$/i, ''), name = clean(m[2]);
    if (okName(name) && !isNebraska(school)) return { s: x.s, dir: 'out', name, status: 'Committed', school, pos: posOf(h) };
  }
  if ((m = h.match(RE.commit))) {
    const name = clean(m[1]), school = clean(m[2]);
    if (!okName(name)) return null;
    if (isNebraska(school)) return /transfer/i.test(h) ? { s: x.s, dir: 'in', name, status: 'Committed', school: '', pos: posOf(h) } : null;
    const k = known.get(norm(name));
    if (k && k.dir === 'out') return { s: x.s, dir: 'out', name, status: 'Committed', school, pos: posOf(h) };
    // A former Husker committing elsewhere we hadn't tracked yet.
    if (/former (?:nebraska|husker)|nebraska transfer|husker transfer/i.test(h)) return { s: x.s, dir: 'out', name, status: 'Committed', school, pos: posOf(h) };
    return null;
  }
  if (!/portal|return/i.test(h)) return null;
  if ((m = h.match(RE.withdraw))) {
    const name = clean(m[1]);
    if (okName(name) && known.has(norm(name))) return { s: x.s, dir: 'out', name, status: 'Withdrew', school: '' };
    return null;
  }
  if ((m = h.match(RE.enter)) && /portal/i.test(h) && !RECRUITING.test(h)) {
    const name = clean(m[1]);
    if (!okName(name)) return null;
    // Must read as a Husker: the headline names Nebraska, or it's a Husker-only outlet's story.
    if (!/nebraska|husker/i.test(h) && !HUSKER_SITES.some(d => x.src.toLowerCase().includes(d.split('.')[0]))) return null;
    const plan = /to enter|will enter|plans|intends|set to|expected|announce|declare/i.test(m[2]);
    return { s: x.s, dir: 'out', name, status: plan ? 'Plans to enter' : 'Entered', school: '', pos: posOf(h) };
  }
  return null;
}

async function cfbd() {
  const keyv = process.env.CFBD_KEY;
  if (!keyv) return [];
  const n = new Date();
  const yr = n.getUTCMonth() >= 7 ? n.getUTCFullYear() + 1 : n.getUTCFullYear();
  const r = await get('https://api.collegefootballdata.com/player/portal?year=' + yr, { headers: { authorization: 'Bearer ' + keyv, accept: 'application/json' } });
  if (!r) { console.log('CFBD: no response'); return []; }
  const rows = await r.json().catch(() => []);
  return (Array.isArray(rows) ? rows : [])
    .filter(p => p && (p.origin === 'Nebraska' || p.destination === 'Nebraska') && p.origin !== p.destination)
    .map(p => {
      const out = p.origin === 'Nebraska';
      return {
        s: 'Football', dir: out ? 'out' : 'in',
        name: [p.firstName, p.lastName].filter(Boolean).join(' ').trim(),
        pos: p.position || '', stars: Number(p.stars) || 0,
        status: out ? (p.destination ? 'Committed' : 'Entered') : 'Committed',
        school: (out ? p.destination : p.origin) || '',
        d: p.transferDate ? String(p.transferDate).slice(0, 10) : ''
      };
    }).filter(p => p.name);
}

// Nobody is officially in the portal before their sport's window opens, whatever a headline or
// the data feed says, so an early "Entered" is really "Plans to enter".
function beforeWindow(data, move, day) {
  const w = (data.windows || []).find(x => x.s === move.s);
  return w && move.status === 'Entered' && day < w.opens ? { ...move, status: 'Plans to enter' } : move;
}

function apply(data, move, from, log) {
  const k = key(move);
  const i = data.players.findIndex(p => key(p) === k);
  if (i < 0) {
    if (move.status === 'Withdrew') return;
    const p = { s: move.s, dir: move.dir, name: move.name, pos: move.pos || '', yr: '', status: move.status, school: move.school || '', d: move.d || from.d || '', src: from.src || '', u: from.u || '', auto: true };
    if (move.stars) p.stars = move.stars;
    data.players.push(p);
    log.push(`+ ${p.s} ${p.dir} ${p.name}: ${p.status}${p.school ? ' (' + p.school + ')' : ''}  [${from.h || 'CFBD'}]`);
    return;
  }
  const p = data.players[i], before = JSON.stringify(p);
  if (rank(move.status) > rank(p.status) || (move.status === 'Withdrew' && p.status !== 'Withdrew')) {
    p.status = move.status;
    if (from.u) { p.src = from.src; p.u = from.u; }
    if (move.d || from.d) p.d = move.d || from.d;
  }
  if (move.school && !p.school) p.school = move.school;
  if (move.pos && !p.pos) p.pos = move.pos;
  if (move.stars && !p.stars) p.stars = move.stars;
  if (JSON.stringify(p) !== before) log.push(`~ ${p.s} ${p.name}: ${p.status}${p.school ? ' (' + p.school + ')' : ''}  [${from.h || 'CFBD'}]`);
}

// Headlines that look like a portal move but couldn't be read: a tracked player's name next to a
// move word, or a "Nebraska transfer" story with no name in it. Only recent ones, so old news
// doesn't flood in. scripts/portal-flag.js turns these into GitHub issues.
const MOVE_WORD = /commit|transfer|sign|join|heads? to|headed|heading|lands?\b|picks|chooses|destination|withdr|return|adds|staying|portal/i;
const NO_NAME = /(?:former|ex-)\s*(?:nebraska|husker)|nebraska transfer|husker transfer/i;
function needsLook(news, data) {
  const recent = Date.now() - 3 * 864e5;
  const names = data.players.map(p => p.name);
  const known = new Map(data.players.map(p => [norm(p.name), p]));
  return news.filter(x => {
    if (new Date(x.d + 'T23:59:59Z') < recent || !MOVE_WORD.test(x.h)) return false;
    if (readMove(x, known)) return false;
    const low = x.h.toLowerCase();
    return names.some(n => low.includes(n.toLowerCase())) || NO_NAME.test(x.h);
  }).map(({ h, u, src, d }) => ({ h, u, src, d }));
}
function writeReview(list) {
  const out = process.env.PORTAL_REVIEW;
  if (list.length) console.log('Needs a look:\n' + list.map(x => '? ' + x.h + '  [' + x.src + ']').join('\n'));
  if (out) fs.writeFileSync(out, JSON.stringify(list, null, 2));
}

async function main() {
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const log = [];
  const news = await headlines();
  console.log(`Read ${news.length} headlines.`);
  for (const x of news) {
    const known = new Map(data.players.map(p => [norm(p.name), p]));
    const mv = readMove(x, known);
    if (!mv) continue;
    // A name already on the list keeps its sport (headlines often don't say which).
    const same = data.players.find(p => norm(p.name) === norm(mv.name));
    if (same) mv.s = same.s;
    apply(data, beforeWindow(data, mv, x.d), x, log);
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const p of await cfbd()) apply(data, beforeWindow(data, p, today), { d: p.d }, log);
  writeReview(news.length ? needsLook(news, data) : [{ h: 'The portal tracker read no headlines this run (news search may be down)', u: '', src: '', d: new Date().toISOString().slice(0, 10) }]);
  if (!log.length) { console.log('No changes.'); return; }
  data.players.sort((a, b) => (b.d || '').localeCompare(a.d || '') || a.name.localeCompare(b.name));
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n');
  console.log(log.join('\n'));
}

if (require.main === module) main();
module.exports = { readMove, beforeWindow, apply };
