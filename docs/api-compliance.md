# API compliance and request budget

## The terms the data comes with

Every StatsAPI response carries this notice verbatim (verified 2026-11-20 on
`GET https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-06-01`):

> "Copyright 2026 MLB Advanced Media, L.P. Use of any content on this page
> acknowledges agreement to the terms posted here
> <http://gdx.mlb.com/components/copyright.txt>"

The linked notice (verified 2026-11-20) reads:

> "The accounts, descriptions, data and presentation in the referring page (the
> "Materials") are proprietary content of MLB Advanced Media, L.P ("MLBAM").
> Only individual, non-commercial, non-bulk use of the Materials is permitted and
> any other use of the Materials is prohibited without prior written authorization
> from MLBAM."

MLB.com's Terms of Use (<https://www.mlb.com/official-information/terms-of-use>,
verified 2026-11-20) add, in §1:

> "Except for downloading one copy of the MLB Digital Properties on any single
> device for your personal, non-commercial home use, you must not reproduce,
> prepare derivative works based upon, distribute, perform or display the MLB
> Digital Properties without first obtaining the written permission of MLB …"

The StatsAPI itself is **not** a documented public product: it has no published
rate limit, no API key, and no written authorization for third-party
redistribution. This repository therefore treats it as a *personal,
non-commercial, non-bulk* data source, which is the use the notice permits.

**Flagged for review:** whether a *public* deployment of this app is permitted at
all is an open question that this code cannot answer. It is listed on
`flagged.html` so a human can decide.

## Request budget enforced by the code

| Surface | Cadence (code constant) | Requests |
| --- | --- | --- |
| `index.html` scoreboard | full hydrated schedule every **10 s** while any game is live, every **30 s** otherwise (`LIVE_POLL_MS`, `IDLE_POLL_MS` in `assets/js/scoreboard.js`) | 1 |
| `index.html` status sweep | lean `fields`-projected schedule every **5 s** while live (`STATUS_SWEEP_MS`) | 1 |
| `game.html` live game | incremental RFC 6902 `diffPatch` every **3 s** live (**1.5 s** while a review is active, `REVIEW_POLL_MS` / `LIVE_POLL_MS` in `assets/js/game.js`), full `feed/live` resync every 30 patches or on fallback; **30 s** for preview/final games | 1 |
| `reviews.html` Replay Feed | one schedule + one `fields`-projected feed per active game, every **5 s** while live, every **3 s** while a review is actually under way (`FAST_SCAN_MS`), **30 s** otherwise (`LIVE_SCAN_MS`, `IDLE_SCAN_MS` in `assets/js/reviews-feed.js`). Final games follow a **30-minute grace window** (re-scanned at most every **30 s**, then skipped on automatic live polls; initial load and manual Refresh scan all non-Preview games) | 1 + N |
| `reviews.html` status sweep | lean `fields`-projected schedule every **5 s** (`STATUS_SWEEP_MS`); a newly-appearing review status triggers an immediate full scan instead of waiting for the next tick | 1 |
| `scoring.html` Live Monitor | **off by default**; when toggled on by the user, scans non-Preview games every **10 s** live / **30 s** idle (`MONITOR_LIVE_MS`, `MONITOR_IDLE_MS` in `assets/js/scoring-page.js`) | 0 (or 1 + N when enabled) |
| Player stats (hit forecast) | only when a live at-bat card or the Props tab is on screen; responses cached 10 min in memory | 3 per batter/pitcher pair |

The status line on the Replay Feed reports the measured scan duration
(`Scanned N game(s) in Xms`) so latency is visible, not guessed.

Additional guards:

- **Hidden tab policy.** `index.html` and `game.html` always pause timers while
  `document.hidden`. `reviews.html` also pauses while hidden **unless** the user
  explicitly toggled Sound Alerts or Desktop Run Alerts ON (so all-day listening
  works across tabs).
- **HTTP 429 is honoured.** `assets/js/api.js` reads `Retry-After` (clamped to
  1 s – 5 min), otherwise quiet for 60 s, and refuses to issue any request during
  that window. The page shows "API asked us to slow down".
- **No retry storm.** One retry per request, 350 ms apart, and none at all while a
  quiet period is active.
- **Timeouts.** Every request aborts after 15 s so a hung connection cannot queue
  up behind the next poll.
- **No proxying, no keys, no scraping.** The browser talks to
  `statsapi.mlb.com` directly; the optional `server.mjs` only stores this app's
  own feed log (it never touches MLB's API).
- **Images** are loaded lazily (`loading="lazy"`) and hidden on error.

## What this app does not do

- It does not scrape mlb.com pages; it calls the same JSON endpoints the
  Gameday client uses.
- It does not store or redistribute play-by-play data beyond the small
  per-date review log in the visitor's own browser (or the operator's own
  `data/` directory when running the optional server).
- It is not affiliated with MLB or MLB Advanced Media; the footer says so on
  every page.
