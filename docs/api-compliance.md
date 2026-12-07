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
| `index.html` scoreboard | full hydrated schedule every **20 s** while any game is live, every **60 s** otherwise (`LIVE_POLL_MS`, `IDLE_POLL_MS` in `assets/js/scoreboard.js`) | 1 |
| `index.html` status sweep | lean `fields`-projected schedule every **5 s** while live (`STATUS_SWEEP_MS`) | 1 |
| `game.html` live game | full feed every **3 s** (`LIVE_POLL_MS` in `assets/js/game.js`); **30 s** for preview/final games | 1 |
| `reviews.html` Replay Feed | one schedule + one `fields`-projected feed per non-Preview game, every **8 s** while live, **30 s** when the date has started/final games, **60 s** before anything starts | 1 + N |
| `scoring.html` Official Scoring Log | the same shape, on its **own** timer: every **15 s** while live, **60 s** otherwise (kept independent so scoring work cannot disturb alerts) | 1 + N |
| Player stats (hit forecast) | only when a live at-bat card or the Props tab is on screen; responses cached 10 min in memory | 3 per batter/pitcher pair |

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

## Latency: what is achievable and what is not

The Replay Feed is built to be as fast as the public feed allows, and this
section says plainly where the limits are instead of promising pace it cannot
guarantee.

**What the client does for latency**

- Polls every **8 s** while any game is live, instead of 20 s.
- Requests only the leaves the UI renders (`fields=` projection, no boxscore, no
  rosters, no player blobs), so a scan of a full slate stays small.
- `preconnect` to `statsapi.mlb.com` while the stylesheet is still parsing, so
  the first poll does not pay DNS + TCP + TLS setup.
- `cache: 'no-store'` on every request, so no intermediary (and no browser cache)
  can answer a poll with a stale body.
- One shared scan drives all N games in parallel, and an in-flight scan is never
  duplicated; a scan finishing after the date changed is discarded.
- The optional server pushes accepted writes over SSE, so a second browser sees
  another session's row immediately instead of at its next poll.

**What no client can do (published, not hidden)**

- **There is no push/subscription endpoint for play-by-play.** The StatsAPI is a
  poll-only JSON API; MLB publishes no webhook, WebSocket or streaming feed for
  play-by-play or review decisions. The floor for "how fast can this alert" is
  therefore the poll interval plus the host's own publish delay — MLB does not
  publish that delay, and this project does not claim a number for it.
- **Sub-second polling is not compatible with the terms this app honours.** The
  API notice permits "individual, non-commercial, non-bulk use" and asks clients
  to be economical; a 1 s poll across a 15-game slate is 16 requests (15 games +
  1 schedule) × 3,600 ≈ 57,600 requests an hour per open tab, and is exactly the
  pattern that gets a host to rate-limit or block an address. The 429 handler
  would then slow the page further, not speed it up. (For comparison, the 8 s
  live cadence this app uses is 16 × 450 = 7,200 requests an hour.)
- **A review that starts and finishes between two polls can be missed as an
  alert.** Its record is still in the play data on the next scan (and on the
  game page), so nothing is lost — but the ring can be late by up to one poll.
- **"Official scoring pending" is only observable as the payload's own event
  types** (`os_ruling_pending_primary` / `os_ruling_pending_prior`). A change the
  official scorer makes with no pending marker is only detectable by diffing
  consecutive polls, so its detection latency is one poll plus the publish delay.

If a genuinely push-based official feed becomes available, it would replace the
poll loop in `assets/js/reviews-feed.js` without touching the scoring log, which
polls independently.

## What this app does not do

- It does not scrape mlb.com pages; it calls the same JSON endpoints the
  Gameday client uses.
- It does not store or redistribute play-by-play data beyond the small
  per-date review log in the visitor's own browser (or the operator's own
  `data/` directory when running the optional server).
- It is not affiliated with MLB or MLB Advanced Media; the footer says so on
  every page.
