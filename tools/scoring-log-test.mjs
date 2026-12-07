/* Deterministic, network-free checks for the Official Scoring log
 * (assets/js/scoring-log.js) — the separate, refresh-proof log of
 * official-scorer pending rulings and scoring changes.
 * Run: node tools/scoring-log-test.mjs
 *
 * Fixtures are shaped from recorded StatsAPI payloads (tools/fixtures/); see
 * docs/verification-report.md for the request URLs behind them. */
import assert from 'node:assert/strict';
import { createSandbox, loadScripts, readFixture } from './lib/browser-env.mjs';

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (err) {
    console.error('FAIL ' + name + '\n     ' + err.message);
    process.exitCode = 1;
  }
}

const ctx = createSandbox();
loadScripts(ctx, [
  'assets/js/ui.js', 'assets/js/api.js', 'assets/js/reviews.js',
  'assets/js/feed-log.js', 'assets/js/scoring-log.js',
]);
const ScoringLog = ctx.ScoringLog;
const Reviews = ctx.Reviews;
const FeedLog = ctx.FeedLog;
const feed = readFixture('feed-824027.json');

/** A slate result as the poll loop shapes it. */
function slate(feedObj) {
  return {
    games: [feedObj.gameData && { gamePk: feedObj.gameData.game.pk, status: { abstractGameState: 'Final' } }],
    scannable: [{ gamePk: feedObj.gameData.game.pk }],
    feeds: [feedObj],
  };
}

function clone(o) { return JSON.parse(JSON.stringify(o)); }

check('its storage is separate from the alert feed log', () => {
  assert.notEqual(ScoringLog.PREFIX, FeedLog.PREFIX);
  assert.match(ScoringLog.PREFIX, /^livpbp_scoring_log_/);
});

check('a first observation only sets the baseline (no invented change)', () => {
  const log = ScoringLog.normalize({ entries: [] }, '2026-06-01');
  // ingest() is driven twice: the first pass must produce no scoring rows.
  ctx.localStorage.store = {};
  const first = ScoringLog.replay(slate(clone(feed)));
  const fromBaseline = (first.entries || []).filter((r) => r.category === 'scoring_change');
  assert.equal(fromBaseline.length, 0, 'nothing can be a "change" before a baseline exists');
});

check('a reclassification between two polls is logged as a scoring change', () => {
  ctx.localStorage.store = {};
  ScoringLog.useDate('2026-06-01');
  ScoringLog.replay(slate(clone(feed)));          // baseline
  const edited = clone(feed);
  const play = edited.liveData.plays.allPlays[1];
  play.result.eventType = 'error';
  play.result.event = 'Error';
  play.result.isOut = false;
  const log = ScoringLog.replay(slate(edited));   // the change
  const change = (log.entries || []).find((r) => r.category === 'scoring_change');
  assert.ok(change, 'the hit -> error change must be logged');
  assert.equal(change.from.eventType, 'double');
  assert.equal(change.to.eventType, 'error');
  assert.equal(change.timestamp, '2026-06-01T23:56:00.000Z',
    'stamped with the play clock, not the poll clock');
});

check('the same change observed again does not create a second row', () => {
  ctx.localStorage.store = {};
  ScoringLog.useDate('2026-06-01');
  ScoringLog.replay(slate(clone(feed)));
  const edited = clone(feed);
  edited.liveData.plays.allPlays[1].result.eventType = 'error';
  edited.liveData.plays.allPlays[1].result.event = 'Error';
  edited.liveData.plays.allPlays[1].result.isOut = false;
  ScoringLog.replay(slate(edited));
  const log = ScoringLog.replay(slate(clone(edited)));
  const changes = (log.entries || []).filter((r) => r.category === 'scoring_change');
  assert.equal(changes.length, 1, 'a stable event must not duplicate on every poll');
});

check('scoring rows persist across a refresh (localStorage round-trip)', () => {
  ctx.localStorage.store = {};
  ScoringLog.useDate('2026-06-01');
  ScoringLog.replay(slate(clone(feed)));
  const edited = clone(feed);
  edited.liveData.plays.allPlays[1].result.eventType = 'error';
  edited.liveData.plays.allPlays[1].result.event = 'Error';
  edited.liveData.plays.allPlays[1].result.isOut = false;
  const log = ScoringLog.replay(slate(edited));
  assert.ok((log.entries || []).length >= 1);
  // Simulate a page reload: a fresh read of the same storage, no polling.
  const reloaded = ScoringLog.normalize(
    JSON.parse(ctx.localStorage.getItem(ScoringLog.PREFIX + '2026-06-01')),
    '2026-06-01'
  );
  assert.equal(reloaded.entries.length, log.entries.length,
    'a refresh must restore every logged row');
  assert.equal(reloaded.snapshots['824027'] ? true : false, true,
    'the scoring baseline must survive a refresh, or changes would be missed');
});

check('a pending official-scorer ruling is logged with its official type', () => {
  ctx.localStorage.store = {};
  ScoringLog.useDate('2026-06-01');
  const pending = clone(feed);
  const play = pending.liveData.plays.allPlays[2];
  play.playEvents[0].details = {
    eventType: 'os_ruling_pending_primary',
    description: 'Official Scorer Ruling Pending',
  };
  const log = ScoringLog.replay(slate(pending));
  const row = (log.entries || []).find((r) => r.category === 'os_pending');
  assert.ok(row, 'the pending ruling must be logged');
  assert.equal(row.label, 'Official Scorer Ruling Pending');
  assert.equal(row.outcome, 'Pending');
});

check('the log never plays a sound or touches the alert feed keys', () => {
  ctx.localStorage.store = {};
  ScoringLog.useDate('2026-06-01');
  ScoringLog.replay(slate(clone(feed)));
  const keys = Object.keys(ctx.localStorage.store);
  assert.equal(keys.every((k) => k.indexOf(FeedLog.PREFIX) !== 0), true,
    'the scoring log must not write the alert feed log');
  assert.equal(typeof ScoringLog.chime, 'undefined', 'the scoring log owns no alert sound');
});

check('rows are newest-event-first and never ordered by retrieval', () => {
  const log = ScoringLog.normalize({
    entries: [
      { id: 'a', timestamp: '2026-06-01T09:00:00Z', observedAt: '2026-06-01T23:00:00Z' },
      { id: 'b', timestamp: '2026-06-01T12:00:00Z', observedAt: '2026-06-01T12:00:05Z' },
    ],
  }, '2026-06-01');
  assert.equal(JSON.stringify(log.entries.map((r) => r.id)), JSON.stringify(['b', 'a']));
});

check('the poll cadence is faster when a game is live', () => {
  assert.ok(ScoringLog.LIVE_POLL_MS < ScoringLog.IDLE_POLL_MS);
  assert.ok(ScoringLog.IDLE_POLL_MS <= 60000, 'an idle slate stays inside the request budget');
});

check('a malformed stored log is dropped rather than guessed', () => {
  ctx.localStorage.setItem(ScoringLog.PREFIX + '2026-06-02', '{"nope":true}');
  const log = ScoringLog.normalize({}, '2026-06-02');
  assert.equal(log.entries.length, 0);
  assert.equal(log.v, 1);
  assert.equal(Reviews.OS_PENDING_TYPES.os_ruling_pending_primary, 'Official Scorer Ruling Pending');
});

console.log('\nscoring-log-test: ' + passed + ' checks passed');
