# The Cornfield

A free Husker news roundup: football, volleyball and men's basketball, linking only to outlets with no paywall.

A single static page (`index.html`), deployed on Vercel. Beta.

Live at https://cornfield.omahamade.com (OmahaMade Vercel team, project "the-cornfield").

## Portal tab

`/api/portal` powers the Portal tab: a hand-kept list of Husker moves in `api/_portal.json` (every sport we cover, each linked to a free source), the football window dates, and recent portal headlines from free outlets.

Optional: set a `CFBD_KEY` environment variable in Vercel (free key from https://collegefootballdata.com/key) to merge football portal entries from CollegeFootballData automatically. A name in `_portal.json` wins over the feed, except the feed can move a player along (entered, then committed).
