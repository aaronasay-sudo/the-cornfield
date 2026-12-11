// Live scoreboard + "Next up" for The Cornfield.
// Uses ESPN's public site API (team records, ranks and schedules). Cached 15 minutes.
// ESPN's team schedule can lag in the postseason (NCAA tournament rounds and bowls
// show up late or not at all), so recent and upcoming days of the scoreboard are
// merged in as well; the scoreboard is what ESPN updates first.

const TEAM_ID = '158'; // Nebraska
const SPORTS = [
  { s: 'Football', path: 'football/college-football', groups: '80' },
  { s: 'Volleyball', path: 'volleyball/womens-college-volleyball', groups: '' },
  { s: "Men's hoops", path: 'basketball/mens-college-basketball', groups: '50' }
];
const BASE = 'https://site.api.espn.com/apis/site/v2/sports/';
const DAYS_BACK = 10; // NCAA rounds can be a week apart
const DAYS_AHEAD = 7;

// ESPN scoreboard dates are US calendar days (YYYYMMDD).
const dayKey = offset => new Date(Date.now() + offset * 864e5)
  .toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }).replace(/-/g, '');

const isUs = c => String(c.id || (c.team && c.team.id)) === TEAM_ID;
const ourEvent = ev => !!(ev && ev.competitions && ev.competitions[0] &&
  (ev.competitions[0].competitors || []).some(isUs));

async function board(path, groups) {
  const days = [];
  for (let i = -DAYS_BACK; i <= DAYS_AHEAD; i++) days.push(dayKey(i));
  const pages = await Promise.all(days.map(d => getJSON(BASE + path + '/scoreboard?dates=' + d +
    '&limit=300' + (groups ? '&groups=' + groups : ''))));
  return pages.flatMap(p => ((p && p.events) || []).filter(ourEvent));
}

// Season record as of a game, from Nebraska's side of the scoreboard entry.
const recordIn = ev => {
  const us = ev.competitions[0].competitors.find(isUs);
  const recs = (us && (us.records || us.record)) || [];
  const total = recs.find(r => r.type === 'total') || recs[0];
  return (total && total.summary) || null;
};

async function getJSON(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'TheCornfield/1.0' } });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(t); }
}

const scoreOf = c => {
  const v = c && c.score;
  if (v == null) return null;
  if (typeof v === 'object') return v.displayValue ?? (v.value != null ? String(v.value) : null);
  return String(v);
};
const rankOf = c => {
  const r = c && (c.curatedRank ? c.curatedRank.current : c.rank);
  return r && r < 26 ? r : null;
};

function parseEvent(ev) {
  const comp = ev && ev.competitions && ev.competitions[0];
  if (!comp || !comp.competitors) return null;
  const us = comp.competitors.find(isUs);
  const them = comp.competitors.find(c => c !== us);
  if (!us || !them) return null;
  const type = (comp.status && comp.status.type) || (ev.status && ev.status.type) || {};
  return {
    date: ev.date,
    timeValid: comp.timeValid !== false && ev.timeValid !== false,
    completed: !!type.completed,
    state: type.state || '',
    home: us.homeAway === 'home',
    neutral: !!comp.neutralSite,
    opp: (them.team && (them.team.shortDisplayName || them.team.location || them.team.displayName)) || 'TBA',
    oppRank: rankOf(them),
    usRank: rankOf(us),
    us: scoreOf(us),
    them: scoreOf(them),
    won: us.winner === true,
    note: (comp.notes && comp.notes[0] && comp.notes[0].headline) || ''
  };
}

async function sport({ s, path, groups }) {
  const [team, sched, recent] = await Promise.all([
    getJSON(BASE + path + '/teams/' + TEAM_ID),
    getJSON(BASE + path + '/teams/' + TEAM_ID + '/schedule'),
    board(path, groups)
  ]);
  const t = team && team.team;
  const recItems = (t && t.record && t.record.items) || [];
  const overall = recItems.find(i => i.type === 'total') || recItems[0];
  // Same game in both feeds: keep the scoreboard copy, which is fresher.
  const byId = new Map();
  for (const ev of (sched && sched.events) || []) byId.set(String(ev.id), ev);
  for (const ev of recent) byId.set(String(ev.id), ev);
  const games = [...byId.values()].map(parseEvent).filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
  const boardDone = recent.filter(ev => {
    const type = (ev.competitions[0].status && ev.competitions[0].status.type) || {};
    return type.completed;
  }).sort((a, b) => a.date.localeCompare(b.date));
  const boardRecord = boardDone.length ? recordIn(boardDone[boardDone.length - 1]) : null;
  const done = games.filter(g => g.completed && g.us != null);
  const last = done[done.length - 1] || null;
  let next = games.find(g => !g.completed && g.state !== 'post') || null;
  if (!next && t && t.nextEvent && t.nextEvent[0]) {
    const n = parseEvent(t.nextEvent[0]);
    if (n && !n.completed) next = n;
  }
  return {
    s,
    record: boardRecord || (overall && overall.summary) || null,
    rank: (t && t.rank && t.rank < 26 ? t.rank : null) || (next && next.usRank) || null,
    last,
    next
  };
}

module.exports = async (req, res) => {
  const teams = await Promise.all(SPORTS.map(sport));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
  res.status(200).send(JSON.stringify({ updated: new Date().toISOString(), teams }));
};
