// "From the beat": recent Bluesky posts from Husker writers and outlets.
// Uses Bluesky's free public API (no key needed) and caches at Vercel's edge for 10 minutes.

// Accounts that post about the Huskers regularly. huskerOnly: everything they post is on topic.
const ACCOUNTS = [
  { handle: 'huskermax.bsky.social', huskerOnly: true },     // HuskerMax / Nebraska on SI
  { handle: 'ikalebhenry.bsky.social', huskerOnly: true },   // Kaleb Henry, HuskerMax lead writer
  { handle: 'lincolnvb.bsky.social', huskerOnly: false },    // Lincoln Arneal, volleyball (HuskerMax)
  { handle: 'huskerhc.bsky.social', huskerOnly: true },      // Husker Hoops Central
  { handle: 'owhhuskers.bsky.social', huskerOnly: true },    // Omaha World-Herald Huskers
  { handle: 'amiejust.com', huskerOnly: false }              // Amie Just, Lincoln Journal Star
];

const MAX_AGE_HOURS = 72;
const MAX_POSTS = 12;
const PER_ACCOUNT = 3;
const PAYWALLED = ['omaha.com', 'journalstar.com', 'hailvarsity.com', '247sports.com', 'theathletic.com', 'nytimes.com', 'huskeronline.com'];
const NEBRASKA = /nebraska|husker|\bNU\b|nebrasketball|rhule|hoiberg|busboom|harper murray|bergen reilly|raiola|memorial stadium|john cook|devaney|pinnacle bank|#gbr/i;
const SKIP = /division ii|\bD-?II\b|kearney|\bUNK\b|nebraska-omaha|\bUNO\b|women'?s (basketball|hoops)|\bWBB\b|amy williams|britt prince|natalie potts|wrestl|softball|baseball|soccer|golf|swim|gymnast|bowling|tennis|track and field|cross country|high school|prep /i;

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const paywalled = u => { const h = hostOf(u); return PAYWALLED.some(d => h === d || h.endsWith('.' + d)); };

async function feedFor({ handle, huskerOnly }) {
  const url = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?filter=posts_no_replies&limit=25&actor=' + encodeURIComponent(handle);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'TheCornfield/1.0' } });
    if (!r.ok) return [];
    const j = await r.json();
    const out = [];
    for (const item of j.feed || []) {
      if (item.reason) continue; // skip reposts
      const p = item.post, rec = p.record || {};
      const text = (rec.text || '').trim();
      const ext = p.embed && (p.embed.external || (p.embed.media && p.embed.media.external));
      const linkTitle = ext ? (ext.title || '') : '';
      const blob = text + ' ' + linkTitle;
      if (!text && !linkTitle) continue;
      if (SKIP.test(blob)) continue;
      if (!huskerOnly && !NEBRASKA.test(blob)) continue;
      const when = new Date(rec.createdAt || p.indexedAt);
      if (isNaN(when) || Date.now() - when > MAX_AGE_HOURS * 36e5) continue;
      const rkey = p.uri.split('/').pop();
      const link = ext && ext.uri && ext.uri.startsWith('https://')
        ? { u: ext.uri, t: linkTitle, paid: paywalled(ext.uri) } : null;
      out.push({
        name: p.author.displayName || p.author.handle,
        handle: p.author.handle,
        avatar: p.author.avatar || '',
        text,
        link,
        u: 'https://bsky.app/profile/' + p.author.handle + '/post/' + rkey,
        d: when.toISOString()
      });
      if (out.length >= PER_ACCOUNT) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

module.exports = async (req, res) => {
  const lists = await Promise.all(ACCOUNTS.map(feedFor));
  const posts = lists.flat().sort((a, b) => b.d.localeCompare(a.d)).slice(0, MAX_POSTS);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=3600');
  res.status(200).send(JSON.stringify({ updated: new Date().toISOString(), count: posts.length, posts }));
};
