// Opens a GitHub issue for each portal headline the updater couldn't read, so a missed move
// never stays quiet. Run by .github/workflows/portal.yml after portal-update.js.
// Skips any headline that already has an issue (open or closed), so each one is flagged once.
// Close the issue once the tracker is right (fix api/_portal.json by hand if needed).

const fs = require('fs');

const file = process.env.PORTAL_REVIEW;
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const PREFIX = 'Portal check: ';

async function gh(path, opts = {}) {
  const r = await fetch('https://api.github.com/repos/' + repo + path, {
    ...opts,
    headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'TheCornfield/1.0' }
  });
  if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}

async function main() {
  if (!file || !fs.existsSync(file) || !repo || !token) { console.log('Nothing to flag.'); return; }
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!list.length) { console.log('Nothing to flag.'); return; }

  const seen = new Set();
  for (let page = 1; page <= 5; page++) {
    const issues = await gh('/issues?state=all&per_page=100&page=' + page);
    for (const i of issues) if (i.title.startsWith(PREFIX)) seen.add(i.title);
    if (issues.length < 100) break;
  }

  for (const x of list) {
    const title = (PREFIX + x.h).slice(0, 250);
    if (seen.has(title)) continue;
    const body = [
      "The portal tracker saw this headline but couldn't tell what move it describes.",
      '',
      '**Headline:** ' + x.h,
      x.src ? '**Source:** ' + x.src + (x.d ? ' (' + x.d + ')' : '') : '',
      x.u ? '**Link:** ' + x.u : '',
      '',
      'If it is a real move, update `api/_portal.json` (or teach `scripts/portal-update.js` the wording), then close this issue. If it is nothing, just close it.'
    ].filter(l => l !== null).join('\n');
    await gh('/issues', { method: 'POST', body: JSON.stringify({ title, body }) });
    seen.add(title);
    console.log('Flagged: ' + x.h);
  }
}

main().catch(e => { console.error('Flagging failed: ' + e.message); process.exitCode = 1; });
