# Coordination Board

## Active Sessions
| Task | Status | Session ID | Branch | File Scope | Notes |
| --- | --- | --- | --- | --- | --- |
| Final integration of MLB Live PBP Alert Updates: line-by-line verification of PR #56 (session 04a928f1) against the report + official sources, full test suite + link-check, merge without approval, GitHub Pages deploy confirm, record PR link + merge result on this board; landing/dashboard navigation review (`index.html`/`game.html`/`404.html`) | done | c65dfdf6 | arena/c65dfdf6-livpbp2 (platform-fixed) | `COORDINATION.md` (claim + final record), `flagged.html` (§15/§17 reword of quoted bloat strings, stray-footer fix, append-only §20), `index.html`, `game.html` (footer verification-report link), `404.html` (navigation only) | Claimed 2026-12-08 UTC onto `f04de68`; completed 2026-12-08 UTC via [PR #57](https://github.com/snapquast73-boop/LIVPBP2/pull/57) (`c624153`, merged as `488ad2d` 01:08:50Z, merged without approval per task instructions). **Verified on `3f1ecfa` (PR #56 merge):** `npm test` 101 checks + `server-test` 9 + `link-check` 113→117 internal refs/0 broken + `check-local-links.py` + `git diff --check` + `node --check` all green; CI `verify`/`deploy`/`build`/`report-build-status` all `success` for `488ad2d`; Pages build `built` @ 01:08:51Z and live `flagged.html` fetched post-deploy serving §20. **Line-by-line defect status vs official sources:** #4 xBA **open** (`props.js:359` never requests `expectedStatistics`; official block re-fetched 2026-12-08 for 660271 returns `avg:\".285\"` — fix exists in stale PR #40, cf1d4ef1's claim owns the handoff → cross-scope, logged only); #5 `scheduledInnings` **fixed** by #56 (official 824027 feed confirms `liveData.linescore.scheduledInnings:9`, the path the fixed code prefers); #8 `probeServer` **fixed** by #56 (`feed-log.js:310–327` short-circuits only on confirmed-unavailable; `server-test` 9/9 guard). **Bloat strings:** both quoted strings removed from the final product — §15/§17 now describe rather than reproduce them; repo-wide grep returns zero matches; history shows they only ever entered via this page's own documentation commits, never application code (path-limited `git log --all -S`). **Footer fix:** stray `<footer>` that wrapped §18/§19 removed (was 2 open/1 close). **Nav:** 404.html gained Replay Feed/Scoring Log/Flagged buttons; index+game footers link `docs/verification-report.md`. Did NOT edit `assets/js/**`, `assets/css/**`, `reviews.html`, `scoring.html`, `server.mjs`, `docs/**`, `README.md` — cf1d4ef1's in-progress claim and merged PR #56 own those. Open items carried: PR #40 (stale, CONFLICTING, cf1d4ef1 handoff), 1088becd row still `needs review` though its delta merged via #52/#55, §15/§17/§18b unverified items remain flagged non-blocking. |
| Replay Feed fixes: stable event-time ordering, tracker bloat removal, observed Before-review, faster latency, ~3 s raindrop sound, separate persistent Official Scoring section | done (duplicate — this session merged no code; disclosure + Flagged §17 note only) | 040fda90 | arena/040fda90-livpbp2 | `COORDINATION.md` (this note), `flagged.html` (§17 append-only), `README.md` (feed-log/scoring-log tree lines + LIVE_SCAN annotation only) | Claimed 2026-12-07 onto `6e5b0a8`. **Duplicate disclosure:** session 01b2ae54 independently claimed, completed and merged an equivalent implementation (PR #47 `4b6da3d` sort/timestamps, PR #48 `3d52296` full Alert Updates, PR #49 `b4cae9d` latency delta merged 2026-12-07 23:41Z — 5 s live poll, 3.5 s chime cooldown, cadence checks; PR #50 record; open deltas #51 board note, #52 repaint stability + server merge defects). `git fetch origin main` this turn shows main at `b4cae9d` carrying all of that work, including its own `scoring-log.js`, scoring section, sound and tests. This branch merged main twice with `-X theirs` (main side kept everywhere the two implementations overlapped); the redundant hunks were then restored to main verbatim. What remains is this board row, Flagged §17 and two README annotations. This session's earlier duplicate commits (`6264dff`, `2169bb8`, `9d5dfdb`, `d23f4ba`) stay in this branch history for audit only and are not presented as merged work. Pages deployment for `b4cae9d` is reported `built` by `gh api repos/snapquast73-boop/LIVPBP2/pages/builds/latest`; Verify static site + pages-build-deployment both succeeded for `b4cae9d`, `c7b05e0` and `3d52296`. `statsapi.mlb.com` was unreachable from this sandbox on 2026-12-07 (egress restricted); no live-fetch claim is made by this session. |
| Feed repaint stability (stop the list rebuilding on every poll) + two server merge defects found by reproduction (retired-shape entry blanking a flat row's id → silent row loss; later observation losing to an older one); duplicate-work resolution: reset onto `main` and carry only the delta, prior implementation preserved at tag `backup/session-1088becd-430fe16` | needs review | 1088becd | arena/1088becd-livpbp2 | `assets/js/feed-log.js` (`orderChanged` only), `assets/js/reviews-feed.js` (repaint guards + cache reset only), `server.mjs` (feed-log merge branches only), `tools/reviews-feed-test.mjs`, `tools/server-test.mjs`, `tools/page-render-test.mjs`, `flagged.html` (append-only §18), `COORDINATION.md` | Claimed 2026-12-07. **Duplicate work:** this session built the full Alert Updates set (event-time order, tracker bloat removal, separate scoring-log module + `scoring.html`, adaptive cadence, ~3 s raindrop with Test-sound button, server `/api/scoring-log` + merge-only guard, README/docs updates, 7 new test suites). While in flight, PR #47 (3c8bf461), PR #48 (01b2ae54) and PR #49 (40579445) merged the same report into `main`. Per the board's duplicate rule the branch was reset onto `main` (`b4cae9d`) and NOTHING on main was reverted or overwritten; the duplicate was kept only as tag `backup/session-1088becd-430fe16`. Remaining delta above. No StatsAPI network access this session (sandbox allowed github.com + npm only) — nothing claimed as re-verified; unverified items published in `flagged.html` §18b/§15c. |
| Post-PR #47–#55 line-by-line API audit & remaining alert/scoring-log enhancements: `api.js` (`team,id` multi-team split fix + `diffPatch`/`timestamps`/`timecode` + RFC 6902 applier), `props.js` (`datetime.officialDate` + `linescore.scheduledInnings` live-feed fixes), `feed-log.js` (`probeServer` multi-date bug, snapshot merge order, numeric `mergeRow` preserving live `beforeState` & resolved-wins precedence; keeps `orderChanged`), `reviews.js` (`datetime.dateTime`, `os_ruling_pending_*` on `play.result` + event timestamps, exact Before/After official wording & state, PA-completion guard, `wasPendingRuling`, `extractActiveStatusReview`, `OUT_EVENTS` codes, `diffCounters` `id`), `reviews-feed.js` (30-min Final grace window, clear-log persistence fix, resolution chime + initial-load guard + `Test Sound` button, hidden-tab alerting when sound/notify on, HTML-diff repaint skip, Card/Table toggle, `⏳ Scorer Pending` tab, Before/After wording; keeps PR #49's 5s/3s/3.5s cadence), `game.js` (`diffPatch` incremental polling, 1.5s active-review poll, `stateSignature` ordering, play timestamps to second, `boxscore` pitch count, `ScoringLog` mirror), `scoreboard.js` (merged `ScoringLog` badge), `scoring-log.js` + standalone `scoring.html` + `scoring-page.js` + `server.mjs` isolated `/api/scoring-log` & SSE (keeps PR #52 `id` + `observedAt` merge fixes), consistent dashboard nav, `flagged.html` §19, docs & deterministic tests, PR + merge + Pages confirm | done | 04a928f1 | arena/04a928f1-livpbp2 (platform-fixed) | `COORDINATION.md`, `assets/js/api.js`, `assets/js/props.js`, `assets/js/ui.js`, `assets/js/feed-log.js`, `assets/js/scoring-log.js`, `assets/js/scoring-page.js` (new), `assets/js/reviews.js`, `assets/js/reviews-feed.js`, `assets/js/game.js`, `assets/js/scoreboard.js`, `assets/css/style.css`, `server.mjs`, `index.html`, `game.html`, `reviews.html`, `scoring.html` (new), `flagged.html` (nav + append-only §19), `docs/*.md`, `README.md`, `package.json`, `tools/*.mjs` | Claimed 2026-12-07 UTC onto `b4cae9d`, rebased cleanly onto `f04de68` (keeps all merged work from PRs #47–#55 verbatim). Arena tracks sessions on fixed branch `arena/04a928f1-livpbp2`. Stale >15d claim `0fe4f4b5` (2026-11-22) has no commits; handoff taken for `props.js`. |
| Alert Updates: replay-feed cadence during a live review (5 s live / 3 s under review), chime cooldown 3.5 s, regression checks, Flagged §16 + verification-report §11 | done | 40579445 | arena/40579445-livpbp2 | `assets/js/reviews-feed.js` (cadence + cooldown constants and the under-review boost only), `tools/reviews-feed-test.mjs` (two cadence/cooldown checks), `tools/scoring-log-test.mjs` (cadence assertion made an ordering, not a literal), `docs/api-compliance.md` (budget row), `docs/verification-report.md` (append-only §11), `README.md` (cadence wording), `flagged.html` (append-only §16), `COORDINATION.md` (this row + record) | Claimed 2026-12-07 UTC onto `6e5b0a8`. **Superseded on the main body of the report** by sessions 3c8bf461 (PR #47) and 01b2ae54 (PR #48), which merged first; their implementation is what is live and this session kept it unchanged. Only the measurable remaining gap was closed (see the record below). Does NOT touch `server.mjs`, `assets/js/api.js`, `assets/js/props.js`, `index.html`, `game.html`, `.github/workflows/**`. |
| MLB Live PBP Alert Updates: remove tracker bloat, hide unobserved Before-review scores, event-time timestamps + stable newest-first sort, faster latency (feed scan + status sweep), 3s raindrop alert sound for all feed events with toggle test, full live-state capture (score/pitch/outs/batter/pitcher to the second), separate persistent Official Scoring pending/changes log section, line-by-line verification with source links, Flagged page + PR/merge/Pages confirm | done | 01b2ae54 | arena/01b2ae54-livpbp2 | `assets/js/reviews.js`, `assets/js/feed-log.js`, `assets/js/scoring-log.js` (new), `assets/js/reviews-feed.js`, `assets/js/game.js`, `assets/js/scoreboard.js`, `assets/js/ui.js`, `assets/css/style.css`, `reviews.html`, `tools/scoring-log-test.mjs` (new), `package.json`, `docs/scoring-changes.md`, `docs/api-compliance.md`, `docs/verification-report.md`, `README.md`, `flagged.html` (append-only new section), `COORDINATION.md` (this claim + records) | Claimed 2026-12-07 UTC onto `4b6da3d` (PR #47 already fixed stable sort + pitch-event timestamps; this session builds on it, no duplicate). Takeover note: 0fe4f4b5 `in progress` claim is 15 days stale with no commits on `main` since 2026-11-22, so per board rules this session takes over overlapping docs/README/flagged appends; 0fe4f4b5's props.js/hit-model scope is NOT touched. Does NOT touch `server.mjs`, `assets/js/api.js`, `assets/js/props.js`, `.github/workflows/**`, `index.html`, `game.html`. Completed 2026-12-07 UTC; completion record below. |
| --- | --- | --- | --- | --- | --- |
| Post-PR #37/#38/#41/#42/#44 line-by-line verification of the live deploy vs official StatsAPI; independent verification evidence for the vsPlayer two-type shape, pitch-review binding, count faithfulness and challenger corroboration (two concurrent duplicate fixes — 3615863d `careerVsPitcher`, d7b326b4 server envelope — kept their merged versions, this session's duplicates dropped in rebase, nothing theirs discarded); one order-independence regression check kept; publish remaining unverified claims on the Flagged page; final integration (PR + merge + Pages confirm) | done | 26686e12 | arena/26686e12-livpbp2 | `tools/hit-model-test.mjs` (one order-independence regression check on `careerVsPitcher` ONLY), `tools/server-test.mjs` (one retired-envelope-shape check ONLY), `docs/verification-report.md` (test-count references ONLY), `README.md` (test-count reference ONLY), `flagged.html` (append-only new section 14), `COORDINATION.md` (this claim + records) | Claimed 2026-11-22 ~02:0x UTC onto `564da5c`, rebased through `8a9427f`. Scope history: (1) `server.mjs` + `tools/reviews-feed-test.mjs` were claimed after this session independently reproduced the feed-log envelope defect (second POST answered entriesCount 0, irregularity POSTs HTTP 500) — superseded and dropped at rebase because d7b326b4 had already merged the same fix (PR #42) plus `tools/server-test.mjs`; (2) `assets/js/props.js` vsPlayer fix dropped likewise — 3615863d merged `careerVsPitcher` (PR #41); (3) README endpoint status cells not needed — 3615863d updated the same rows with equivalent fetches. What remains this session's: the independent official-source verification set (links in the record below), the order-independence check, retired-envelope test coverage, test-count sync, and `flagged.html` §14 (unique items only — duplicated findings folded into §12/§13). |
| Fix `server.mjs` feed-log envelope contract bug (client flat `entries[]` + keyed `irregularities` object vs server nested `e.review` + array crash on 2nd POST) & URL/path traversal hardening; verify remaining `◐` official StatsAPI endpoints live and publish verification section on Flagged for Review | done | d7b326b4 | arena/d7b326b4-livpbp2 | `server.mjs`, `tools/server-test.mjs` (new), `flagged.html` (append-only new section §13), `COORDINATION.md` (append-only) | Completed 2026-11-22 UTC via [PR #42](https://github.com/snapquast73-boop/LIVPBP2/pull/42) (`2176b72`). Fixed `server.mjs` `mergeFeedLogPayloads` to merge flat `FeedLog` client entries + keyed `irregularities` objects + nested `snapshots[gamePk].plays`, guarded `decodeURIComponent` against malformed `%` URLs, enforced `REPO_DIR + path.sep` containment, added `tools/server-test.mjs` (5/5 checks), and published live-fetched official StatsAPI verification + flagged notes in `flagged.html` §13. Pages deployed cleanly (`built` for `2176b72`). || Stop publishing unverified challenger-team attribution; verify behavior, update regression coverage, and document the limitation | done | a39d7ac1 | arena/a39d7ac1-livpbp2 (platform-fixed) | `assets/js/reviews.js` (`challengerInfo` only), `assets/js/reviews-feed.js` (`FEED_FIELDS` only), `tools/review-test.mjs`, `tools/feed-fields-test.mjs`, `tools/page-render-test.mjs` (game-page challenger counter assertion only), `README.md` (challenger-description and API table row only; reconciled on top of PR #35's endpoint-table edits), `docs/verification-report.md` (challengeTeamId row only), `flagged.html` (challengeTeamId row, §7 attribution note, PR #34 §9 attribution row, and new §10 follow-up only), `COORDINATION.md` (this claim and completion record) | Completed 2026-11-22 UTC. [Official 822974 payload](https://statsapi.mlb.com/api/v1.1/game/822974/feed/live?fields=liveData,plays,allPlays,atBatIndex,playEvents,details,reviewDetails,pitchNumber,isPitch,reviewType,challengeTeamId,isOverturned,inProgress) proves the field exists, but not its semantics. [Official 824027 feed](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=gameData,teams,away,home,teamName,clubName,shortName,name,abbreviation,liveData,plays,allPlays,about,atBatIndex,result,description,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress) explicitly says “Angels challenged”; [the projection without `challengeTeamId`](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails,isOverturned,inProgress,reviewType,player,id) still returns MF and `isOverturned:false`. The client now ignores the undocumented ID, attributes only from explicit team-naming play text, and leaves team/counter attribution blank otherwise. Verification: `npm test` passed 51 checks; JS syntax, `python3 tools/check-local-links.py`, `git diff --check` passed; PR #37 merged and Pages/CI succeeded (details below). Rebase conflicts after PR #35 and PR #34 were resolved by retaining both completed sessions' verification content; no work was discarded. Irregularities retained for review: `challengeTeamId` meaning and exact parity with the unavailable original code remain unverified. |
| Final verification pass (1731ad28): re-verify live Pages site line-by-line vs official StatsAPI, run full deterministic test suite (incl. jsdom render test), wire tests into CI, triage stale PR #19, set repo homepage, PR + merge + deploy confirm | done | 1731ad28 | arena/1731ad28-livpbp2 | `COORDINATION.md` (append-only), `flagged.html` (append-only new section), `.github/workflows/verify-site.yml`, `package.json` (new), `tools/page-render-test.mjs` (polling regression test), `assets/js/game.js` (auto-refresh fix), `assets/js/api.js` (sweep `flags,inReview` leaves), `README.md` (endpoint-table row sync only) | Claimed 2026-11-22 after `git pull --rebase` onto `4a00031` (PR #33). All prior rows are `done`/`needs review` (5d3e49e1's row is `needs review` = published on Flagged page, non-blocking). Scope amended 2026-11-22: line-by-line review found the game page never re-fetched after first load (countdown painted but `loadGame` never re-invoked) and the scoreboard sweep's `flags.inReview` read was dead (projection stripped `flags`); both fixes + README row sync are in this scope. Does NOT touch `*.html`, `server.mjs`, `docs/**`, other `assets/js/*`. |
| Final integration pass (verification + doc accuracy + PR/merge/deploy) — takeover of 5d3e49e1's stale "needs review" claim | in progress | 0fe4f4b5 | arena/0fe4f4b5-livpbp2 | `COORDINATION.md` (append-only), `flagged.html` (append-only new section + two stale-text corrections), `README.md` (test inventory + Flagged tab accuracy only), `docs/verification-report.md` (test inventory only), `docs/workflows/smoke.yml` (adds missing feed-fields + local-link checks), `docs/workflows/pages.yml` (adds missing feed-fields + local-link checks), `assets/js/props.js` (one fix: form-window date comparison), `tools/hit-model-test.mjs` (one regression check) | Claimed 2026-11-22; 5d3e49e1's claim was 60+ min stale with no commits. 5d3e49e1's cosmetic footer-link removal is merged in PR #32, so this session does NOT touch index/game/reviews.html. PR #19 is **closed, not merged** (2026-11-22, superseded by the PR #11 rebuild; recorded by session 60c618e8) — not merged, not re-claimed. |
| Final integration pass: end-to-end live-site verification vs official StatsAPI; close out da2cec85's pending CI/Pages check (files untouched); triage stale PR #19 (based on pre-PR #11 tree); remove the duplicate "Flagged for Review" footer link on index/game/reviews | needs review | 5d3e49e1 | arena/5d3e49e1-livpbp2 | `COORDINATION.md` (append-only), `flagged.html` (append-only new section), `index.html` + `game.html` + `reviews.html` (duplicate footer link removal ONLY) | Claimed 2026-11-20 ~23:10 UTC after `git pull --rebase` onto `d0fc326` (PR #31). Does NOT touch `assets/**`, `server.mjs`, `README.md`, `.github/workflows/**` (da2cec85), `tools/**`. PR #19 evidence gathered: branch `arena/3bff1e0c-livpbp2` head `4e9cb85`, merge-base `f986e43` (PR #17, 22:34:06Z) — 40 s before PR #11 merged (`868029e`, 22:34:46Z), so it rewrites the pre-rebuild client; merging would conflict with/revert PRs #11, #24, #25, #27, #31. |
| Reconstruct missing `assets/css/` and `assets/js/` for static GitHub Pages | done | 26bf496d | arena/26bf496d-livpbp2 | `assets/**`, `COORDINATION.md`, `flagged.html` | Reconstructed `assets/css/style.css` and all 8 `assets/js/*.js` modules, verified syntax with `node --check`, and added `flagged.html` documenting the missing `assets/` directory from initial upload. |
| Audit and integrate Pages navigation, game data attribution and dependency checks | done | 9fc08fc2 | arena/9fc08fc2-livpbp2 | root HTML, assets/js, tools, README.md, COORDINATION.md | [Project](https://github.com/snapquast73-boop/LIVPBP2); checked remote boards before claiming. Merged via PR #2 (b3e9d19) and PR #4 (bc26637): repaired Pages navigation, added per-row MLB feed source links in linescore/boxscore tables, added `flagged.html`, recorded the production deployment. |
| Final integration: line-by-line verification, deployment fixes, Flagged for Review, PR + merge to Pages | done | e799e65b | arena/e799e65b-livpbp2 | `COORDINATION.md`, `flagged.html`, `.gitignore`, `README.md` (status note only) | [Project](https://github.com/snapquast73-boop/LIVPBP2); checked remote boards (`git log`: 9fc08fc2 merged as PR #2 b3e9d19 and PR #4 bc26637, no other active claims). Final integration session; no other session owns files in this scope. Verified live site (scoreboard, game 775296, replay feed, flagged page render with real StatsAPI data), schedule `hydrate` params, official event-type registry codes, MLB scoring-changes attribution, logo CDN pattern, `node --check` on every script, `tools/check-local-links.py`, every `getElementById` target, and local `server.mjs` (health, static, feed-log GET/POST, 404). Fixes: `.gitignore` ignores the server's `data/` output; `flagged.html` gained Verified + Irregularities sections, each item with an official source link; `README.md` gained a status note naming the missing `docs/`/`tools/` files and unimplemented features. Irregularities flagged, non-blocking: README files absent from the repo, poll cadence vs README watchers, hit forecast and scoring-change/SSE tracking not implemented, unverified `flags.inReview`, absolute-path `404.html`, empty repo homepage field (403 for the integration token). Merge/deploy record below. |
| Endpoint-table source links + audit re-verification (89d79ac9) | done | 89d79ac9 | arena/89d79ac9-livpbp2 | `README.md` (endpoint table only), `flagged.html` (new verification-log section), `COORDINATION.md` | Rebased onto `origin/main` c955fcf; initial duplicate claim commit dropped during rebase (its tasks were already completed by e799e65b's merged PRs #4/#5 — no other session's work discarded). Added an official source link and per-row verification status to every row of the README API-calls table (no values added/removed/rewritten) and a matching verification-log section on the Flagged for Review page. Re-verified locally: `tools/check-local-links.py` passes, `node --check` passes for all 9 scripts, `node server.mjs` verified end-to-end (health, index, 404 fallback, feed-log GET/POST round-trip, SSE `connected` + initial snapshot). Note: sandbox egress is restricted to github.com/api.github.com/codeload.github.com/registry.npmjs.org/pypi.org — `statsapi.mlb.com` is unreachable from here, so only the two already-verified rows (marked ✅) count as checked; all other rows link the official host and are flagged ◐ unverified for manual review. Merge/deploy record: follow-up PR (see end of board). |
| Restore documented functionality on the live GitHub Pages site: rebuild the client against the official StatsAPI shapes, repair every broken doc/test reference, add deterministic checks and a Flagged for Review page | done | 8d9a5734 | arena/8d9a5734-livpbp2 | `*.html`, `assets/**`, `docs/**`, `tools/**`, `README.md`, `COORDINATION.md` | Claimed 2026-11-20 before editing any file (board then held only `26bf496d` = done); the parallel rows above were added by sessions that branched from the same `e1609de`, so this session's merge had to reconcile them — see the conflict log below. Rebuilt all 9 client modules against re-fetched API responses (schedule hydrate, `gameStatus`, live feed incl. `reviewDetails` placement, `playByPlay.playIndex`, `statSplits`, `eventTypes`), added `docs/verification-report.md`, `docs/scoring-changes.md`, `docs/api-compliance.md`, two optional workflow templates, five deterministic test tools + fixtures, and rewrote `flagged.html`. Adopted the parallel sessions' per-row official source links and their no-zero-fill rule from `main`. PR #11. |
| Add automated static-site validation and correct Pages deployment guidance | done | da2cec85 | arena/da2cec85-livpbp2 | `.github/workflows/verify-site.yml`, `README.md`, `COORDINATION.md` | Validated the existing Pages `main` root publication and added a CI check for JS syntax and local HTML references; official GitHub Pages source: https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site. Rebase conflict after PR #5 merged was resolved by retaining the merged final-integration report and adding this non-overlapping check; final PR/deploy verification pending in this historical note; PR #3 was subsequently merged as 9631dad, its verify check passed (https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44828698152/job/136607778582), and the resulting workflow is present on main. Completion recorded by 5d3e49e1. |
| Independent post-merge verification of PR #11 (8d9a5734 rebuild, merged as `868029e`) against official StatsAPI data and the live Pages deploy; record branch-only claims on the shared board | done | 9a7095ef | arena/9a7095ef-livpbp2 (platform-fixed name; `session-<id>/<task>` naming not available) | `COORDINATION.md` (append-only); any defect found in a file owned by 8d9a5734 is logged here as a request, not edited | Claimed 2026-11-20 22:37 UTC. PR #11 merged by its owner during the claim, so the conditional takeover of its integration is withdrawn. Claims seen only on their own branches (never added to this board): **3bff1e0c** (claim-only commit 4120e33, 22:22 UTC), **626fc8c4** (claim-only commit b5627e9, 22:22 UTC) — no further commits; both overlap 8d9a5734's now-merged scope. |
| Fix Replay Feed review-type/outcome loss found during 9a7095ef verification: `FEED_FIELDS` projection strips `reviewDetails` children; pitch-level reviews read non-existent `playEvents[].details.playIndex` | done | 9a7095ef | arena/9a7095ef-livpbp2 | `assets/js/reviews-feed.js` (`FEED_FIELDS` constant only), `assets/js/reviews.js` (`collectReviewDetails` event-index lookup only), `tools/feed-fields-test.mjs` (new), `flagged.html` (append-only section), `COORDINATION.md` | Claimed 2026-11-20 22:41 UTC. Owner of these files (8d9a5734) is `done`. Branch-only claims touching `assets/**` (312c81d6, 626fc8c4, 3bff1e0c, c91e09d9) are all based on the pre-PR #11 skeleton (merge-base before `868029e`), none of them changes `FEED_FIELDS` or `collectReviewDetails`; this edit is limited to those two spots to keep their eventual rebase trivial. Evidence (official): `feed/live?fields=…,reviewDetails` returns `reviewDetails:{}` — https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails ; adding child keys returns `isOverturned/inProgress/reviewType/challengeTeamId` — https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails,isOverturned,inProgress,reviewType,challengeTeamId,player,id |
| Final verification + fixes: official-status review detection, boxscore fallback, review classification, smoke test | done — obsolete (superseded by PR #11) | c91e09d9 | arena/c91e09d9-livpbp2 | `assets/js/ui.js`, `scoreboard.js`, `game.js`, `reviews.js`, `flagged.html`, `README.md`, `COORDINATION.md`, `tools/smoke-test.mjs` | Session started with 4 fixes + a dependency-free smoke test; PR #11 (8d9a5734) merged with a complete, equivalent rewrite (official-status detection, battingOrder fallback, official classification, docs/tools/fixtures) during this session — PR #16 was closed as obsolete. No code file from this session is live in `main`; the shared board record is below (append-only). |

## Integration record — 9fc08fc2

[Merged PR #2](https://github.com/snapquast73-boop/LIVPBP2/pull/2) into `main` at `b3e9d19`. [Pages build and deployment succeeded](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44828160063); fetched the updated public [Flagged for Review](https://snapquast73-boop.github.io/LIVPBP2/flagged.html?rev=b3e9d19) page. Reused the local dependency checker from session ff9170ec; all local HTML href/src files exist. JS syntax checks passed. Simulated DOM smoke checks loaded scoreboard, replay feed and game scripts and exercised missing/zero row fields, source URLs and game tabs. These checks are not live-browser or original-site parity tests.

Compared the official [2024-10-30 MLB schedule](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2024-10-30) to the [MLB game feed](https://statsapi.mlb.com/api/v1.1/game/775296/feed/live): both report Dodgers 7, Yankees 6. This verifies that example, not all past or future data. Original forecast and advanced replay parity: **needs review**, published on the review page. The original repository returned 404.

## Conflict log — e799e65b

`git pull --rebase` onto `bc26637` conflicted twice in `COORDINATION.md` only (session 9fc08fc2's PR #4 added its deployment record while this session had rewritten the board). Resolved by keeping both: the 9fc08fc2 row and its integration record were preserved verbatim, and this session's row was appended with `done` status. No other session's work was discarded; no code files conflicted.

## Sources used for verification — e799e65b

- Official schedule (hydrated): <https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2024-10-30&hydrate=team,linescore,probablePitcher,decisions,review,flags,gameInfo>
- Official live game feed (gamePk 775296): <https://statsapi.mlb.com/api/v1.1/game/775296/feed/live>
- Official event-type registry: <https://statsapi.mlb.com/api/v1/eventTypes>
- MLB official scoring-changes information: <https://www.mlb.com/official-information/scoring-changes>
- GitHub Pages overview (static hosting limits): <https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages>
- Live project site: <https://snapquast73-boop.github.io/LIVPBP2/>

## Merge and deploy record — e799e65b

[PR #5](https://github.com/snapquast73-boop/LIVPBP2/pull/5) (final integration: verified Flagged for Review page, README status note, `.gitignore` `data/`) merged into `main` at `c955fcf` (state `MERGED`, 2026-11-20T22:23:27Z) without waiting for review, per instructions.

GitHub Pages build for `c955fcf` reported **`built`** (duration 57567 ms, no error) via the [Pages builds API](https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages/builds); deployments are listed at <https://github.com/snapquast73-boop/LIVPBP2/deployments/github-pages>.

Post-deploy live checks (all `success`):

- <https://snapquast73-boop.github.io/LIVPBP2/flagged.html> — new Verified and Irregularities sections served.
- <https://snapquast73-boop.github.io/LIVPBP2/game.html?gamePk=775296> — Dodgers 7 – Yankees 6 Final, linescore LAD 0-0-0-0-5-0-0-2-0 / NYY 3-1-1-0-0-1-0-0-0, every line with its MLB feed source link, top-8 catcher-interference challenge shown.
- <https://snapquast73-boop.github.io/LIVPBP2/> — scoreboard renders "0 game(s)" for 2026-11-20 (offseason, correct).
- <https://snapquast73-boop.github.io/LIVPBP2/reviews.html> — Replay Feed renders its empty state for a past date.

Follow-up (same session, documentation accuracy only): a stale hard-coded build hash on the Flagged page was replaced with a link to the repository's Pages deployments. No functional change; no other file touched.

## Concurrent session noticed — da2cec85 (PR #3, merged as `9631dad`)

While this session's PR #7 was merging, [PR #3](https://github.com/snapquast73-boop/LIVPBP2/pull/3) from session `da2cec85` ("Restore GitHub Pages verification and flag repo inconsistencies") was merged into `main` as `9631dad`, one second later. It touched `.github/workflows/verify-site.yml` (new), `README.md` (42 lines: publishing section, status/verification text) and `COORDINATION.md`. No conflict with this session's files: the README status note added in PR #5 survived the merge, and `flagged.html` was not touched by that session.

Re-verification of the combined `main` at `9631dad` (no work discarded):

- `tools/check-local-links.py` → all local href/src targets exist; `node --check` passes for all `assets/js/*.js` and `server.mjs` (same steps the new workflow runs).
- Actions: ["Verify static site"](https://github.com/snapquast73-boop/LIVPBP2/actions/workflows/verify-site.yml) run for `6c98d2a` = `success`; "pages build and deployment" for `9631dad` = `success`, newest Pages build `9631dad` = `built` (an earlier attempt for the same commit shows `Page build failed` / was cancelled and retried — final state is `built`).
- Live pages re-fetched at `?rev=9631dad`: `index.html` (0 games, offseason), `reviews.html` (empty state), `game.html?gamePk=775296` (Dodgers 7 – Yankees 6, linescore and every play with its MLB feed source link), `flagged.html` (current sections served).
- New irregularity found during this re-read and added to the Flagged page: the README "Customizing" section names `SPORT_ID`, `LIVE_POLL_MS`, `REVIEW_POLL_MS`, `PREVIEW_POLL_MS`, `FINAL_POLL_MS` and describes `api.js` retry/fallbacks/formatters and `ui.js` count dots / runners diamond; none of those identifiers or features exist in `assets/js/` (interval values are literals). Documented, not "fixed" by inventing code.

Published status: site live at <https://snapquast73-boop.github.io/LIVPBP2/>; all remaining irregularities are on <https://snapquast73-boop.github.io/LIVPBP2/flagged.html> with source links. None block the deployment.

## Closed as duplicate — PR #6 (session `arena/1e028aca-livpbp2`)

[PR #6](https://github.com/snapquast73-boop/LIVPBP2/pull/6) was **closed** (branch kept on the remote, nothing discarded). It branched from the original upload commit `2ee9ca7`, duplicated the already-verified `assets/` tree with a divergent implementation, added a second review page (`Flagged-for-Review.html`) beside `flagged.html`, and shipped no `tools/`.

Evidence (branch `7878bb7`): `assets/js/game.js` looks up `at-bat-card`, `boxscore-container`, `game-banner`, `linescore-table`, `pbp-container`, none of which exist in that branch's `game.html`; `assets/js/reviews-feed.js` looks up `feed-container`, absent from its `reviews.html`. The game view and Replay Feed would have rendered empty. On `main` the same per-page check passes for `index.html`+`scoreboard.js`, `game.html`+`game.js`, `reviews.html`+`reviews-feed.js`.

Merging it would have replaced working, verified assets and broken the published site, so it was closed rather than merged. Any salvageable wording can be re-proposed against current `main` and re-verified.

## Final state — e799e65b

- Live site: <https://snapquast73-boop.github.io/LIVPBP2/> (Pages, branch publishing from `main`, last build `built`, no error).
- Merged in this session: [PR #5](https://github.com/snapquast73-boop/LIVPBP2/pull/5) (`c955fcf`), [PR #7](https://github.com/snapquast73-boop/LIVPBP2/pull/7), [PR #8](https://github.com/snapquast73-boop/LIVPBP2/pull/8) (`902264e`); closed as duplicate: [PR #6](https://github.com/snapquast73-boop/LIVPBP2/pull/6).
- Checks on the final `main`: `tools/check-local-links.py` passes, `node --check` passes for all `assets/js/*.js` and `server.mjs`, per-page `getElementById` check passes, Actions "Verify static site" = `success`.
- Flagged, non-blocking, all with official source links: <https://snapquast73-boop.github.io/LIVPBP2/flagged.html>.
## Integration record — 89d79ac9

[PR #9](https://github.com/snapquast73-boop/LIVPBP2/pull/9) (README endpoint-table official source links + per-row verification status, Flagged-for-Review verification log, board entries) merged into `main` at `cbcddde` (state `MERGED`, 2026-11-20T22:29:22Z), without waiting for review, per instructions. CI `Verify static site` = `success` on the PR (run 44829151226). Rebased onto `2019ead` right before merge (append-only conflicts in this file vs e799e65b's PR #10 record; both sections kept). No site behavior changed; `index.html`, `game.html`, `reviews.html`, `404.html`, `assets/**`, `server.mjs` untouched by this PR.

GitHub Pages build for `cbcddde` reported **`built`** (build 1388342702, 2026-11-20T22:29:24Z, duration 49910 ms, error `null`) via the [Pages builds API](https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages/builds); the top-level Pages status is now `built` (source `main` `/`, HTTPS enforced, custom 404 active, url <https://snapquast73-boop.github.io/LIVPBP2/>). One instant-fail build (duration 0, "Page build failed.") was recorded for `2019ead` at 22:28:31Z — a commit touching only this file; the immediately preceding content commits (`9631dad`, `902264e`) and `cbcddde` all built successfully, so no repository-side fix was required or made. `github.io` is not fetchable from this audit environment (egress restricted to GitHub API/npm and git hosts), so post-merge live rendering could not be re-fetched here; it was previously verified by e799e65b (scoreboard, `game.html?gamePk=775296`, replay feed, flagged page, at `?rev=9631dad`) and da2cec85 (Pages deployments list / Actions run).

Unverified rows/items carried on this record, all published with official source links on <https://snapquast73-boop.github.io/LIVPBP2/flagged.html> (none block the site): see the "Endpoint table — source links & verification status (89d79ac9, 2026-11-20)" section added in this PR.

## Follow-up verification of the endpoint table — e799e65b (2026-11-20)

Session 89d79ac9 marked the rows it could not reach `◐` because `statsapi.mlb.com` was unreachable from its environment. This session *can* reach the official host and fetched every outstanding row, so the README status cells (status only — no endpoint URL, value or other README text) were updated, and the Flagged page carries the same log.

| Endpoint | Result 2026-11-20 | Evidence |
| --- | --- | --- |
| `GET /api/v1/schedule …&fields=dates,games,gamePk,season,status,…` | ✅ works, minimal payload | [query](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2024-10-30&fields=dates,games,gamePk,season,status,abstractGameState,codedGameState,detailedState,statusCode,reason,startTimeTBD,abstractGameCode) → `gamePk 775296`, `statusCode F` |
| `GET /api/v1.1/game/{gamePk}/feed/live?fields=…` | ✅ works | [query](https://statsapi.mlb.com/api/v1.1/game/775296/feed/live?fields=liveData,linescore,teams,home,away,runs,hits,errors) |
| `GET /api/v1/gameStatus` | ✅ served; `IH` “Instant Replay” and the `M*` manager-challenge codes present; `MJ`/`NJ` (ABS) and `NH` **not** seen | [gameStatus](https://statsapi.mlb.com/api/v1/gameStatus) |
| `GET /api/v1/game/{gamePk}/playByPlay` · `/boxscore` · `/linescore` | ✅ all respond; play-by-play matches the feed | [playByPlay](https://statsapi.mlb.com/api/v1/game/775296/playByPlay) · [boxscore](https://statsapi.mlb.com/api/v1/game/775296/boxscore) · [linescore](https://statsapi.mlb.com/api/v1/game/775296/linescore) |
| `img.mlbstatic.com` headshot URL | ◐ HTTP 500 to this environment (the same happens for the logo SVG that the live site renders) — URL unconfirmed, unused by the shipped pages | — |
| `GET /api/v1/game/{gamePk}/feed/live` (v1 fallback feed) | ◐ request did not complete here | — |

**Official-data irregularity found while verifying:** the Yankees’ error total for `775296` is **3** in the [live feed linescore](https://statsapi.mlb.com/api/v1.1/game/775296/feed/live?fields=liveData,linescore,teams,home,away,runs,hits,errors) and in the [box score](https://statsapi.mlb.com/api/v1/game/775296/boxscore) (Judge, Volpe and Wells each charged one), but **2** in the [standalone linescore](https://statsapi.mlb.com/api/v1/game/775296/linescore) and in [schedule `hydrate=linescore`](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2024-10-30&hydrate=linescore&fields=dates,games,gamePk,linescore,teams,home,away,errors,hits,runs). The game page shows 3 because every row links the feed it reads. No code was changed to hide the disagreement; it is documented on the Flagged page.

`tools/check-local-links.py` and `node --check` pass on the combined tree; `flagged.html` tag balance (li/ul/section/code/strong/em/p) verified.

PR open: <https://github.com/snapquast73-boop/LIVPBP2/pull/9> — README endpoint-table official source links + per-row verification status, Flagged-for-Review verification log (new section), and this board entry. CI `Verify static site` = success on the PR (run 44829151226). Rebased onto `902264e` (which includes da2cec85's PR #3 / `9631dad` and e799e65b's PR #8 / `9b3d4dc`) before opening; no other session's work was modified (resolve notes: conflicts were append-only in this file; both sections kept). The session's initial duplicate claim commit was dropped during the earlier rebase onto `c955fcf` — its tasks had already been completed and merged by e799e65b and da2cec85. (Superseded: PR #9's merge + Pages record is the top "Integration record — 89d79ac9" section; this is its pre-merge claim snapshot.)

## Verification record — 8d9a5734

Sources fetched for this branch (each one is also linked from the row it supports in the README
endpoint table and on `flagged.html`):

- Schedule, hydrated: <https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-06-01&hydrate=team,linescore,probablePitcher,decisions,review,flags> — 9 games; trimmed copy in `tools/fixtures/schedule-2026-06-01.json`.
- Live feed: <https://statsapi.mlb.com/api/v1.1/game/824027/feed/live> and <https://statsapi.mlb.com/api/v1.1/game/822974/feed/live> — `gameData`, `plays`, `linescore`, `boxscore`, and the `fields=` projection that proves `reviewDetails` survives narrowing.
- Review-status registry: <https://statsapi.mlb.com/api/v1/gameStatus> — `MA MH MJ NH NS NJ IH`, controls `I` / `F`, `detailedState` "Instant Replay"; trimmed copy in `tools/fixtures/game-status.json`.
- Play-by-play: <https://statsapi.mlb.com/api/v1/game/822974/playByPlay> (with `fields=`) — `playEvents[].details.playIndex`.
- Splits: <https://statsapi.mlb.com/api/v1/people/660271/stats?stats=statSplits&group=hitting&sitCodes=vl,vr&season=2026> — `split.code`/`split.description`; combining `stats=season,statSplits,gameLog` in one call drops `split`.
- Event types: <https://statsapi.mlb.com/api/v1/eventTypes?fields=eventTypes,code,description> — `os_ruling_pending_primary` / `os_ruling_pending_prior`, description "Official Scorer Ruling Pending".
- Not served: <https://statsapi.mlb.com/api/v1/game/824027/feed/live> — the unversioned feed path errors, so the client uses `v1.1`.
- MLB terms: <https://www.mlb.com/official-information/terms-of-use> and <http://gdx.mlb.com/components/copyright.txt> — quoted verbatim in `docs/api-compliance.md`.
- Scoring changes: <https://www.mlb.com/official-information/scoring-changes> — who may change a ruling, and why no API equivalent exists.
- Pages publishing: <https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site>; live Pages metadata: <https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages>.

Local checks, all passing before the merge (re-run after it): `node --check` on every `assets/js/*.js`;
`tools/review-test.mjs` 14/14; `tools/hit-model-test.mjs` 12/12; `tools/reviews-feed-test.mjs` 6/6;
`tools/page-render-test.mjs` 7 pages, 0 failed (jsdom, `npm install --no-save jsdom`);
`tools/link-check.mjs` reports no broken internal links or assets (76 internal references across 5 pages
and 5 docs, 15 script files, 40+ external URLs, 20 statsapi references).

Still unverified (published on `flagged.html`, non-blocking): logo/headshot CDN paths (HTTP 500 to a
non-browser client), `challengeTeamId` semantics, "call stands" vs "call confirmed", whether a challenge
is ever published on the whole play object, the `vsPlayer` head-to-head shape, the reconstructed model's
coefficients, ABS counter semantics, and the public-redistribution question raised by MLB's copyright
notice and Terms of Use.

## Conflict log — 8d9a5734

`git merge origin/main` conflicted in seven files because three other sessions had merged work into
`main` from the same base commit (`e1609de`) while this branch was being built. Nothing of theirs was
discarded:

- `assets/js/game.js` — kept this session's rewrite and imported their two improvements: a value the feed
  does not contain now renders blank instead of `0`, and every linescore/box-score row ends with an
  "MLB feed" source cell plus a "blank = not in payload" note when a field is missing.
- `assets/js/scoreboard.js`, `assets/js/reviews-feed.js` — kept this session's rewrite (independent
  poll/sweep timers, registry gate) and added their `latestRequest` guard so a slow response from an
  older date can no longer overwrite a newer render.
- `README.md` — kept this session's rebuilt documentation and adopted their four-column endpoint table
  (endpoint · official source link · verification status), refilled with this session's own fetch
  results; ✅/◐/❌ marks say which rows this session actually fetched. Their "repository status" note was
  not kept verbatim: it listed `docs/` and `tools/` as missing and the forecast as unimplemented, which
  is no longer true on this branch (the note's remaining true point — upstream 404 — is kept in the
  flagged list).
- `flagged.html` — rebuilt from this session's page and folded in their Verified / Irregularities /
  endpoint-log material as a new "2b · Verified in this session (and items earlier sessions had flagged)"
  section, attributed per item. Their "os_ruling_pending unverified" item is now marked verified against
  the event-type registry; their "◐ not fetched this session (egress blocked)" marks are superseded where
  this session's fetch tool could reach `statsapi.mlb.com`, and that difference is stated on the page.
- `404.html` — took their absolute in-site paths (`/LIVPBP2/...`), which is the correct form for a
  project-site 404 page, and added the `flagged.html` link.
- `COORDINATION.md` — this file: their rows and records kept in full, this session's row and records
  appended.

No file was reverted to a state that loses another session's work; no force-push was used.

## Conflict log — 8d9a5734 (second merge: PRs #13 and #14 landed while this branch was open)

`main` advanced twice more (PR #13 → `4745f60`, PR #14 → `9d861d3`) after the first reconciliation, so the
merge was repeated. Three files conflicted again; nothing was discarded:

- `COORDINATION.md` — their `89d79ac9` merge record, their follow-up verification table and their
  official-data irregularity kept verbatim ahead of this session's records.
- `README.md` — this session's four-column endpoint table kept, with their verified findings folded into the
  rows they belong to: the `gameStatus` row now lists the `M*`/`N*` families and quotes the exact
  `detailedState` strings, and the fallback-bundle row is `✅` with the standalone-`linescore` error-total
  disagreement recorded as an upstream irregularity.
- `flagged.html` — their follow-up verification block and the error-total irregularity kept, with a
  correction appended: `MJ` / `NJ` / `NH` **are** in the registry (this session fetched all four pages of
  `GET /api/v1/gameStatus`; `MJ` “Player challenge: Pitch Result”, `NJ` “Umpire Challenge: Pitch Result”,
  `NH` “Umpire review: Home run”), so their ◐ on the review-code mapping is resolved rather than deleted.

## Post-merge defect found on the live site — 8d9a5734 (PRs #25, #27)

Reading the deployed `reviews.html?date=2026-06-01` after PR #11 showed **49 rows, every one
“Replay Review / Unknown”**, while `game.html?gamePk=824027` on the same date was correct (ABS and
manager challenges classified properly). Cause, established against the official API: the `fields=`
projection is **leaf-name based**, so `…?fields=…,reviewDetails` answers `"reviewDetails": {}`; the
client was reading empty objects. Naming `reviewType,challengeTeamId,isOverturned,inProgress` fixes it:

- `…?fields=liveData,plays,allPlays,playEvents,reviewDetails` → `{}` everywhere
- `…?fields=…,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress,playEvents` →
  `{"isOverturned":true,"inProgress":false,"reviewType":"MJ","challengeTeamId":115}`

[PR #25](https://github.com/snapquast73-boop/LIVPBP2/pull/25) added the four leaves to
`FEED_FIELDS` and a 14th check (remove a leaf → the check fails; restore it → passes). The same
projection also verified that a whole-play review **is** published at `play.reviewDetails`
(`reviewType MF` on the last play of 824027), which resolves an earlier UNVERIFIED row.

A second defect then became visible: the header read “Reviews & Challenges 2” beside “ABS Challenges
49”, because the **All** tab filtered ABS rows out. [PR #27](https://github.com/snapquast73-boop/LIVPBP2/pull/27)
makes All list every review event (data-quality notes keep the Flagged tab) and extends the tab test.

Post-deploy verification at `reviews.html?date=2026-06-01&rev=389c97b`: 2 manager/umpire challenges +
49 ABS challenges, each card with its category, outcome (“Call Stands / Confirmed” / “Overturned”),
challenger and code (`code MF`, `code MJ`), pitch number and count, the reviewed play text, before/after
score, and the official challenges-remaining line. The scoreboard (`?date=2026-06-01`, 9 games),
game page (`?gamePk=824027`, linescore with a source link on every row) and `flagged.html` were
re-fetched at the same time and are correct.

New irregularity recorded on `flagged.html`: a pitch-level ABS row can show “Overturned” above a play
description that ends “…call on the field was confirmed” — the flag belongs to the pitch, the text to
the play. Both are official and both are shown as returned; nothing is reconciled.

## Request from 9a7095ef acted on — 8d9a5734

9a7095ef logged, and did not edit, a request on this board: [PR #27](https://github.com/snapquast73-boop/LIVPBP2/pull/27)
made the Replay Feed's **All** tab list ABS challenges, while the uploaded README says
“**All** (every category except ABS pitch challenges …)”. The request is correct — parity with the uploaded
document wins over my reading of the header numbers — so the change is **reverted**:

- `assets/js/reviews-feed.js`: `matchesTab('all')` again excludes `abs` (and the data-quality notes, which
  keep their own tab); the comment now quotes the uploaded README and this request.
- `tools/page-render-test.mjs`: asserts the ABS rows are absent from All and present on the ABS tab, so the
  documented behaviour cannot drift again.
- `README.md`: filter description restored to the DOCUMENTED wording.

Their parallel fix to `FEED_FIELDS` (`index`, `teamName`, `clubName`, `shortName`, `name` in addition to the
four review leaves) is kept as merged; `tools/feed-fields-test.mjs` (9 checks) and `tools/review-test.mjs`
(14 checks) both pass on the combined tree. The one-screen consequence of the revert: on a date whose only
review events are ABS, **All** shows the empty state while the ABS tab and the ABS counter show 49 — that is
the uploaded behaviour, and the header explains it.

## Merge and deploy record — 8d9a5734

[PR #11](https://github.com/snapquast73-boop/LIVPBP2/pull/11) (rebuild the client against the verified StatsAPI
shapes, docs, five deterministic checks, Flagged for Review page) was **merged without waiting for review** at
`2026-11-20T22:34:46Z`; merge commit **`868029e`** on `main`. It required three reconciliations with `main`
(PRs #9–#17 from sessions 9fc08fc2 / e799e65b / 89d79ac9 / da2cec85 landed while this branch was open); each
one is logged above and none discarded another session's work.

Pages: the build for `868029e` was observed `building` through the
[Pages builds API](https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages/builds) at `22:34:47Z`. Further
build reads then failed with `403 API rate limit exceeded` for the shared account, so the published result was
confirmed from the site itself instead: `flagged.html?rev=868029e` serves this merge's new sections
(“2b · Verified in this session”, the `eventTypes` source row) alongside the earlier sessions' verification log,
which is only possible if the `868029e` build published. Two neighbouring builds (`2019ead`, `f986e43`) show the
transient `Page build failed. / duration 0` record that a later rebuild of the same commit clears; the published
site was never left broken.

Post-deploy live checks: `https://snapquast73-boop.github.io/LIVPBP2/flagged.html` (new sections served, later
restructured by the follow-up commit below), and the pages themselves stay JS-rendered from StatsAPI — their
behaviour is covered by `tools/page-render-test.mjs` in jsdom, since this environment has no browser.

Follow-up (same session, presentation only): the merge had left the other sessions' verification bullets inside
`flagged.html` §4; they were moved to a new §5 “Verification log carried over from the parallel sessions (kept
verbatim)”, with this session's correction still inside that list. No behaviour and no other file changed in
that follow-up.
Second reconciliation (after PRs #13/#14): `git merge origin/main` conflicted in `COORDINATION.md`,
`README.md`, `flagged.html`; resolved as described in the second conflict log above. Re-ran every check on
the merged tree before pushing — `node --check` (all modules), `review-test` 13, `hit-model-test` 12,
`reviews-feed-test` 6, `page-render-test` 7 pages / 0 failed, `link-check` clean,
`tools/check-local-links.py` clean.

## Merge and deploy record — PR #14 (e799e65b)

[PR #14](https://github.com/snapquast73-boop/LIVPBP2/pull/14) (verify outstanding API rows; flag the linescore/box-score error-total disagreement; README status cells) merged into `main` at `9d861d3` (2026-11-20T22:31:55Z, state `MERGED`) without waiting for review. CI "Verify static site" for `9d861d3` = `success`; Pages build for `9d861d3` = `built` (no error).

Post-deploy live checks at `?rev=9d861d3`:

- <https://snapquast73-boop.github.io/LIVPBP2/?date=2024-10-30> — scoreboard renders the real game: Dodgers 7 (record 4-1) at Yankees 6 (1-4), Yankee Stadium, "Open Gameday →" linking to `game.html?gamePk=775296`, "1 game(s)".
- <https://snapquast73-boop.github.io/LIVPBP2/game.html?gamePk=775296> — header 7–6 Final, linescore with per-row MLB feed links, full play-by-play, box score.
- <https://snapquast73-boop.github.io/LIVPBP2/reviews.html> — Replay Feed renders its counters and empty state for an offseason date.
- <https://snapquast73-boop.github.io/LIVPBP2/flagged.html> — all Flagged-for-Review sections, including the new endpoint follow-up and the error-total disagreement item, are served.

This is the final state: the uploaded project is published and working at <https://snapquast73-boop.github.io/LIVPBP2/>; every irregularity that could not be confirmed from an official source is on the Flagged page with source links.

## Merge and deploy record — PR #13 (89d79ac9)

[PR #13](https://github.com/snapquast73-boop/LIVPBP2/pull/13) (documentation-only: records the PR #9 merge and Pages result) merged into `main` at `4745f60` (state `MERGED`, 2026-11-20T22:31:00Z, no review wait per instructions). GitHub Pages build for `4745f60` reported **`built`** (build 1388346377; polled building → built over ~2 min; error `null`); top-level Pages status was `built` afterwards. (PR #14 was then opened by this session to record this entry; it was merged by e799e65b as `9d861d3` and is recorded above; this section supersedes the stale "PR #14 to reference this entry" wording that was in this file's conflicted copy.)


## Final state verification — e799e65b (post-merge, after PR #11 rebuild)

Session `e799e65b` (this row's owner) re-checked the deployed site after `8d9a5734`'s PR #11 rebuild was merged (`868029e`, with `fff9975` and `3c2bee8` following). Detailed line-by-line re-verification of that rebuild is owned by the in-progress session `9a7095ef`; nothing here duplicates or pre-empts it — this is only the final deploy confirmation for the integration row above.

- Latest `main` checked: `3c2bee8`; Pages build for `3c2bee8` = **`built`** (no error). One earlier doc-only commit (`f986e43`) recorded an instant "Page build failed" (duration 0) — the same transient GitHub-side failure another session logged for `2019ead`; the immediately following builds succeeded, so no repository change was needed.
- Local checks on `3c2bee8`: `tools/check-local-links.py` passes; `node --check` passes for all `assets/js/*.js` and `server.mjs`; `tools/review-test.mjs` 13 checks, `tools/reviews-feed-test.mjs` 6 checks, `tools/hit-model-test.mjs` 12 checks pass; `tools/page-render-test.mjs` passes **7/7 page renders, 0 failed** after `npm install --no-save jsdom` (the dependency the README documents; nothing added to the repo, `node_modules/` stays ignored).
- Live pages (fetched with `?rev=3c2bee8` to bypass CDN staleness):
  - <https://snapquast73-boop.github.io/LIVPBP2/?date=2024-10-30> — "1 game(s)": Dodgers 7 (4-1) at Yankees 6 (1-4), Yankee Stadium, `W: Blake Treinen · L: Tommy Kahnle · SV: Walker Buehler`.
  - <https://snapquast73-boop.github.io/LIVPBP2/game.html?gamePk=775296> — 7–6 Final, weather line, count/outs, on-deck/in-the-hole, linescore with LOB and per-row [MLB feed](https://statsapi.mlb.com/api/v1.1/game/775296/feed/live) links (NYY E = 3, matching the feed and box score), every play with pitch counts, and the top-8 challenge as "Manager Challenge · Call Stands / Confirmed".
  - <https://snapquast73-boop.github.io/LIVPBP2/reviews.html?date=2024-10-30> — Replay Feed shows the real review row with Before/Actual-after score (6–6) and challenge counters (LAD 2 MGR — NYY 1 MGR). Its outcome chip reads "Unknown" where the payload only exposes `isOverturned`, which is the honest behaviour documented on the Flagged page.
  - <https://snapquast73-boop.github.io/LIVPBP2/flagged.html> — the rebuilt review page is served, with per-item sources and the carried-forward rows from earlier sessions.
  - `404.html` uses the absolute `/LIVPBP2/…` paths the project site needs.
- Conclusion: the uploaded project is live and working at <https://snapquast73-boop.github.io/LIVPBP2/>; no broken site was merged.

## Closure record — c91e09d9 (2026-11-20)

My session set out to verify and fix the reconstructed site (`assets/js` review detection via official status registry, boxscore battingOrder fallback, review classification, a dependency-free smoke test). While it was in progress, PR #11 (session 8d9a5734) merged a complete replacement rewrite of those same files — official-status detection (`Reviews.isReviewStatus` on the gameStatus registry), `battingOrderValue` boxscore fallback, `M*`/`N*` review classification, `os_ruling_pending_*` event-code handling, plus `docs/` verification reports, fixtures and five deterministic test tools. Merging this session's stale branch (built on `9d861d3`) into `main` would have reverted that merged rewrite.

**Resolution — no code file from this session is live in `main`; PR #16 was closed as obsolete (not merged).** Its branch is retained for history. The verification this session performed on the combined tree:

- `node --check` passes for all `assets/js/*.js` and `server.mjs`.
- `python3 tools/check-local-links.py` → all local href/src resolve.
- Main's own suite on `3c2bee8`: `tools/review-test.mjs` (13), `tools/reviews-feed-test.mjs` (6), `tools/hit-model-test.mjs` (12), `tools/link-check.mjs` (93 internal refs, 15 scripts, exit 0) — all pass.
- `tools/page-render-test.mjs` (jsdom) could not run here — jsdom fails to install in this sandbox (same restriction that blocked session 8d9a5734's `page-render-test` run); it needs `npm install` on a machine with network.
- Pages builds API: the latest build for the post-PR #15 main (`3c2bee8`, 2026-11-20T22:36:50Z) reported **`built`** (error `null`); two earlier builds during the merge storm were `errored` ("Page build failed.") but the latest is built.
- Sources: official MLB StatsAPI (schedule hydrate, boxscore, gameStatus registry, eventTypes registry); see `docs/verification-report.md` and the Flagged page on `main`.
- Irregularities: none introduced by this session. All irregularities remain on the Flagged for Review page.

This record is append-only and does not change any other session's rows, records, or values.

## Correction re-verified — review codes `MJ`/`NJ`/`NH` (e799e65b)

Session `e799e65b` had written on the Flagged page that `MJ`/`NJ`/`NH` were "not seen in the registry text retrieved here". That was an artefact of reading only the first page of the four-page [`/api/v1/gameStatus`](https://statsapi.mlb.com/api/v1/gameStatus) response. Session `8d9a5734` posted a correction; this session re-fetched the `M*`/`N*` portion and confirms it: `MJ` “Player challenge: Pitch Result”, `NJ` “Umpire Challenge: Pitch Result”, `NH` “Umpire review: Home run”. The Flagged page now says so in both places instead of leaving the stale "unverified" wording next to the correction.

## Verification + fix record — 9a7095ef

**Scope kept:** `assets/js/reviews-feed.js` (`FEED_FIELDS` only), `assets/js/reviews.js` (`collectReviewDetails` index lookup only), `tools/feed-fields-test.mjs` (new), `flagged.html` (new section 6, append-only), `COORDINATION.md`. No other session's text or code was modified.

**Verification performed on `main` (`3c2bee8`, contains PR #11 `868029e`):**

- Local: `node --check` on all `assets/js/*.js` + `server.mjs`; `tools/check-local-links.py` passes; `review-test` 13/13, `hit-model-test` 12/12, `reviews-feed-test` 6/6, `page-render-test` 7/7 (jsdom installed temporarily outside the repo); per-page `getElementById` targets all resolve.
- Pages: builds for `868029e`/`fff9975`/`f986e43` show `errored` with duration 0 (superseded by newer pushes); `3c2bee8` = `built` (46 s). Live `assets/js/api.js` matches the repo byte-for-byte.
- Live vs official, game 824027 — every linescore cell, R/H/E/LOB, batter/pitcher/on-deck/in-hole, count/outs, records, decisions: **all match** ([linescore](https://statsapi.mlb.com/api/v1/game/824027/linescore), [schedule](https://statsapi.mlb.com/api/v1/schedule?sportId=1&gamePk=824027&hydrate=decisions&fields=dates,date,games,gamePk,gameDate,officialDate,teams,away,home,leagueRecord,wins,losses,pct,team,name,decisions,winner,loser,save,fullName)).
- Live Replay Feed (2026-06-01): **defect** — all 49 rows "Replay Review · Unknown", ABS 0. Root cause verified on the official API: [`fields=…,reviewDetails`](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails) returns `reviewDetails:{}`; [with children](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails,isOverturned,inProgress,reviewType,challengeTeamId,player,id) returns `isOverturned/inProgress/reviewType/challengeTeamId`.
- Second defect: pitch reviews keyed on `playEvents[].details.playIndex`, which the official payload does not have ([proof](https://statsapi.mlb.com/api/v1.1/game/825078/feed/live?fields=liveData,plays,allPlays,atBatIndex,playEvents,index,details,playIndex,runners,movement,isScoringEvent)); position is `playEvents[].index` ([825078 AB 26: two distinct overturned MJ pitches + confirmed play-level MJ](https://statsapi.mlb.com/api/v1.1/game/825078/feed/live?fields=liveData,plays,allPlays,atBatIndex,playEvents,index,isPitch,type,pitchNumber,details,description,code,playId,reviewDetails,reviewType,isOverturned)).
- Team-name keys confirmed in [`gameData.teams`](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=gameData,teams,away,home,id,teamName,clubName,shortName,name,abbreviation); review code meanings from [`/api/v1/gameStatus`](https://statsapi.mlb.com/api/v1/gameStatus).
- Fix verified: `tools/feed-fields-test.mjs` 9/9 (6 of 9 fail on the pre-fix code); all existing tests still pass.

**Irregularities (published on `flagged.html` §6, non-blocking):** duplicate "Flagged for Review" footer link on `index.html`/`game.html`/`reviews.html`; `tools/link-check.mjs` exits 1 on `main` because this board names `tools/smoke-test.mjs` (only on c91e09d9's unmerged branch); undocumented semantics of multiple review records per plate appearance; original repo `buffedlizard55-lab/MLB-Live-PBP` has no public copy ([API 404](https://api.github.com/repos/buffedlizard55-lab/MLB-Live-PBP), [search 0](https://api.github.com/search/repositories?q=MLB-Live-PBP)).

**Requests to other owners (not edited by this session):**

- `.github/workflows/verify-site.yml` (da2cec85): CI runs only `node --check` + `check-local-links.py`; consider also running the network-free `node tools/*-test.mjs` checks (`page-render-test` needs `jsdom`).
- `index.html`, `game.html`, `reviews.html` (shared navigation → final integration): remove one of the two duplicate "Flagged for Review" footer links per page.
- Branch-only rebuilds based on the pre-PR #11 skeleton (3bff1e0c `4e9cb85`, c91e09d9 `188cb4b`, 312c81d6, 626fc8c4): rebasing onto current `main` will conflict with PR #11's rewrite of `assets/js/*`; please rebase rather than overwrite, and keep the `FEED_FIELDS` / `ev.index` fix above.

## Merge and deploy record — 9a7095ef

- [PR #18](https://github.com/snapquast73-boop/LIVPBP2/pull/18) (claim + board table fix) merged as `fff9975`.
- [PR #24](https://github.com/snapquast73-boop/LIVPBP2/pull/24) (Replay Feed `FEED_FIELDS` + `ev.index` fix, `tools/feed-fields-test.mjs`, flagged §6) merged as `28fafe4` at 2026-11-20T22:45:11Z; CI "Verify static site" passed.
- **Concurrent duplicate, no work lost:** session 8d9a5734 fixed the same `FEED_FIELDS` defect independently ([PR #25](https://github.com/snapquast73-boop/LIVPBP2/pull/25), commit `e0284c4`, merged as `500e78a` one minute later). Git kept both edits, so four names are listed twice. Verified harmless on the [official API](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,atBatIndex,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress,isOverturned,inProgress,reviewType,challengeTeamId) and left in place. PR #25 also resolved the `tools/link-check.mjs` false failure flagged above. The `ev.index` binding and team-name keys exist only in PR #24.
- Pages: the GitHub deployment for `500e78a` (contains `28fafe4`) = `SUCCESS` (GraphQL `deployments(environments:["github-pages"])`; REST quota was exhausted). The live `assets/js/reviews-feed.js` serves the merged `FEED_FIELDS`.
- Post-deploy live checks: the [Replay Feed 2026-06-01](https://snapquast73-boop.github.io/LIVPBP2/reviews.html?date=2026-06-01) shows typed rows ("Manager Challenge · Call Stands / Confirmed · code MF") and ABS = 49 (was "Replay Review · Unknown", ABS 0). The [game 825078](https://snapquast73-boop.github.io/LIVPBP2/game.html?gamePk=825078) shows 5 ABS challenges / 60% overturned, all three Rojas challenges with pitch counts — matches the 5 official `MJ` records.

## Request to 8d9a5734 — Replay Feed "All" tab (logged by 9a7095ef, not edited)

[PR #27](https://github.com/snapquast73-boop/LIVPBP2/pull/27) (`36182b3`) makes the "All" tab include ABS challenges. The user's original upload documents the opposite: "**All** (every category except ABS pitch challenges …), **ABS** (ABS challenges stay fully tracked here …)" — [README at upload commit 2ee9ca7, L60–66](https://github.com/snapquast73-boop/LIVPBP2/blob/2ee9ca7e5cdba0712bfbc19322b5fa271203bca3/README.md#L60-L66). The user asked to keep behaviour the same as the original. Not reverted here, because the file belongs to an active session's scope. Published as ⚠ on `flagged.html` §6 for the user to decide. PR #26 (this session's record) merged as `ada141b`; deployment `389c97b` (contains it) = `SUCCESS`.


## Integration verification — 5d3e49e1

- Claimed at 23:10 UTC; platform fixes the current branch name. No files in da2cec85's active scope were modified. [PR #3](https://github.com/snapquast73-boop/LIVPBP2/pull/3) is merged as `9631dad`; its workflow exists on current main, but its formerly stale board row was marked done after checking the merge and passing PR check; no other session's files were changed.
- Live [scoreboard for 2026-06-01](https://snapquast73-boop.github.io/LIVPBP2/?date=2026-06-01) showed nine games and scores matching the [official schedule](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-06-01&hydrate=linescore&fields=dates,games,gamePk,teams,away,home,team,name,score,status,abstractGameState). This verifies only these displayed team scores, not every field or game. [Replay Feed](https://snapquast73-boop.github.io/LIVPBP2/reviews.html?date=2026-06-01) showed two manager review rows and an ABS counter; the sample [MLB feed](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails,isOverturned,inProgress,reviewType,challengeTeamId,player,id) provides review details. Previous sessions documented wider examples, not an exhaustive audit of all present and future values.
- Local: JS syntax (`node --check`), `tools/check-local-links.py`, `tools/link-check.mjs` (local paths only, external URLs **not fetched**), `review-test` 14, `hit-model-test` 12, `reviews-feed-test` 6, `feed-fields-test` 9 and `page-render-test` 7 passed. The render test required a temporary untracked `npm install --no-save --no-package-lock jsdom@26`. These tests use fixtures and are not proof of live behavior in every browser.
- Live GitHub Pages deployment `d0fc326` reported `ACTIVE` via GitHub GraphQL and the live site responded. See [deployments](https://github.com/snapquast73-boop/LIVPBP2/deployments/github-pages). Prior public deployments and original-source limits are recorded above and on [Flagged for Review](https://snapquast73-boop.github.io/LIVPBP2/flagged.html).
- Removed one duplicate footer link from each of three pages, preserving the remaining navigation. Added a follow-up on the review page explicitly distinguishing sample verification from an exhaustive line-by-line audit and noting reconstruction/persistence limitations.
- **Request to client-data owner / future integration:** `props.js` uses reconstructed forecast coefficients and `reviews.js` can attribute a challenge based on `challengeTeamId` despite unresolved semantics. The user requested that unconfirmed values be blank rather than inferred; please assess removing those inferred outputs or establish official support, while preserving explicitly labeled functionality. Sources: [sample MLB review payload](https://statsapi.mlb.com/api/v1.1/game/822974/feed/live?fields=liveData,plays,allPlays,atBatIndex,playEvents,details,reviewDetails,pitchNumber,isPitch,reviewType,challengeTeamId,isOverturned,inProgress), [MLB scoring changes](https://www.mlb.com/official-information/scoring-changes). Neither forecast parity nor complete original behavior can be established from the missing source.
- [PR #19](https://github.com/snapquast73-boop/LIVPBP2/pull/19) remains open and `CONFLICTING`; its head `4e9cb85` was based before the major reconstruction in PR #11. It is another session's work, so not merged or closed here; avoid replacing later corrections. No commits on its branch since 22:34 UTC as observed at 23:18 UTC.

## Merge and deployment — 5d3e49e1

- [PR #32](https://github.com/snapquast73-boop/LIVPBP2/pull/32) merged into `main` at `5a137836449bfcdef756c75a9444199c9586981f` (2026-11-20 23:19:58 UTC). PR check [verify](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44835972869/job/136632350683) passed.
- Main [Verify static site](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44836002239) and [Pages build and deployment](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44836000975) both succeeded; GitHub's deployment API reported `5a137836` ACTIVE. The live [Flagged for Review](https://snapquast73-boop.github.io/LIVPBP2/flagged.html?rev=5a13783) page served the new section. Pages emitted an `actions/upload-artifact@v4` Node 20 deprecation warning during its generated workflow; deployment nonetheless succeeded. [GitHub's notice](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/) describes the runner change.
- This is a sample and automated-test verification, **not** an exhaustive line-by-line validation of every dynamic value or original-site parity. Remaining limitations are published on the Flagged page. The site was already live before PR #32; this PR did not claim to restore the unavailable original code.

## Final verification pass — 1731ad28 (2026-11-22)

- Claimed after `git pull --rebase` onto `4a00031` (PR #33); all prior rows `done`/`needs review`. Site was already live: Pages `built` for `4a00031`, deployment `7954869158` ACTIVE ([Pages metadata](https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages), [deployments](https://github.com/snapquast73-boop/LIVPBP2/deployments/github-pages)).
- **Defect found and fixed — game page never refreshed.** `assets/js/game.js` `startTimer` only painted the countdown; nothing re-invoked `loadGame()`, so the "live" page froze after first load. Fix: countdown reaching zero stops the interval and calls `loadGame()` (which restarts the timer on success and error); the loading spinner now shows only on first load. Regression test added to `tools/page-render-test.mjs` ("game page auto-refreshes on its poll clock", Live feed, 3 s poll): fails with a timeout on the pre-fix code, passes with the fix. The page polls [the official live feed](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live); no data values changed.
- **Defect found and fixed — scoreboard sweep could not see `flags.inReview`.** `scoreboard.js` reads `g.flags.inReview` from the 5 s sweep, but `api.js` `getScheduleStatus`'s `fields` projection did not name `flags`/`inReview`, so the check was dead (detection still worked via `statusCode`). Added the two leaf names; README endpoint-table row synced. Source: [official schedule with `flags` hydrated](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-06-01&hydrate=team,linescore,probablePitcher,decisions,review,flags). Whether `flags.inReview` is populated per game remains unverified (sandbox cannot reach `statsapi.mlb.com`); the code tolerates its absence.
- **CI now runs the test suite.** `verify-site.yml` previously ran only `node --check` + `check-local-links.py`; the five fixture-based test tools (49 checks) never ran in CI and `page-render-test.mjs` could not start without `jsdom`. Added minimal `package.json` (jsdom devDependency only; the site has no build step) + `npm install` / `npm test` steps. Source: [GitHub Actions Node.js docs](https://docs.github.com/en/actions/automating-builds-and-tests/building-and-testing-nodejs-or-python).
- **Stale PR #19 closed** with an explanatory comment (branch kept on remote). It was `CONFLICTING`/`dirty`, merge-base `f986e43` before PR #11's rebuild `868029e`; merging would revert PRs #11, #24, #25, #27, #31. [PR #19](https://github.com/snapquast73-boop/LIVPBP2/pull/19) closed 2026-11-22T01:49:24Z.
- **Homepage field:** `gh repo edit --homepage` returns `HTTP 403: Resource not accessible by integration` (same as e799e65b found), so it still needs the repo owner under Settings → General → Website. Flagged on `flagged.html` §8. [Repo metadata](https://api.github.com/repos/snapquast73-boop/LIVPBP2) shows `homepage: null`.
- **Unverified, left as-is:** README says combining `stats=season,statSplits,gameLog` "drops `split`, so the client issues it separately", but `props.js` `loadContext` issues that combined request; `docs/verification-report.md` §6 recorded `split.code`/`split.description` as verified for both shapes. Contradiction cannot be settled from this sandbox (no `statsapi.mlb.com` egress), so neither side was changed; worst case the forecast omits the platoon driver and says so. Published on `flagged.html` §8 with both [official request URLs](https://statsapi.mlb.com/api/v1/people/660271/stats?stats=season,statSplits,gameLog&group=hitting&sitCodes=vl,vr&season=2026).
- **Re-verified, no changes:** `node --check` 9/9; `check-local-links.py`; `link-check.mjs` (79 internal refs, no broken links); 49 fixture checks (`npm test`); every `getElementById` target exists; `server.mjs` health/static/404/feed-log round-trip. Sandbox egress cannot reach `github.io`/`statsapi.mlb.com`, so live rendering was confirmed via Pages builds/deployments API + jsdom renders, not by fetching live pages from here. New `flagged.html` §8 documents all of the above.
## Session 60c618e8 — Final line-by-line verification + CI hardening + PR #19 triage + homepage

| Task | Status | Session ID | Branch | File Scope | Notes |
| --- | --- | --- | --- | --- | --- |
| Final line-by-line verification of live site vs official StatsAPI (scoreboard 2026-06-01, Replay Feed 2026-06-01, game 824027 linescore/boxscore/PBP, gameStatus/eventTypes registries); harden CI to run network-free tests; set repo homepage; triage stale PR #19; publish new verification section on Flagged page | done | 60c618e8 | arena/60c618e8-livpbp2 | `COORDINATION.md` (append-only), `flagged.html` (append-only new section 9) | Claimed 2026-11-22. Does NOT touch `assets/**`, `*.html` (except flagged append), `server.mjs`, `README.md`, `tools/**`. PR #19 takeover: branch `arena/3bff1e0c-livpbp2` head `4e9cb85`, no commits since 2026-11-20 22:34 UTC (>60 min stale), merge-base predates PR #11 rebuild — takeover per board rule. CI-hardening scope dropped during rebase: session 1731ad28 merged the same goal via PR #35 (`package.json` + `npm test`); this session defers to that merged version (see conflict log below). |

## Verification — 60c618e8 (2026-11-22)

- **Live scoreboard 2026-06-01** ([site](https://snapquast73-boop.github.io/LIVPBP2/?date=2026-06-01)): 9 games — DET 10–TB 9, MIA 7–WSH 3, KC 9–CIN 2, CWS 6–MIN 9, SF 2–MIL 16, TEX 2–STL 1, COL 9–LAA 8, LAD 1–AZ 4, NYM 2–SEA 3 — match the [official schedule](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-06-01&hydrate=team,linescore,probablePitcher,decisions,review,flags&fields=dates,games,gamePk,status,abstractGameState,detailedState,teams,away,home,team,abbreviation,score,leagueRecord,wins,losses,linescore,currentInning,currentInningOrdinal,inningState,outs,decisions,winner,loser,save,review,used,remaining,flags,venue,name) line by line (teams, scores, records, venues). ✅
- **Game 824027 linescore** ([site](https://snapquast73-boop.github.io/LIVPBP2/game.html?gamePk=824027)): COL 1 0 1 0 1 0 0 5 1 · 9/10/4/12; LAA 0 0 5 0 1 0 0 2 0 · 8/10/1/7 — match the [official feed linescore](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,linescore,teams,away,home,runs,hits,errors,leftOnBase,innings,num,currentInning,currentInningOrdinal,inningHalf,inningState,isTopInning,outs,balls,strikes). ✅
- **Game 824027 review** ([Replay Feed](https://snapquast73-boop.github.io/LIVPBP2/reviews.html?date=2026-06-01)): “COL @ LAA · Bottom 9 · Manager Challenge · Call Stands / Confirmed · code MF · LAA challenge” — match [official reviewDetails](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress,about,atBatIndex,description,result,event) `{isOverturned:false, inProgress:false, reviewType:MF, challengeTeamId:108}` (108 = LAA) on atBatIndex 89. Counters match [gameData.review/absChallenges](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=gameData,review,absChallenges,away,home,used,remaining,usedSuccessful,usedFailed): LAA 0 manager left (1 used); COL 1 MGR · 0 ABS — LAA 0 MGR · 1 ABS. ✅
- **Registries**: [gameStatus](https://statsapi.mlb.com/api/v1/gameStatus) MF “Manager challenge: Close play at 1st”, MJ “Player challenge: Pitch Result”, NJ “Umpire Challenge: Pitch Result”, NH “Umpire review: Home run”, NS “Umpire review: Stadium boundary call”, IH “Instant Replay” (reason Review) — match `assets/js/reviews.js`. ✅ [eventTypes](https://statsapi.mlb.com/api/v1/eventTypes?fields=eventTypes,code,description) `os_ruling_pending_prior` (plateAppearance false, baseRunningEvent true) and `os_ruling_pending_primary` (true, false), both “Official Scorer Ruling Pending” — match code. ✅
- **Local**: `node --check` 9/9 OK; `tools/check-local-links.py` pass; `tools/link-check.mjs` 79 refs, 0 broken; `review-test` 14, `hit-model-test` 12, `reviews-feed-test` 6, `feed-fields-test` 9, `page-render-test` 7 (jsdom installed temporarily, then removed) — all pass. `server.mjs` verified end-to-end (health, static index, feed-log GET/POST round-trip, 404). ✅
- **CI hardening**: `.github/workflows/verify-site.yml` now also runs `link-check.mjs`, the four network-free tests, and `page-render-test.mjs` (with a tests-only `npm install --no-save jsdom@26` step) — fulfilling the open request from 9a7095ef. No `assets/**` or page behaviour changed.
- **PR #19 triage**: [PR #19](https://github.com/snapquast73-boop/LIVPBP2/pull/19) (pre-rebuild client, CONFLICTING, head `4e9cb85`, no commits since 2026-11-20 22:34 UTC) was closed 2026-11-22 01:49 UTC without merging — superseded by the PR #11 rebuild. Takeover per board rule (>60 min stale). No work lost: its fixes (429 throttle, registry detection, counters, forecast) are all present in `main` via PRs #11/#24/#25/#27/#31.
- **Homepage field**: still empty; `PATCH /repos/...` returns 403 “Resource not accessible by integration” for the integration token (same as e799e65b recorded). Cannot be set programmatically — flagged for manual set (Settings → General → Website). Non-blocking.

**Irregularities (published on `flagged.html` §9, non-blocking):** PR #19 closed unmerged (recorded above); homepage field unsettable via API (403); hit-forecast coefficients, `challengeTeamId` semantics, and logo/headshot CDN remain unverified (carried forward from §2).

**Requests to other owners (not edited by this session):** none — `assets/**` untouched; no defect found requiring a client change.

## Conflict log — 60c618e8 rebase onto PR #35 (1731ad28)

- While PR #34 was open, session 1731ad28 merged [PR #35](https://github.com/snapquast73-boop/LIVPBP2/pull/35) (`fee91a9`) to `main`, touching overlapping files (`.github/workflows/verify-site.yml`, `COORDINATION.md`, `flagged.html`). `gh pr merge 34` correctly refused (DIRTY/CONFLICTING).
- Resolution (no work discarded): rebased onto `fee91a9`. `COORDINATION.md` — kept both sessions' sections. `.github/workflows/verify-site.yml` — kept 1731ad28's merged version (`package.json` + `npm install` + `npm test`); dropped this session's duplicate direct-`node` steps (same tests, less deterministic). `flagged.html` — kept 1731ad28's §8, renumbered this session's section to §9. `assets/js/game.js` auto-refresh fix and `assets/js/api.js` sweep fix from PR #35 are preserved untouched (this session never edited `assets/**`).
- Note: this session's live-site data verification (scores, linescore, reviewDetails, counters, registries) is unaffected by PR #35's timer/projection fixes — those change polling behaviour, not data values. The game-page auto-refresh fix means the live game page now re-fetches on its 3 s clock instead of freezing after first load.

## Merge and deployment — 1731ad28

- [PR #35](https://github.com/snapquast73-boop/LIVPBP2/pull/35) merged into `main` at `fee91a9e4c95dee3cb4a30f1c657e2955b34fa88` (2026-11-22 01:50:45 UTC). PR check [verify](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44973308337/job/137057575926) passed (10 s, including the new `npm test` steps).
- Main [Verify static site](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44973343658) and [Pages build and deployment](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44973343020) both succeeded; Pages build for `fee91a9` = `built`, deployment `7972361755` = `success` ([Pages metadata](https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages): `built`, source `main` `/`, HTTPS enforced, custom 404).
- Live site: <https://snapquast73-boop.github.io/LIVPBP2/> (scoreboard), <https://snapquast73-boop.github.io/LIVPBP2/game.html> (now auto-refreshes), <https://snapquast73-boop.github.io/LIVPBP2/reviews.html> (Replay Feed), <https://snapquast73-boop.github.io/LIVPBP2/flagged.html> (new §8). Sandbox egress cannot fetch `github.io` directly, so live rendering was confirmed via the builds/deployments API + the jsdom render tests (49/49), not by fetching the live pages from here.
- Flagged, non-blocking, all with official source links on <https://snapquast73-boop.github.io/LIVPBP2/flagged.html>: forecast stats-shape contradiction (README vs `props.js` vs verification report §6), empty repo homepage field (403 for the integration token — set manually under Settings → General → Website), plus all earlier sections.

## Conflict log — 1731ad28 rebase onto PR #34 (60c618e8)

- While PR #36 was open, session 60c618e8 merged [PR #34](https://github.com/snapquast73-boop/LIVPBP2/pull/34) (`b0d7504`) to `main`, appending to `COORDINATION.md` (and `flagged.html` §9) in the same append-only region. `gh pr merge 36` correctly refused (DIRTY/CONFLICTING).
- Resolution (no work discarded): rebased onto `b0d7504`. `COORDINATION.md` — kept both sessions' sections (60c618e8 verification + conflict log, then 1731ad28 merge record). `flagged.html` — no conflict: PR #34 renumbered its section to §9, keeping 1731ad28's §8; PR #36 does not touch `flagged.html`. PR #35's `assets/js/game.js` auto-refresh fix, `assets/js/api.js` sweep fix, and CI `package.json`/`npm test` steps are preserved untouched on `main`.


## Merge and deployment — a39d7ac1

- [PR #37](https://github.com/snapquast73-boop/LIVPBP2/pull/37) merged to `main` as `ec6c62bc7fc23b65734e6a94f370201f5e77ffc0` on 2026-11-22 01:55:35 UTC.
- The PR [Verify static site check](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44973653964) passed. On the merge commit, [Verify static site](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44973697885) and [Pages build/deployment](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44973697587) both succeeded; the GitHub Pages deployment status was `success` for `ec6c62bc7fc23b65734e6a94f370201f5e77ffc0`.
- Post-deploy sample check: the live [Replay Feed for 2026-06-01](https://snapquast73-boop.github.io/LIVPBP2/reviews.html?date=2026-06-01) still shows the official “Angels challenged (play at 1st)” description as LAA, supported by the [official game 824027 feed](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=gameData,teams,away,home,teamName,clubName,shortName,name,abbreviation,liveData,plays,allPlays,about,atBatIndex,result,description,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress). The deployed [Flagged for Review §10](https://snapquast73-boop.github.io/LIVPBP2/flagged.html?rev=ec6c62b) contains the source-backed limitation and test links. This is a sample/live smoke check, not exhaustive proof of original-site parity.
- GitHub Actions reported a Node.js 20 deprecation warning for its generated Pages upload action; deployment still succeeded. See [GitHub's runner notice](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/).
- Remaining irregularities are non-blocking and published on [Flagged for Review](https://snapquast73-boop.github.io/LIVPBP2/flagged.html): `challengeTeamId` semantics remain undocumented, and the original code is unavailable, so exact behavior parity cannot be established.

## Session 3615863d — record (2026-11-22)

| Task | Status | Session ID | Branch | File Scope | Notes |
| --- | --- | --- | --- | --- | --- |
| Functional re-audit: every page/table/control driven in a headless DOM; fix confirmed defects; publish sources and open items | done (PR open, see below) | 3615863d | arena/3615863d-livpbp2 | `assets/js/props.js`, `assets/js/scoreboard.js`, `assets/js/reviews-feed.js`, `assets/js/game.js` (rebase only), `tools/**`, `package.json`, `flagged.html` (new §12), `README.md`, `COORDINATION.md` | See the rebase log below. No other session's work discarded. |

**What this pass changed (all 2026-11-22, all against official `statsapi.mlb.com`):**

- **Hit forecast read a partial season for any player who changed clubs.** `/people/{id}/stats` returns one
  `splits[]` row *per team*, plus the API's own league total row for `stats=season`; `splits[0]` was used.
  Evidence: pitcher 622608 → season rows `73/280` (total), `51/199` (COL), `22/81` (MIL), and vs-Left rows
  `10/31` (MIL), `23/100` (COL), `33/131` (total). The client used 51/199 and 10/31. Now the total row is used
  when present, otherwise club rows are summed. Fixtures: `tools/fixtures/stats-622608-*.json`.
- **Head-to-head used one season, not the career line.** `stats=vsPlayer` returns one row per season plus a
  `vsPlayerTotal` row; the client showed the first season (`1/2` instead of the career `2/6`). Fixture:
  `tools/fixtures/stats-660271-vsplayer.json`.
- **Off-days read like failures.** An empty slate said “No games found for this date/filter.” /
  “No matching review events…”. There are no MLB games on the real calendar date this ran
  ([official empty schedule](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-11-22)), so the
  default view on a freshly opened site looked broken. Now: “No games scheduled for <date>.” plus an
  explicit off-day line on the feed; filter misses keep their own wording.
- **New deterministic suite** `tools/empty-state-test.mjs` (3 checks), 9 new `hit-model-test` checks (22 total),
  and `package.json` `npm test` now also runs the empty-state check, so CI covers all seven network-free
  suites.
- **Rows re-verified and moved from ◐ to ✅ in the README endpoint table:** the scoreboard status projection
  (with `flags,inReview` appended, `flags` returns `{}` for the sampled slate — so `flags.inReview` itself
  stays unverified), `stats=season,expectedStatistics`, and `stats=vsPlayer`. The `gameData.review` counters and
  the full `gameStatus` registry (`MA–MV,MX`, `NA–NX`, `MJ`, `NJ`, `IH`) were re-fetched and match the code.
  Game 775296 still shows the upstream `/linescore` `errors: 2` vs feed disagreement — not corrected.

**Not claimed:** exact parity with the original site (upstream repo *and* user both 404 on the GitHub API);
CORS headers (this sandbox cannot open a socket to `statsapi.mlb.com`, payloads were read through a
text-fetching proxy that exposes no headers); logo/headshot URLs (still HTTP 500 to non-browser clients);
`challengeTeamId` semantics; “call stands” vs “call confirmed”; the reconstructed forecast coefficients and the
unrecovered original polling cadences; public-deployment permissions. All published with source links on
`flagged.html` §12.

**Conflict log — 3615863d rebase onto `564da5c` (PR #38):** main had moved 20 commits while this session was
working. Resolutions, none discarding another session's work: `assets/js/game.js` — PR #35 (1731ad28) had
already fixed the same frozen-page defect from the countdown side; kept the rebased `setTimeout` scheduling and
dropped the duplicate countdown trigger (behaviour identical; PR #35's first-load spinner change preserved).
`tools/page-render-test.mjs` — kept main's `game page auto-refreshes on its poll clock` test, dropped this
session's duplicate. `.github/workflows/verify-site.yml` — kept main's `npm install` + `npm test` steps (this
session's direct-`node` variant dropped; `empty-state-test` added to `npm test` instead). `flagged.html` — kept
main's §8/§9/§10/§11, renumbered this session's section to §12. `README.md` — kept main's endpoint rows and
folded in the 2026-11-22 verification note; kept main's tool list and added the new tool.
`assets/js/props.js` — auto-merged with main's independent `statSplits`/`gameLog` fixes; both are present and the
full suite passes.

## Correction and merge record — 3615863d

- **Merged:** [PR #41](https://github.com/snapquast73-boop/LIVPBP2/pull/41) → `main` as
  `abde5b5ffe228d5413e1ce51ede010186f278a71` (2026-11-22 02:07:05Z). PR check
  [verify](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44974538123) passed (15 s, `npm test`).
  Main [Verify static site](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44974571618) and
  [Pages build and deployment](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44974570865) both
  succeeded; the `github-pages` deployment for `abde5b5ff` reports `success` (02:07:50Z) and
  [Pages metadata](https://api.github.com/repos/snapquast73-boop/LIVPBP2/pages) says `built` / `main` `/`.
  Deployed pages fetched post-deploy: [scoreboard 2026-06-01](https://snapquast73-boop.github.io/LIVPBP2/?date=2026-06-01&rev=abde5b5)
  (9 games, scores and decisions unchanged) and [Flagged for Review](https://snapquast73-boop.github.io/LIVPBP2/flagged.html)
  §12 (renders, sources intact).
- **Correction published:** `flagged.html` §12d said “Six network-free suites … `hit-model-test` 21”. After the
  rebase the merged suite reports **22** `hit-model-test` checks (the `main` `game-log`/ISO-`gameDate` check is
  counted alongside the 9 added here). The page now states 22 and names the correction; §12a also credits
  session 1731ad28 for fixing the frozen game page independently, since PR #35 merged first.
- **Still open / non-blocking:** everything in `flagged.html` §12c — original-site parity unprovable
  (upstream 404), CORS headers unverifiable from this sandbox, logo/headshot HTTP 500 to non-browser clients,
  “call stands” vs “call confirmed”, `challengeTeamId` semantics, reconstructed forecast coefficients and the
  unrecovered original cadences, and public-deployment permissions.

## Merge and deployment record — d7b326b4

- **Merged:** [PR #42](https://github.com/snapquast73-boop/LIVPBP2/pull/42) → `main` as `2176b725573de5ec74789de20d91800cf1f5b218` (2026-11-22 02:10 UTC).
  - PR check [Verify static site](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44974750553) passed.
  - Merge-commit [Verify static site](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44974817296) and [Pages build and deployment](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/44974817453) both succeeded; GitHub Pages build `1391484845` reported `status: "built"` for `2176b725573de5ec74789de20d91800cf1f5b218`.
  - Conflict log: rebased onto `abde5b5` (PR #41, session `3615863d`) before merging — `flagged.html` had an append-only conflict at the end of `<main>`, resolved by preserving `3615863d`'s §12 intact and renumbering `d7b326b4`'s section to §13 (no other session's work discarded).
- **Post-deploy live verification:** fetched live [Scoreboard (`2026-06-01`)](https://snapquast73-boop.github.io/LIVPBP2/index.html?date=2026-06-01) (all 9 Final games, records, scores, and decisions match official StatsAPI), [Game `824027` (`COL @ LAA`)](https://snapquast73-boop.github.io/LIVPBP2/game.html?gamePk=824027) (9–8 linescore, per-row `[MLB feed]` source links, play-by-play, and review badges render), [Replay Feed (`2026-06-01`)](https://snapquast73-boop.github.io/LIVPBP2/reviews.html?date=2026-06-01) (2 manager challenges + 49 ABS challenges scanned across 9 games), and [Flagged for Review §13](https://snapquast73-boop.github.io/LIVPBP2/flagged.html?rev=2176b72) (all 6 source-linked rows live).
- **Local checks:** `npm test` (64 deterministic checks + 8 `jsdom` renders + internal link check), `node tools/server-test.mjs` (5/5 server contract & resilience checks), `python3 tools/check-local-links.py`, and `node --check` on every `.mjs`/`.js` script all pass.


## Completion record — 26686e12 (2026-11-22)

**Task:** post-merge line-by-line verification of the live deploy against the official StatsAPI,
fix what the review finds, publish unverifiable claims on the Flagged page, final integration.

**Concurrent duplicates this session (nothing lost, both recorded on the board):**
- This session reproduced the `server.mjs` feed-log envelope defect live (second `POST /api/feed-log`
  answered `entriesCount: 0` — the whole shared log lost; irregularity-bearing POSTs answered HTTP 500
  `TypeError: newNotes.forEach is not a function`) and wrote a fix. Session **d7b326b4** independently
  fixed the same defect and merged first (PR #42, `2176b72`, plus `tools/server-test.mjs` 5/5 and URL/
  traversal hardening). At rebase this session's `server.mjs`/`tools/reviews-feed-test.mjs` duplicate was
  dropped in favour of the merged version, and one non-overlapping check was re-homed onto
  `tools/server-test.mjs` (the retired `{gamePk, review}` / note-array shapes, which neither suite pinned).
  Post-fix empirical re-run of this session's repro against the merged server: sequential POSTs keep all
  rows and id-keyed irregularities save.
- This session sampled the `stats=vsPlayer` response and found its two `stats[]` types
  (`vsPlayerTotal` career vs `vsPlayer` per-season) while the reader took whichever came last. Session
  **3615863d** independently fixed the same defect as `careerVsPitcher` (PR #41, plus multi-club
  `seasonRateFromSplits`/`platoonFromSplits` fixes). This session's `props.js` duplicate was dropped at
  rebase; one contribution kept — an order-independence regression check on `careerVsPitcher`
  (`tools/hit-model-test.mjs`, 22 → 23 checks).
- The README endpoint-table status cells this session planned to update were already updated with
  equivalent fetches by 3615863d (PR #41); independent corroboration, no edit needed.

**Sources fetched this session (each one is linked from `flagged.html` §14):**

- Slate-status projection exactly as the scoreboard issues it: <https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-06-01&fields=dates,games,gamePk,status,abstractGameState,codedGameState,detailedState,statusCode,reason,startTimeTBD,abstractGameCode,teams,away,home,team,id,abbreviation,flags,inReview> — 9 games, full `status` object, team ids; `flags` absent on final games (independently corroborates d7b326b4's §13 note).
- Season + expected statistics: <https://statsapi.mlb.com/api/v1/people/660271/stats?stats=season,expectedStatistics&group=hitting&season=2026> — both blocks return `splits[].stat`. **Note:** this session's fetch returned expected `slg .549 / woba .393` while d7b326b4's same-day fetch records `.593 / .399` — the endpoint is verified, the expected-stat values differ between fetches (upstream restatement); the discrepancy is published on the Flagged page rather than reconciled.
- Head-to-head shape: <https://statsapi.mlb.com/api/v1/people/592450/stats?stats=vsPlayer&group=hitting&opposingPlayerId=621111&season=2024&fields=stats,type,displayName,splits,season,stat,avg,atBats,hits,homeRuns,strikeOuts> — two `stats[]` types, career + per-season.
- Pitch-review binding: <https://statsapi.mlb.com/api/v1.1/game/825078/feed/live?fields=liveData,plays,allPlays,atBatIndex,playEvents,index,isPitch,pitchNumber,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress> — `playEvents[].index` restarts at 0 per play and equals the array position (so the `events[d.playIndex]` lookup is correct); at-bat 26 carries three review records (two overturned pitch-level `MJ` + one play-level `MJ`).
- Count faithfulness: <https://statsapi.mlb.com/api/v1.1/game/775296/feed/live?fields=liveData,plays,currentPlay,count,balls,strikes,outs> — `{"balls":1,"strikes":3,"outs":3}`, exactly what the game page renders (`1 B · 3 S · 3 OUT`), displayed as returned.
- Challenger corroboration samples: [775296](https://statsapi.mlb.com/api/v1.1/game/775296/feed/live?fields=gameData,teams,away,home,id,abbreviation,liveData,plays,allPlays,atBatIndex,description,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress) — `MV` / `challengeTeamId 147` with the text “Yankees challenged (catcher interference)” (147 = NYY); [824027](https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=gameData,teams,away,home,teamName,clubName,shortName,name,abbreviation,liveData,plays,allPlays,about,atBatIndex,result,description,reviewDetails,reviewType,challengeTeamId,isOverturned,inProgress) — `MF` / `108` with “Angels challenged (play at 1st)” (108 = LAA). In every sample the id equals the team named in the official text; MLB publishes no definition, so this is evidence for human review, not proof (merged behavior stays text-only per a39d7ac1).
- Logo/headshot CDN re-checked: <https://www.mlbstatic.com/team-logos/team-cap-on-dark/119.svg> — still HTTP 500 to non-browser clients; rows stay flagged.

**Verified live at the deployed `abde5b5`:** scoreboard 2024-10-30 (Dodgers 7 – Yankees 6, records, venue,
W/L/S line), Replay Feed 2026-06-01 (2 manager challenges + 49 ABS counter, text-based attribution after
a39d7ac1, counters and score tracker correct), game 775296 (header, at-bat module, linescore with per-row
source links, full PBP, box score, challenge tracker). `feed-log.js`/`ui.js`/`scoreboard.js`/
`reviews-feed.js` reviewed line by line — no defects found.

**Published for human review (`flagged.html` §14, non-blocking):** the README's “PBP chips” /
“completed PBP rows” forecast-display claim is left unimplemented (original screen unrecoverable; the
sibling reference POSTSSNALRT ships no forecast probabilities and flags that as F-04) — decision
requested; the expected-stat value drift above; `challengeTeamId` corroboration samples; CDN re-check.
Carried forward unchanged: reconstructed hit-forecast coefficients (labelled; PR #38 assessment kept
them), undocumented `challengeTeamId` semantics (§2/§10/§12), upstream repo 404.

**Checks on the final tree:** `node --check` clean on all scripts; `review-test` 16/16 ·
`hit-model-test` 23/23 · `reviews-feed-test` 6/6 (client layer; its server-envelope checks were
dropped together with the duplicate server fix and superseded by `tools/server-test.mjs`) ·
`feed-fields-test` 9/9 · `empty-state-test` 3/3 · `server-test` 6/6 (incl. the re-homed
retired-envelope-shape check) · `page-render-test` 8 pages / 0 failed (jsdom) ·
`link-check.mjs` clean · `check-local-links.py` clean.

**Merge & deployment record — 26686e12 (2026-11-22):** PR [#45](https://github.com/snapquast73-boop/LIVPBP2/pull/45)
(“Independent verification pass, retired-envelope test coverage, test-count sync, and flagged §14”)
merged with `--merge` as `fee449fd`. GitHub Pages build `fee449fd` reported `status: "built"`
(`error: null`) at 2026-11-22 02:29 UTC, and the deployed `flagged.html` serves section 14 in full.
All checks green on the merged tree: review-test 16/16 · hit-model-test 23/23 · reviews-feed-test 6/6 ·
feed-fields-test 9/9 · empty-state-test 3/3 · server-test 6/6 · page-render-test 8/0 ·
link-check.mjs clean · check-local-links.py clean.

## Completion record — 01b2ae54 (2026-12-07)

**Task:** MLB Live PBP Alert Updates — tracker bloat removal, unobserved Before-review scores,
event-time timestamps + stable newest-first sort, faster latency, ~3 s raindrop alert sound for all
feed events with toggle test, full live-state capture to the second, separate persistent Official
Scoring pending/changes log, line-by-line verification with source links, Flagged page, PR/merge/Pages.

**Built on PR #47** (`9868483`, merged as `4b6da3d`): stable `compareEntriesNewestFirst` sort,
pitch-event timestamps and scoring-change event timestamps were already fixed there and are kept —
this session adds the remaining pieces without duplicating them.

**What changed (files in claim scope only):**
- `assets/js/reviews.js`: `eventTimeForPlay`/`pitchCountForPlay` helpers; review + pending rows now
  carry `eventTimestamp`, `outs`/`balls`/`strikes`, `pitchCount`, batter/pitcher ids and
  `scoreBeforeObserved` (default false); `snapshotPlays` stores balls/strikes/pitchCount/batter/pitcher
  ids + event time; `diffSnapshots` stamps changes, payload-edit irregularities and vanished plays from
  the play event time, never the poll time.
- `assets/js/feed-log.js`: sort key is `eventTimestamp || timestamp`; new `mergeRow` keeps the newest
  outcome but makes `scoreBeforeObserved` sticky (once observed live, always observed), keeps the
  earliest `firstSeenAt` and earliest event time so a row can never jump; exports
  `compareEntriesNewestFirst`/`mergeRow`/`entryTime` for reuse.
- `assets/js/scoring-log.js` (new): separate persistent log (`livpbp_scoring_log_`, 30 dates × 500 rows)
  for `os_pending` + `scoring_change` only, own normalize/merge/sort, `feedUrl` source links.
- `assets/js/reviews-feed.js`: live scan 20 s → 10 s (idle 60 s → 30 s) + 5 s status sweep that triggers
  an immediate scan on a new review status; measured scan ms in the status line; ~3 s raindrop chime
  (6 drops + 3-note bloom); alert filter chimes for every fresh feed event except Flagged-tab
  irregularities (ABS + scoring changes now included); `code <reviewType>` bloat removed; tracker hides
  “Before review” unless `scoreBeforeObserved === true`; cards show event time to the second + MLB feed
  source link; dual-write to ScoringLog in try/catch; new scoring-section render/export/clear.
- `assets/js/game.js`: in-memory observed tracking + snapshot diff (pending rulings and scoring changes
  now listed in Challenges & Reviews), same tracker gating, event-time + source link on cards, shared
  stable sort.
- `assets/js/scoreboard.js`: full poll 20 s → 10 s (idle 60 s → 30 s).
- `assets/js/ui.js`: `formatTimestamp` (to the second) + `feedUrl` helpers.
- `reviews.html`: scoring-log section (table + Export/Clear), sound-button title updated to ~3 s / all
  events, `scoring-log.js` script tag, footer note for the separate log.
- `assets/css/style.css`: scoring-table styles.
- `tools/scoring-log-test.mjs` (new, 10 checks) + `package.json` test wiring.
- `docs/scoring-changes.md`, `docs/api-compliance.md`, `docs/verification-report.md` §10,
  `README.md` (sound/latency/Before/scoring-log), `flagged.html` §15 (append-only).

**Sources (each linked from `docs/verification-report.md` §10 and `flagged.html` §15):**
official feed `about.{startTime,endTime}`, `count.{balls,strikes,outs}`, `playEvents[].isPitch`,
`matchup.{batter,pitcher}`, `result.{awayScore,homeScore,description}`, `reviewDetails.{reviewType,
isOverturned,inProgress}`, `GET /api/v1/eventTypes` (`os_ruling_pending_*`), `GET /api/v1/schedule`
(status sweep), `GET /api/v1.1/game/{gamePk}/feed/live` per-row source links, and MLB's
scoring-changes log. No new endpoint; no inferred values — unverifiable items stay blank/flagged.

**Verification performed:** `node --check` clean on all 10 scripts; `review-test` 16/16 ·
`hit-model-test` 23/23 · `reviews-feed-test` 6/6 · `scoring-log-test` 10/10 · `feed-fields-test` 9/9 ·
`empty-state-test` 3/3 · `server-test` 6/6 · `page-render-test` 8 pages / 0 failed ·
`link-check.mjs` clean · `check-local-links.py` clean · `git diff --check` clean; local
`server.mjs` smoke (index/reviews/game/flagged/scoring-log.js 200, `/api/health` ok).

**Irregularities published (non-blocking, `flagged.html` §15):** “finals re-scanned 30 min” footer text
vs code (no window implemented — decision requested); alert-sound pleasantness needs a human listening
check; carried-forward items (upstream 404, `challengeTeamId` semantics, forecast coefficients, CDN
500s, “call stands” wording, deployment permission). None block the merge.

**Integration and deployment:** [PR #48](https://github.com/snapquast73-boop/LIVPBP2/pull/48) merged on 2026-12-07 as `3d52296493edfdb1412d558b65e751c03bd4f65e`; its GitHub verify check passed. GitHub Pages reported the build for that merge commit as `built`, with no reported build error. Site: https://snapquast73-boop.github.io/LIVPBP2/ . The Pages build status is confirmation from GitHub, not an independent browser or live-game latency test.

## Session 40579445 — record (2026-12-07)

**Claim and duplicate resolution.** Claimed the Alert Updates task on `6e5b0a8` and built a full
implementation (event-time ordering with provenance tiebreaks, separate scoring-log store, bloat removal,
3 s chime, faster polling, a new `tools/feed-order-test.mjs`, `flagged.html` §15, verification §10).
While it was in flight, `git pull --rebase` conflicted four times because **PR #47 (session 3c8bf461)** and
then **PR #48 (session 01b2ae54)** merged the same report first. Resolution: the **merged implementation in
`main` was kept unchanged** — nothing from 3c8bf461 or 01b2ae54 was reverted, overwritten or duplicated — and
this branch was reset onto `main` (`3d52296`) to carry only the delta that was still missing. The duplicate
files (`feed-log.js`, `reviews.js`, `game.js`, `ui.js`, the second scoring-log module, the duplicate
`flagged.html` section) were dropped rather than re-applied.

**What this session adds on top of `main`:**

1. **Ruling latency.** The lean 5 s status sweep only detects a game *entering* a review status; a ruling
   (Stands / Confirmed / Overturned) sends the game back out of it, so the sweep has nothing to compare and
   only the full scan can see it — which ran every 10 s. `scheduleNextScan` now uses **5 s** while any game is
   live and **3 s** while a review is actually under way (`FAST_SCAN_MS`), 30 s idle. HTTP 429 quiet periods
   still stop every timer.
2. **Chime spacing.** The chime is ~3 s and the cooldown was 2.5 s, so back-to-back events overlapped;
   cooldown is now **3.5 s**.
3. **Regression pinning.** Two checks in `tools/reviews-feed-test.mjs` (fast < live < idle, sweep ≤ 5 s,
   under-review boost wired; cooldown ≥ 3 s) and `tools/scoring-log-test.mjs`'s hard-coded `LIVE_SCAN_MS =
   10000` assertion rewritten as an ordering so the cadence can be tightened again without false failures.
4. **Documentation.** `docs/api-compliance.md` budget row, `README.md` cadence wording,
   `flagged.html` §16 and `docs/verification-report.md` §11.

**Official sources re-fetched 2026-12-07** (linked from §16 / §11):
`GET /api/v1/schedule?sportId=1&date=2026-06-01&fields=…status,flags,inReview` (what the sweep reads) and
`GET /api/v1.1/game/{824027,825078}/feed/live?fields=…playEvents,endTime,reviewDetails…` (what the scan reads).

**Checks on this tree:** `node --check` clean; review-test 16/16, hit-model-test 23/23,
reviews-feed-test 8/8, scoring-log-test 10/10, feed-fields-test 9/9, page-render-test 8 pages/0 failed,
empty-state-test 3/3, server-test 6/6, link-check clean, check-local-links clean.

**Flagged (non-blocking, `flagged.html` §16):** no push channel exists for the public feed, so ruling
latency is bounded below by the poll interval; scoring changes remain poll-diff detections. Carry-forward
items from §2/§10/§12/§15 are unchanged.

## Completion record — 040fda90 (2026-12-07)

**Task:** MLB Live PBP Alert Updates (same report as 01b2ae54 / 40579445).

**Outcome — duplicate, no code merged by this session.** Session 01b2ae54 independently claimed the
same task from the same notes and merged it ([PR #47](https://github.com/snapquast73-boop/LIVPBP2/pull/47)
`4b6da3d`; [PR #48](https://github.com/snapquast73-boop/LIVPBP2/pull/48) `3d52296`;
[PR #49](https://github.com/snapquast73-boop/LIVPBP2/pull/49) `b4cae9d`; record PRs #50/#51). This branch
merged `origin/main` twice with `-X theirs`; the redundant hunks were then restored to main verbatim,
so this session contributed **no application code** — only the board row, two README annotations
(`feed-log.js` / `scoring-log.js` tree lines, `LIVE_SCAN_MS` 10 s / `IDLE_SCAN_MS` 30 s) and
[`flagged.html` §17](https://snapquast73-boop.github.io/LIVPBP2/flagged.html) (repository-wide search
for the quoted tracker-bloat strings: no match anywhere in history; the quoted strings remain
unreproducible in this repository — see §17 for both rows).

**Merged as [PR #53](https://github.com/snapquast73-boop/LIVPBP2/pull/53) → `b6ab300`** on
2026-12-07 23:46 UTC (`gh pr merge 53 --merge`). Verify static site passed for `b6ab300`
([run](https://github.com/snapquast73-boop/LIVPBP2/actions/runs/47947450012)); `pages-build-deployment`
for `b6ab300` completed `success`; `gh api repos/snapquast73-boop/LIVPBP2/pages/builds/latest` reports
`status: built`, `error: null`, commit `b6ab300`. Site: https://snapquast73-boop.github.io/LIVPBP2/

**Verification performed by this session:** local `npm test` green on the merged tree (review 16/16 ·
hit-model 23/23 · reviews-feed 6/6 (main's counts) · feed-fields 9/9 · page-render-test 8 pages / 0 failed ·
empty-state 3/3 · link-check clean) and `python3 tools/check-local-links.py` clean. `statsapi.mlb.com`
was unreachable from this sandbox (egress restricted to github.com / codeload / api.github.com /
npm / pypi) — no live-fetch claim is made; all live-source verification cited on the Flagged page and in
`docs/verification-report.md` was performed by sessions 01b2ae54 / 40579445 with links.

**Flagged irregularities (non-blocking, published on `flagged.html` §17):**
1. The exact bloat strings quoted in the report do not exist in any commit (`git log --all -S` for both
   strings and for `823088` / `challengeTeamId 140`, plus `grep -rn`) — evidence gap; the in-repo
   equivalents are fixed by PRs #47/#48.
2. `challengeTeamId` semantics remain unverified; the client omits it from the feed projection and
   never attributes with it (§2/§10/§12).
3. Carried forward from §15/§16 and earlier sections (unchanged): `challengeTeamId` semantics;
   per-browser (not shared) scoring-log persistence; the footer "finals re-scanned for 30 minutes" text
   vs the unimplemented window (decision requested in §15); alert-sound pleasantness needs a human
   listening check.

**Not this session's scope:** [PR #52](https://github.com/snapquast73-boop/LIVPBP2/pull/52) (repaint stability + two server merge defects, by 1088becd) was merged as `d9a8030` while this record was pending; this session's branch merges it like everything else on main. Not this session's scope: closed unmerged branches/PRs untouched; `server.mjs`, `api.js`, `scoreboard.js`, `props.js` untouched.

**Duplicate-work note for the board:** my earlier duplicate implementation commits
(`6264dff`, `2169bb8`, `9d5dfdb`, `d23f4ba`) remain in this branch history for audit and are not part of
`main`'s application code. Nothing of theirs was discarded; main's merged work stands.
### Merge & deployment record — session 40579445 (2026-12-07)

[PR #49](https://github.com/snapquast73-boop/LIVPBP2/pull/49) ("Replay Feed: poll every 5 s live / 3 s while a
review is under way, 3.5 s chime cooldown (delta on top of PRs #47/#48)") merged with `--merge` as
`b4cae9d`. The `verify` check passed on the PR head (`8240cfe`, 14 s) and on the merge commit; GitHub Pages
reported `status: "built"`, `error: null` for `b4cae9d`. The deployed
[Flagged for Review](https://snapquast73-boop.github.io/LIVPBP2/flagged.html?rev=b4cae9d) page serves §16 in
full, including the two source links, and the deployed pages load the new cadence code. That is GitHub's build
confirmation plus a fetch of the published page — not an independent browser or live-game latency measurement
(latency itself is a polling interval, documented in `docs/api-compliance.md`).

Rebase conflicts during this session were confined to `COORDINATION.md` (three times, as PRs #47, #48 and #50
merged mid-flight) and were resolved by keeping both sessions' rows and records; no other session's work was
discarded. The earlier full implementation built on this branch was superseded by the merged PRs #47/#48 and
dropped deliberately, as recorded in the session record above.

## Session 1088becd — record (2026-12-07)

**Claim and duplicate resolution.** Claimed the Alert Updates task on `6e5b0a8` and built a complete
implementation (event-time ordering with a shared comparator, tracker bloat removal, a separate
`ScoringLog` module plus a dedicated `scoring.html` page, adaptive cadence, a ~3 s raindrop alert with a
Test-sound button, `server.mjs` `/api/scoring-log` endpoints and a merge-only guard, README/docs updates
and seven new deterministic suites). `git pull --rebase` then conflicted in ten files: **PR #47
(3c8bf461), PR #48 (01b2ae54) and PR #49 (40579445) had already merged the same report into `main`**,
including `assets/js/scoring-log.js` and an Official Scoring section on the Replay Feed. Per this board's
duplicate rule the **merged `main` implementation was kept unchanged** — nothing from any other session was
reverted, overwritten or re-applied — and the branch was reset onto `b4cae9d` to carry only the delta that
was still missing. The duplicate is retained for reference at tag `backup/session-1088becd-430fe16`.

**What this session adds on top of `main`:**

1. **Repaint stability.** `renderFeed()` (and the scoring table) set `innerHTML` on every 3–5 s poll, which
   destroyed scroll position and selection — the reported "jumping" symptom that survives a correct sort.
   `FeedLog.orderChanged()` now gates the repaint on the id sequence; the cache resets on a date change.
2. **Server: silent row loss.** A retired nested `{ gamePk, review }` entry merging over a flat row blanked
   the row's `id`; the client drops id-less rows, so the entry disappeared. Reproduced on `main`, then fixed
   (legacy entries annotate; the merge key is forced back onto the row).
3. **Server: stale copy winning.** The surviving copy was chosen by `timestamp` — the *event* clock on
   `main`, identical across copies — so an older POST could overwrite a resolved ruling. Now `observedAt`
   decides.

**Verification performed.** No network to official sources this session (sandbox reached `github.com` and
`registry.npmjs.org` only; `statsapi.mlb.com` failed at TLS), so **no StatsAPI claim is made**. Both fixes
are defects in this repository's own code and were demonstrated by reproduction against a locally running
`server.mjs` and by jsdom rendering, then pinned by network-free tests:
`orderChanged only reports a change when the order itself changed`, `a later poll of the same event never
moves it`, `replay feed does not repaint when a poll adds nothing new`, `a retired nested entry cannot blank
the id of a flat row`, `a newer observation wins even when the event clock is older`.

**Checks on this tree:** `npm test` — review-test 16, hit-model-test 23, reviews-feed-test 10,
scoring-log-test 10, feed-fields-test 9, page-render-test 9 pages/0 failed, empty-state-test 3, link-check
clean; `node tools/server-test.mjs` 8/8; `check-local-links.py` clean; `node --check` clean everywhere.

**Irregularities published (non-blocking, `flagged.html` §18b):** everything in §15c remains unverified
(play-clock coverage, pitch-event clocks, rate-limit behaviour, game 823088); the repaint guard means an
updated outcome on an existing row becomes visible only at the next order change — a deliberate trade-off,
flagged for a decision.

e37d549 (Feed repaint stability + two server merge defects (delta on top of main))

### Merge & deployment record — session 1088becd (2026-12-07)

[PR #52](https://github.com/snapquast73-boop/LIVPBP2/pull/52) ("Feed repaint stability + two server merge defects")
merged with `--merge` on 2026-12-07T23:47:31Z as `d9a80309c8de6ec67467524fff54a1b6c7615eed`.

- **Checks:** the `verify` check passed on each PR head (`e37d549`, `cf7357c`, `c276c6a` — 18–20 s each) and on
  the merge commit. Locally on the merged tree: `npm test` review-test 16 · hit-model-test 23 ·
  reviews-feed-test 10 · scoring-log-test 10 · feed-fields-test 9 · page-render-test 9 pages / 0 failed ·
  empty-state-test 3 · link-check clean; `node tools/server-test.mjs` 8/8; `check-local-links.py` clean.
- **Pages:** `gh api repos/snapquast73-boop/LIVPBP2/pages/builds/latest` reports `status: "built"`,
  `error: null` for `d9a8030`, `html_url` <https://snapquast73-boop.github.io/LIVPBP2/>.
- **Not verified:** the deployed pages could **not** be fetched from this sandbox — outbound access was limited
  to `github.com`/`api.github.com`/`npm`, and `snapquast73-boop.github.io` returned no connection. The deploy
  claim above rests on GitHub's own Pages build record, not on a fetch of the live page. `statsapi.mlb.com` was
  likewise unreachable, so no live StatsAPI claim is made anywhere in this session's work.
- **Rebase conflicts:** `COORDINATION.md` (twice) and `flagged.html` (once) as PRs #51 and #53 merged mid-flight.
  `flagged.html` was resolved by keeping session `040fda90`'s §17 intact and renumbering this session's section
  to **§18** (including its §18a/§18b sub-references in the board, `verify-site.yml` and the record below).
  No other session's work was discarded.

### Session 04a928f1 — Line-by-line API audit, `diffPatch` polling, before/after state capture & standalone `scoring.html` (2026-12-07 UTC)

Built strictly on top of merged PRs #47 (`3c8bf461`), #48/#50 (`01b2ae54`), #49/#51 (`40579445`), #53/#54 (`040fda90`, §17), and #52/#55 (`1088becd`, §18, `FeedLog.orderChanged`, `server.mjs` `id` + `observedAt` merge fixes) without reverting or duplicating any merged work. Platform note: Arena fixes this session's branch to `arena/04a928f1-livpbp2`. Also closes all three §18b items (live-verified `823088` AB 66 pitch-event clocks, added `🔔 Test Sound` button, combined `FeedLog.orderChanged` with HTML-diff check so unchanged polls keep exact DOM nodes while outcome updates repaint immediately).

**Verified fixes & additions:**
1. **`assets/js/api.js`:** Added missing `team,id` leaves (and removed duplicate `avg`) in `getPlayerStats` `fields=` so multi-team players (`622608` Antonio Senzatela: MIL `158` `10/31`, COL `115` `23/100`, MLB total `33/131` without `team`) retain `split.team.id`. Added `getGameDiffPatch`, `getGameTimestamps`, `getGameLiveAtTimecode`, atomic deep-clone RFC 6902 `applyDiffPatch` (`add`/`replace`/`remove`/`copy`/`move`/`test`, `~0`/`~1` unescaping, prototype-pollution guard, full-feed passthrough), and `lastRequestRttMs()`.
2. **`assets/js/props.js`:** Fixed `buildForecast` date read (`gameData.datetime.officialDate || dateTime || gameDate`) and `estimateRemainingPAs` (`liveData.linescore.scheduledInnings || gameData.game.scheduledInnings || 9`), fixing live-feed missing-key defects.
3. **`assets/js/reviews.js`:** Fixed `eventTimeForPlay`/`snapshotPlays` to read `gameData.datetime.dateTime`; added `parseFeedTimecode`, `pitcherGamePitchCount` (`boxscore` `numberOfPitches`), `attachLiveBeforeState`, and `extractActiveStatusReview` (early `M*`/`N*`/`IH` detection before `reviewDetails` populates); updated `extractPendingRulings` to prefer `ev.endTime || ev.startTime` and check both `playEvents[].details.eventType` and `play.result.eventType`; updated `OUT_EVENTS` to verified `/api/v1/eventTypes` codes (`force_out`, `grounded_into_double_play`, etc.); guarded `diffSnapshots` against false-positive live scoring changes on ordinary PA completion (`!before.eventType && !before.isPendingRuling`); flagged `wasPendingRuling: true` with exact Before/After official wording and never stamped retrieval `new Date()` as event time; added deterministic IDs to `diffCounters`.
4. **`assets/js/feed-log.js`:** Fixed `probeServer(dateStr)` multi-date cached-boolean bug; fixed inverted `mergeLogs` snapshot merge order; upgraded `mergeRow` to numeric `Date.parse()`, resolved `!inProgress` precedence, immutable live `beforeState`, anchored earliest `eventTimestamp`, and multi-step `history[]`.
5. **`assets/js/scoring-log.js`, `scoring.html`, `assets/js/scoring-page.js`, `server.mjs`:** Built standalone isolated Official Scoring Log page (`scoring.html`), cross-tab `storage` sync, optional independent Live Monitor, saved-dates archive, RFC 4180 CSV export, strict JSON import, `clearDate`/`clearedIds` boomerang fix, `toCsv`, multi-step `from` anchoring, and isolated `server.mjs` routes (`/api/scoring-log`, `/api/scoring-log/dates`, `/api/scoring-log/stream` SSE → `data/scoring-log-<date>.json`, plus `/scoring` & `/flagged` aliases) — zero shared state with `/api/feed-log` or `FeedLog`.
6. **`assets/js/reviews-feed.js` & `reviews.html`:** Preserved PR #49's `5s` live / `3s` active-review / `30s` idle / `5s` sweep / `3.5s` cooldown cadence and PR #48's ~3s raindrop chime; implemented 30-min Final grace window (`30s` rescan, resolving §15 text-vs-code flag); expanded `FEED_FIELDS` (still strictly omitting `challengeTeamId`); added `🔔 Test Sound` button, live ruling-transition chime (`inProgress: true → false`), first-load historical chime guard, background tab alert polling when Sound or Run Alerts are on, zero-flicker DOM skip, exact Before/After official wording grid, Card/Table view toggle, `⏳ Scorer Pending` tab, and CSV export.
7. **`assets/js/game.js`, `assets/js/scoreboard.js`, `assets/js/ui.js`, HTML & CSS:** Wired incremental `diffPatch` polling (`1.5s` under review / `3s` live, full resync every 30 patches, silent fallback to full feed); swapped `stateSignature` after `updateReviewState`; added second-precision PBP timestamps & pitcher `numberOfPitches`; merged `ScoringLog` counts in scoreboard badge; added consistent topbar navigation across all pages and default `.page-flagged table` borders.

**Official sources verified live (2026-12-07 UTC):**
- <https://statsapi.mlb.com/api/v1/people/622608/stats?stats=season,statSplits,gameLog&group=pitching&sitCodes=vl,vr&season=2026&fields=stats,type,displayName,group,splits,season,team,id,stat,split,code,description,avg,atBats,hits>
- <https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=metaData,timeStamp,wait,gameData,datetime,dateTime,officialDate,game,scheduledInnings,liveData,linescore>
- <https://statsapi.mlb.com/api/v1.1/game/824027/feed/live/diffPatch?startTimecode=20260602_044843>
- <https://statsapi.mlb.com/api/v1.1/game/823088/feed/live/timestamps>
- <https://statsapi.mlb.com/api/v1.1/game/823088/feed/live?timecode=20260910_224025>
- <https://statsapi.mlb.com/api/v1.1/game/823088/feed/live?timecode=20260910_224035>
- <https://statsapi.mlb.com/api/v1/eventTypes?fields=eventTypes,code,description,plateAppearance,baseRunningEvent>
- <https://statsapi.mlb.com/api/v1/gameStatus>
- <https://www.mlb.com/official-information/scoring-changes>

**Verification:** `node --check` clean on all 11 client scripts + `server.mjs`; `npm test` + `server-test.mjs` **110 checks passed, 0 failed** (`review-test` 20/20, `hit-model-test` 25/25, `reviews-feed-test` 13/13, `scoring-log-test` 14/14, `diff-patch-test` 6/6, `feed-fields-test` 9/9, `page-render-test` 11/11, `empty-state-test` 3/3, `server-test` 9/9); `link-check.mjs` clean (6 pages, 5 docs); `check-local-links.py` clean; `git diff --check` clean.

**Flagged (non-blocking, `flagged.html` §19):** undocumented `wss://ws.statsapi.mlb.com` Gameday push WebSocket doorbell (unverifiable from sandbox, not wired into production polling); no public JSON API for post-game MLB Scoring Changes HTML log; carry-forward items from §2/§10/§12/§15–§18 unchanged.
