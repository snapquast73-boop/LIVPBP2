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
| `game.html` live game | full feed every **3 s** (`LIVE_POLL_MS` in `assets/js/game.js`); **30 s** for preview/final games | 1 |
| `reviews.html` Replay Feed | one schedule + one `fields`-projected feed per non-Preview game, every **10 s** while live, **30 s** otherwise (`LIVE_SCAN_MS`, `IDLE_SCAN_MS` in `assets/js/reviews-feed.js`) | 1 + N |
| `reviews.html` status sweep | lean `fields`-projected schedule every **5 s** (`STATUS_SWEEP_MS`); a newly-appearing review status triggers an immediate full scan instead of waiting for the next 10 s tick | 1 |
| Player stats (hit forecast) | only when a live at-bat card or the Props tab is on screen; responses cached 10 min in memory | 3 per batter/pitcher pair |

The status line on the Replay Feed reports the measured scan duration
(`Scanned N game(s) in Xms`) so latency is visible, not guessed.

Additional guards:

- **Hidden tab = zero requests.** Every page listens for `visibilitychange` and
  stops its timers while `document.hidden`.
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

## Latency notes (2026-12-07)

The StatsAPI has **no push channel** (no WebSocket/SSE/webhooks documented or
observed), so feed latency is bounded by poll cadence plus the host's own
delivery lag. The client therefore polls as fast as this document's request
budget tolerates: the Replay Feed went from 20 s to **10 s** live scans and
60 s to **30 s** idle scans (`LIVE_SCAN_MS` / `IDLE_SCAN_MS`), on top of the
existing 3 s game-page poll and 5 s scoreboard status sweep. Anything faster
would double the per-game request rate; if the host ever answers HTTP 429 the
quiet-period guard above disables polling entirely until the window passes, so
raising the cadence further is the wrong lever. Official Scoring pending
rulings and scoring changes are detected by the same 10 s scan (one projected
feed per live game) and persisted per date in the visitor's browser by
`assets/js/scoring-log.js` (its own `livpbp_scoring_log_*` namespace, fully
separate from the feed log and from the alert sound).

## What this app does not do

- It does not scrape mlb.com pages; it calls the same JSON endpoints the
  Gameday client uses.
- It does not store or redistribute play-by-play data beyond the small
  per-date review log in the visitor's own browser (or the operator's own
  `data/` directory when running the optional server).
- It is not affiliated with MLB or MLB Advanced Media; the footer says so on
  every page.
