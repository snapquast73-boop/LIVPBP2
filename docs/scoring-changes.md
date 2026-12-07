# Scoring changes — how they are detected and what is *not* claimed

## What "scoring change" means here

A scoring change is an official reclassification of a completed play: a hit
changed to an error (or the reverse), a single changed to a double, a
fielder's choice turned into a hit, an out turned into a hit, an error charged
to a different fielder, an RBI added or removed.

MLB publishes those rulings in its own log at
<https://www.mlb.com/official-information/scoring-changes>, which states that
"changes can be made by the Official Scorer, Elias Sports Bureau, or following a
review initiated by a player or club". That page is a human-readable log, **not**
an API endpoint, and the StatsAPI game payload carries **no** scoring-change
marker (verified 2026-11-20; see `docs/verification-report.md` §5).

## How the app detects one

`assets/js/reviews.js` snapshots, on every poll, the official classification of
every completed play:

```js
result.eventType        // "double" → "error"
result.isOut            // true / false
count.outs              // outs after the play
runners[].details.movementReason   // e.g. an error on an advance
```

Two consecutive snapshots are diffed (`Reviews.diffSnapshots`). A row is
published as an **Official Scoring Change** only when one of those
classification fields actually moved. The row shows:

- the observed **initial call** and the observed **final ruling**,
- the official score **after the play** (from `result.awayScore/homeScore`),
- an attribution note that the change was observed by diffing polls.

Limits, stated plainly:

1. A change can only be tracked when the initial call was observed **before** the
   change landed. Opening the page after the ruling shows no row for it.
2. Description/RBI/score edits **without** a reclassification are not reported as
   scoring changes. They are surfaced as **irregularities** ("payload edit
   without reclassification") and never silently applied.
3. A play that disappears from the payload is surfaced as an irregularity
   ("play disappeared from payload").
4. Nothing is predicted. The app never guesses what a pending ruling will be.

## Where the rows appear

| Surface | What is shown |
| --- | --- |
| `reviews.html` → **✏️ Scoring Changes** tab | every observed change for the date, with initial call → final ruling, score after the play, attribution |
| `reviews.html` → **All** tab | the same rows inline with the review feed |
| `reviews.html` → **📝 Official Scoring — Pending Rulings & Scoring Changes** (its own persistent section, added 2026-12-07) | pending-ruling rows (`os_ruling_pending_*`) and scoring-change rows, one table, timestamped to the second with the event's own `about.startTime/endTime`, restored from `localStorage` before the first poll after a refresh |
| `game.html` → **Challenges & Reviews** tab | each game's reviews; scoring-change rows for that game are counted in the tab badge source data |
| `index.html` → game cards | `✏️ N scoring change(s)` badge, read from the persisted feed log for that date |

## Persistence

Rows live in the per-date feed log (`localStorage`, newest seven dates, 500
most-recent rows) and, when `server.mjs` is running, in
`data/feed-log-<date>.json` with a server-sent-events push to every other open
page. On GitHub Pages only the `localStorage` layer exists, which is why the
server bridge fails open instead of breaking the page.

Since 2026-12-07 there is also a **dedicated persisted section**, kept separate
from the feed log and from the alert system:

- `assets/js/scoring-log.js` writes pending-ruling rows (`category:
  os_pending`) and scoring-change rows (`category: scoring_change`) to
  `localStorage` under its own prefix `livpbp_scoring_log_<date>`, newest seven
  dates kept, up to 1000 rows per date. Entries carry the EVENT time in
  `timestamp` (ordering) and the browser's write time in `loggedAt` (audit
  only), and a whitelisted field set — no feed-log internals.
- The write path is one-way (`ReplayFeed.process` → `ScoringLog.record` inside
  a try/catch) and never shares state with the alert sound, the feed log or
  the merged feed; a failure there cannot disturb alerts.
- `reviews.html` renders the section from the persisted log on every load, so
  a page refresh restores pending rulings and scoring changes without waiting
  for the next poll. Times render in the viewer's local timezone with second
  precision.
- Persistence is per browser, not shared across machines. On static hosting
  there is no shared store; a cross-machine log would require the optional
  local `server.mjs` (which currently exposes only the feed log) or an export
  button — neither exists yet. **Flagged for review.**
