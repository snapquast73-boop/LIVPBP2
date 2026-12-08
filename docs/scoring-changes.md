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
| `scoring.html` (**📋 Official Scoring Log** standalone subpage) | dedicated, isolated archive page with saved-dates picker, filter tabs (`All`, `Pending Rulings`, `Pending → Resolved`, `Scoring Changes`), exact official **Before & After** wording/state, JSON + RFC 4180 CSV export, strict JSON import, optional independent Live Monitor, cross-tab `storage` sync, and official MLB API capture guide — every row links its official MLB feed |
| `reviews.html` → **✏️ Official Scoring — Pending & Changes** section | inline summary table for the active date (event time, game, inning, batter vs pitcher, type, initial call, final ruling, score after, MLB feed source link) with JSON/CSV export, clear-date (`clearedIds`-protected so cleared rows stay cleared), and link to `scoring.html` |
| `reviews.html` → **⏳ Scorer Pending** &amp; **✏️ Scoring Changes** tabs | pending rulings and scoring changes inline with the review feed (Cards or Table view) |
| `reviews.html` → **All** tab | the same rows inline with the review feed |
| `game.html` → **Challenges & Reviews** tab | each game's reviews, pending rulings and live scoring changes (mirrored fail-open to `ScoringLog`) |
| `index.html` → game cards | `✏️ N scoring change(s)` badge, deduplicated across both `FeedLog` and `ScoringLog` for that date |

## Persistence (separate scoring log)

Pending rulings and scoring changes are dual-written via `ScoringLog.recordBatch()`
to a **separate** scoring log (`assets/js/scoring-log.js`, `localStorage` prefix
`livpbp_scoring_log_`, newest 30 dates, 500 rows per date, including `clearedIds`
so dismissed rows do not return on the next poll). Its writes are wrapped in
`try/catch` so a scoring-log failure can never break or reorder the alert feed —
the two systems share no mutable state. Open tabs stay synchronized via `window`
`storage` events. On GitHub Pages only the `localStorage` layer exists; when the
optional `server.mjs` is running, `ScoringLog` additionally syncs with its own
**isolated** endpoints (`GET/POST /api/scoring-log`, `GET /api/scoring-log/dates`,
`GET /api/scoring-log/stream` SSE) persisted atomically to
`data/scoring-log-<date>.json` without ever touching `data/feed-log-<date>.json`.

## Live completion guard & event times

Ordinary in-progress plate appearances that finish for the first time (no prior
`result.eventType` and not marked `os_ruling_pending_*`) are **ignored** by
`Reviews.diffSnapshots` so live games never generate false scoring changes on
routine at-bats. When a play marked `os_ruling_pending_primary` or
`os_ruling_pending_prior` (checked on both `playEvents[].details.eventType` and
`play.result.eventType`) resolves into a final classification, it is logged with
`wasPendingRuling: true` and exact Before & After official wording.

Every scoring row is timestamped by the **play's official event time**
(`playEvents[i].endTime`/`startTime`, `about.endTime`/`startTime`, or official
`metaData.timeStamp`), never by the poll retrieval time (`detectedAt` is stored
separately) — so rows sort deterministically by when the play happened and never
jump when a later poll updates a ruling. Multi-step reclassifications (e.g.
`double → field_error → single`) preserve the original `from` call and full
`history[]`.
