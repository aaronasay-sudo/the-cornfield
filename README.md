# The Cornfield

A free Husker news roundup: football, volleyball and men's basketball, linking only to outlets with no paywall.

A single static page (`index.html`), deployed on Vercel. Beta.

Live at https://cornfield.omahamade.com (OmahaMade Vercel team, project "the-cornfield").

## Portal tab

`/api/portal` powers the Portal tab: a hand-kept list of Husker moves in `api/_portal.json` (every sport we cover, each linked to a free source), the football window dates, and recent portal headlines from free outlets.

`.github/workflows/portal.yml` runs `scripts/portal-update.js` every 3 hours. It reads Husker portal headlines from free outlets, adds new names and moves players along (entered, committed, withdrew), and commits `api/_portal.json` when something changed, which redeploys the site. Hand-made entries are never removed.

Optional: add a `CFBD_KEY` repository secret in GitHub (free key from https://collegefootballdata.com/key) and the same job also merges football portal entries from CollegeFootballData. A `CFBD_KEY` environment variable in Vercel does the same live in `/api/portal`.

## Scoreboard

Only sports in season get a tile: one with a game coming up, a game in the last two days, or a known postseason gap (football in November and December, men's hoops in March).
