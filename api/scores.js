// Live scoreboard + "Next up" for The Cornfield.
// Uses ESPN's public site API (team records, ranks and schedules). Cached 15 minutes.

const TEAM_ID = '158'; // Nebraska
const SPORTS = [
  { s: 'Football', path: 'football/college-football' },
  { s: 'Volleyball', path: 'volleyball/womens-college-volleyball' },
  { s: "Men's hoops", path: 'basketball/mens-college-basketball' }
];
const BASE = 'https://site.api.espn.com/apis/site/v2/sports/';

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
  const us = comp.competitors.find(c => String(c.id || (c.team && c.team.id)) === TEAM_ID);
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

async function sport({ s, path }) {
  const [team, sched] = await Promise.all([
    getJSON(BASE + path + '/teams/' + TEAM_ID),
    getJSON(BASE + path + '/teams/' + TEAM_ID + '/schedule')
  ]);
  const t = team && team.team;
  const recItems = (t && t.record && t.record.items) || [];
  const overall = recItems.find(i => i.type === 'total') || recItems[0];
  const games = ((sched && sched.events) || []).map(parseEvent).filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
  const done = games.filter(g => g.completed && g.us != null);
  const last = done[done.length - 1] || null;
  let next = games.find(g => !g.completed && g.state !== 'post') || null;
  if (!next && t && t.nextEvent && t.nextEvent[0]) {
    const n = parseEvent(t.nextEvent[0]);
    if (n && !n.completed) next = n;
  }
  return {
    s,
    record: (overall && overall.summary) || null,
    rank: (t && t.rank && t.rank < 26 ? t.rank : null) || (next && next.usRank) || (last && last.usRank) || null,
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
