/* Deterministic, network-free checks for the separate Official Scoring log
 * (assets/js/scoring-log.js), the sticky observed-score flag and event-time
 * sorting (assets/js/feed-log.js), and the Alert Updates UI rules
 * (assets/js/reviews.js + assets/js/reviews-feed.js + assets/js/ui.js).
 * Run: node tools/scoring-log-test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
loadScripts(ctx, ['assets/js/ui.js', 'assets/js/api.js', 'assets/js/reviews.js', 'assets/js/feed-log.js', 'assets/js/scoring-log.js']);
const UI = ctx.UI;
const Reviews = ctx.Reviews;
const FeedLog = ctx.FeedLog;
const ScoringLog = ctx.ScoringLog;
const feed = readFixture('feed-824027.json');

function scoringRow(id, timestamp, category, extra) {
  return Object.assign({
    id, timestamp, eventTimestamp: timestamp, category,
    label: category === 'os_pending' ? 'Official Scorer Ruling Pending' : 'Official Scoring Change',
  }, extra || {});
}

check('scoring log keeps only pending/changes and sorts newest first', () => {
  const log = ScoringLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [
      scoringRow('a', '2026-06-01T10:00:00Z', 'scoring_change'),
      scoringRow('b', '2026-06-01T12:00:00Z', 'os_pending'),
      { id: 'c', timestamp: '2026-06-01T13:00:00Z', category: 'challenge', label: 'Manager Challenge' },
      scoringRow('d', '2026-06-01T11:00:00Z', 'scoring_change'),
    ],
  }, '2026-06-01');
  assert.equal(log.entries.length, 3, 'challenge rows must be filtered out');
  assert.equal(JSON.stringify(log.entries.map((e) => e.id)), JSON.stringify(['b', 'd', 'a']));
});

check('scoring log round-trips through localStorage (survives refresh)', () => {
  const log = ScoringLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [scoringRow('one', '2026-06-01T11:00:00Z', 'scoring_change')],
  }, '2026-06-01');
  ScoringLog.saveDate('2026-06-01', log);
  const back = ScoringLog.loadDate('2026-06-01');
  assert.equal(back.entries.length, 1);
  assert.equal(back.entries[0].id, 'one');
});

check('scoring log merge is idempotent and keeps the newest copy', () => {
  const a = ScoringLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [scoringRow('x', '2026-06-01T10:00:00Z', 'scoring_change', { label: 'Old' })],
  }, '2026-06-01');
  const b = ScoringLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [scoringRow('x', '2026-06-01T10:00:00Z', 'scoring_change', { label: 'New' })],
  }, '2026-06-01');
  const merged = ScoringLog.mergeLogs(a, b);
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.entries[0].label, 'New');
});

check('scoring log feedUrl links the official game feed', () => {
  assert.equal(
    ScoringLog.feedUrl(824027),
    'https://statsapi.mlb.com/api/v1.1/game/824027/feed/live'
  );
  assert.equal(ScoringLog.feedUrl(''), '');
});

check('feed merge keeps the observed flag sticky (live sighting never erased)', () => {
  const live = FeedLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [{ id: 'r1', timestamp: '2026-06-01T10:00:00Z', eventTimestamp: '2026-06-01T10:00:00Z', category: 'challenge', label: 'Manager Challenge', inProgress: true, scoreBeforeObserved: true }],
  }, '2026-06-01');
  const resolved = FeedLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [{ id: 'r1', timestamp: '2026-06-01T10:00:00Z', eventTimestamp: '2026-06-01T10:00:00Z', category: 'challenge', label: 'Manager Challenge', inProgress: false, scoreBeforeObserved: false }],
  }, '2026-06-01');
  const merged = FeedLog.mergeLogs(live, resolved);
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.entries[0].scoreBeforeObserved, true, 'once observed live, always observed');
  assert.equal(merged.entries[0].inProgress, false, 'newest outcome still wins');
});

check('feed sort is stable: equal event times never reorder on update', () => {
  const rows = [
    { id: 'b', timestamp: '2026-06-01T10:00:00Z', eventTimestamp: '2026-06-01T10:00:00Z', gamePk: 1, atBatIndex: 5 },
    { id: 'a', timestamp: '2026-06-01T10:00:00Z', eventTimestamp: '2026-06-01T10:00:00Z', gamePk: 1, atBatIndex: 9 },
    { id: 'c', timestamp: '2026-06-01T09:00:00Z', eventTimestamp: '2026-06-01T09:00:00Z', gamePk: 1, atBatIndex: 99 },
  ];
  const sorted = rows.slice().sort(FeedLog.compareEntriesNewestFirst);
  assert.deepEqual(sorted.map((r) => r.id), ['a', 'b', 'c'], 'higher atBatIndex wins ties, then older time last');
});

check('review entries carry event time, outs and pitch count from the payload', () => {
  const items = Reviews.extractGameReviews(feed);
  assert.ok(items.length >= 1);
  for (const it of items) {
    assert.ok(it.eventTimestamp, 'eventTimestamp must be the official play time');
    assert.equal(it.timestamp, it.eventTimestamp, 'timestamp aliases the event time');
    assert.ok('outs' in it, 'outs captured');
    assert.ok('pitchCount' in it, 'pitchCount captured');
    assert.equal(it.scoreBeforeObserved, false, 'parser defaults to not-observed; caller sets it on live sighting');
  }
});

check('scoring-change diff uses the play event time, not the poll time', () => {
  const snap1 = Reviews.snapshotPlays(feed);
  const edited = JSON.parse(JSON.stringify(feed));
  edited.liveData.plays.allPlays[1].result.eventType = 'error';
  edited.liveData.plays.allPlays[1].result.event = 'Error';
  edited.liveData.plays.allPlays[1].result.isOut = false;
  const snap2 = Reviews.snapshotPlays(edited);
  const diff = Reviews.diffSnapshots(snap1, snap2);
  assert.equal(diff.changes.length, 1);
  const expected = snap2.plays['1'].timestamp;
  assert.equal(diff.changes[0].timestamp, expected, 'change timestamp is the play time');
  assert.equal(diff.changes[0].eventTimestamp, expected);
});

check('UI formats event timestamps to the second and builds feed URLs', () => {
  assert.match(UI.formatTimestamp('2026-06-01T23:56:00.000Z'), /23:56:00|11:56:00/, 'seconds must be shown');
  assert.equal(UI.formatTimestamp(''), '');
  assert.equal(UI.feedUrl(824027), 'https://statsapi.mlb.com/api/v1.1/game/824027/feed/live');
});

check('feed UI has no raw payload bloat and hides unobserved Before scores', () => {
  const src = readFileSync(new URL('../assets/js/reviews-feed.js', import.meta.url), 'utf8');
  assert.equal(src.includes("'code ' + e.reviewType"), false, 'raw reviewType code must not render');
  assert.equal(src.includes('e.challengeTeamId'), false, 'undocumented ID must not render');
  assert.ok(src.includes('scoreBeforeObserved === true'), 'Before row must be gated on observed');
  // Cadence tightened after this pass: 5 s live, 3 s while a review is under
  // way (the sweep only fires when a game *enters* a review, so the ruling is
  // only visible to the full scan), 30 s idle. Pinned as an ordering, not a
  // literal, so it can be tightened again without rewriting this check.
  const live = Number((src.match(/var LIVE_SCAN_MS\s*=\s*(\d+)/) || [])[1]);
  const fast = Number((src.match(/var FAST_SCAN_MS\s*=\s*(\d+)/) || [])[1]);
  const idle = Number((src.match(/var IDLE_SCAN_MS\s*=\s*(\d+)/) || [])[1]);
  assert.ok(fast > 0 && fast < live && live < idle,
    'review-under-way scan must be faster than live, which must be faster than idle');
  assert.ok(src.includes('STATUS_SWEEP_MS = 5000'), 'status sweep must be 5s');
  assert.ok(src.includes("row.category !== 'irregularity'"), 'every feed event chimes except irregularities');
  assert.ok(src.includes('1.25 + i * 0.25'), 'chime must be the ~3s raindrop (bloom at 1.25s)');
});

check('ScoringLog.clearDate + recordBatch keeps dismissed entries cleared on later polls', () => {
  const row = scoringRow('823088:12:score', '2026-09-10T21:05:30Z', 'scoring_change', { gamePk: 823088 });
  ScoringLog.recordBatch('2026-09-10', [row]);
  assert.equal(ScoringLog.loadDate('2026-09-10').entries.length, 1);
  ScoringLog.clearDate('2026-09-10');
  assert.equal(ScoringLog.loadDate('2026-09-10').entries.length, 0);
  const afterPoll = ScoringLog.recordBatch('2026-09-10', [row]);
  assert.equal(afterPoll.entries.length, 0, 'cleared row must not boomerang back on the next poll');
});

check('ScoringLog.toCsv escapes RFC 4180 quotes/commas and embeds per-row official feed URL', () => {
  const csv = ScoringLog.toCsv([scoringRow('823088:19:score', '2026-09-10T21:03:15Z', 'scoring_change', {
    gamePk: 823088,
    awayAbbr: 'TEX',
    homeAbbr: 'SEA',
    inning: 5,
    halfInning: 'bottom',
    atBatIndex: 19,
    from: { event: 'Double', description: 'Line drive, "sharp" off glove' },
    to: { event: 'Field Error', description: 'Error charged to LF' },
    scoreActual: { away: 1, home: 2 },
    feedTimecode: '20260910_210530',
  })]);
  assert.match(csv, /^eventTimestamp,.*officialSourceUrl\r\n/);
  assert.ok(csv.includes('"Line drive, ""sharp"" off glove"'));
  assert.ok(csv.includes('https://statsapi.mlb.com/api/v1.1/game/823088/feed/live?timecode=20260910_210530'));
});

check('ScoringLog.importJson round-trips valid exports, re-admits cleared IDs, and rejects bad JSON', () => {
  const payload = JSON.stringify({
    v: 1,
    date: '2026-09-10',
    entries: [scoringRow('823088:12:score', '2026-09-10T21:05:30Z', 'scoring_change', { gamePk: 823088 })],
  });
  const res = ScoringLog.importJson(payload, '2026-09-10');
  assert.equal(res.imported, 1);
  assert.equal(res.log.entries.length, 1, 'explicit import re-admits a previously cleared entry');
  assert.throws(() => ScoringLog.importJson('{"bad":true}', '2026-09-10'));
});

check('ScoringLog.mergeRow anchors initial `from` across multi-step scoring reclassifications', () => {
  const step1 = scoringRow('823088:5:score', '2026-09-10T20:30:00Z', 'scoring_change', {
    from: { event: 'Double', eventType: 'double', description: 'Hit as double' },
    to: { event: 'Field Error', eventType: 'field_error', description: 'Changed to error' },
  });
  const step2 = scoringRow('823088:5:score', '2026-09-10T20:31:00Z', 'scoring_change', {
    from: { event: 'Field Error', eventType: 'field_error', description: 'Changed to error' },
    to: { event: 'Single', eventType: 'single', description: 'Changed to single + error' },
  });
  const merged = ScoringLog.mergeRow(step1, step2);
  assert.equal(merged.from.eventType, 'double', 'original initial call preserved');
  assert.equal(merged.to.eventType, 'single', 'latest official ruling wins');
  assert.equal(merged.eventTimestamp, '2026-09-10T20:30:00Z', 'earliest timestamp anchored');
  assert.ok(Array.isArray(merged.history) && merged.history.length === 3);
});

console.log('\nscoring-log-test: ' + passed + ' checks passed');
