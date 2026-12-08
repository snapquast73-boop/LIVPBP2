/* Deterministic, network-free checks for the Replay Feed's persistence and
 * merge helpers (assets/js/feed-log.js + assets/js/reviews.js).
 * Run: node tools/reviews-feed-test.mjs */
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
loadScripts(ctx, ['assets/js/ui.js', 'assets/js/api.js', 'assets/js/reviews.js', 'assets/js/feed-log.js']);
const FeedLog = ctx.FeedLog;
const Reviews = ctx.Reviews;
const feed = readFixture('feed-824027.json');

function row(id, timestamp, extra) {
  return Object.assign({ id, timestamp, category: 'challenge', label: 'Manager Challenge' }, extra || {});
}

check('normalize drops malformed rows and sorts newest first', () => {
  const log = FeedLog.normalize({
    v: 1,
    date: '2026-06-01',
    entries: [
      row('a', '2026-06-01T10:00:00Z'),
      { id: 42 },
      null,
      row('b', '2026-06-01T12:00:00Z'),
      row('a', '2026-06-01T10:00:00Z'),
    ],
  }, '2026-06-01');
  assert.equal(log.entries.length, 2);
  assert.equal(log.entries[0].id, 'b');
  assert.equal(log.v, 1);
});

check('merge is idempotent and keeps the newest copy of a row', () => {
  const a = FeedLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [row('x', '2026-06-01T10:00:00Z', { outcome: 'Under Review' })],
  }, '2026-06-01');
  const b = FeedLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [row('x', '2026-06-01T10:05:00Z', { outcome: 'Overturned' })],
  }, '2026-06-01');
  const merged = FeedLog.mergeLogs(a, b);
  assert.equal(merged.entries.length, 1);
  assert.equal(merged.entries[0].outcome, 'Overturned');
  const again = FeedLog.mergeLogs(merged, merged);
  assert.equal(again.entries.length, 1);
});

check('a date log round-trips through localStorage', () => {
  const log = FeedLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [row('one', '2026-06-01T11:00:00Z')],
    snapshots: { 824027: { gamePk: 824027, plays: {} } },
  }, '2026-06-01');
  FeedLog.saveDate('2026-06-01', log);
  const back = FeedLog.loadDate('2026-06-01');
  assert.equal(back.entries.length, 1);
  assert.equal(back.entries[0].id, 'one');
  assert.equal(back.snapshots['824027'].gamePk, 824027);
});

check('the row cap is enforced', () => {
  const entries = [];
  for (let i = 0; i < 600; i += 1) entries.push(row('r' + i, '2026-06-01T10:00:' + String(i % 60).padStart(2, '0') + 'Z'));
  const log = FeedLog.normalize({ v: 1, date: '2026-06-01', entries }, '2026-06-01');
  assert.equal(log.entries.length, FeedLog.MAX_ROWS);
});

check('review entries survive a JSON round-trip intact (refresh restores rows)', () => {
  const items = Reviews.extractGameReviews(feed);
  const log = FeedLog.normalize({ v: 1, date: '2026-06-01', entries: items }, '2026-06-01');
  FeedLog.saveDate('2026-06-01', log);
  const restored = FeedLog.loadDate('2026-06-01');
  assert.equal(restored.entries.length, items.length);
  const restoredIds = restored.entries.map((e) => e.id).sort();
  assert.equal(JSON.stringify(restoredIds), JSON.stringify(items.map((e) => e.id).sort()));
});

check('snapshots from one game do not collide with another game', () => {
  const snapA = Reviews.snapshotPlays(feed);
  const feedB = JSON.parse(JSON.stringify(feed));
  feedB.gameData.game.pk = 555;
  const snapB = Reviews.snapshotPlays(feedB);
  const store = {};
  store[String(snapA.gamePk)] = snapA;
  store[String(snapB.gamePk)] = snapB;
  assert.equal(Object.keys(store).length, 2);
  const diff = Reviews.diffSnapshots(store['555'], snapB);
  assert.equal(diff.changes.length, 0);
});

/* Latency is a product requirement, not an implementation detail: the report
 * asked for the fastest possible alert on a ruling (Stands / Confirmed /
 * Overturned, a pending ruling, a scoring change). The lean status sweep only
 * fires when a game *enters* a review status, so the outcome can only be
 * caught by the full scan — which is why a review in progress must poll faster
 * than a live game, and both must be faster than the idle slate. These checks
 * read the shipped constants so the cadence cannot silently regress. */
check('the Replay Feed polls faster during a live review than on an idle slate', () => {
  const src = readFileSync(new URL('../assets/js/reviews-feed.js', import.meta.url), 'utf8');
  const num = (name) => {
    const m = src.match(new RegExp('var ' + name + '\\s*=\\s*(\\d+)'));
    assert.ok(m, name + ' is missing from reviews-feed.js');
    return Number(m[1]);
  };
  const live = num('LIVE_SCAN_MS');
  const fast = num('FAST_SCAN_MS');
  const idle = num('IDLE_SCAN_MS');
  const sweep = num('STATUS_SWEEP_MS');
  assert.ok(fast <= 3000, 'a review under way must poll at most every 3 s (got ' + fast + ' ms)');
  assert.ok(live <= 5000, 'a live game must poll at least every 5 s (got ' + live + ' ms)');
  assert.ok(fast < live && live < idle,
    'cadence must tighten under review and relax when idle (fast ' + fast +
    ' < live ' + live + ' < idle ' + idle + ')');
  assert.ok(sweep <= 5000, 'the status sweep must stay at most 5 s (got ' + sweep + ' ms)');
  assert.ok(src.includes("underReview ? FAST_SCAN_MS : LIVE_SCAN_MS"),
    'the under-review boost must be wired into scheduleNextScan');
});

/* A ~3 s chime with a shorter cooldown would let the second alert overlap the
 * first and turn two events into one muddy sound. */
check('the alert cooldown is at least as long as the ~3 s chime', () => {
  const src = readFileSync(new URL('../assets/js/reviews-feed.js', import.meta.url), 'utf8');
  const m = src.match(/var SOUND_COOLDOWN_MS\s*=\s*(\d+)/);
  assert.ok(m, 'SOUND_COOLDOWN_MS is missing from reviews-feed.js');
  assert.ok(Number(m[1]) >= 3000,
    'SOUND_COOLDOWN_MS must be >= 3000 ms so chimes do not overlap (got ' + m[1] + ')');
});

check('orderChanged only reports a change when the order itself changed', () => {
  // The feed re-renders every 3-5 s. If an unchanged poll repainted the list, a
  // reader's scroll position and text selection were destroyed — which is what
  // makes a feed feel like it is "jumping around" even with a correct sort.
  const rows = [row('one', '2026-06-01T10:00:00Z'), row('two', '2026-06-01T09:00:00Z')];
  assert.equal(FeedLog.orderChanged(['one', 'two'], rows), false,
    'an unchanged order must not repaint');
  assert.equal(FeedLog.orderChanged(['two', 'one'], rows), true, 'a reorder must repaint');
  assert.equal(FeedLog.orderChanged(['one'], rows), true, 'a new row must repaint');
  assert.equal(FeedLog.orderChanged([], rows), true, 'first paint must repaint');
});

check('a later poll of the same event never moves it (stable across updates)', () => {
  const first = FeedLog.normalize({
    v: 1, date: '2026-06-01',
    entries: [
      row('a', '2026-06-01T10:00:00Z', { observedAt: '2026-06-01T10:00:05Z' }),
      row('b', '2026-06-01T11:00:00Z', { observedAt: '2026-06-01T11:00:05Z' }),
    ],
  }, '2026-06-01');
  // 'a' is updated 10 minutes later; its id and event clock are unchanged.
  const updated = FeedLog.mergeLogs(first, {
    v: 1, date: '2026-06-01',
    entries: [row('a', '2026-06-01T10:00:00Z', {
      observedAt: '2026-06-01T10:10:00Z', outcome: 'Overturned',
    })],
  });
  assert.equal(JSON.stringify(updated.entries.map((e) => e.id)), JSON.stringify(['b', 'a']),
    'the updated row keeps its position');
  assert.equal(updated.entries[1].outcome, 'Overturned', 'the update still lands');
});

check('FeedLog.mergeRow lets resolved beat stale inProgress, anchors earliest time, and keeps beforeState', () => {
  const live = {
    id: '823088:66:play:MC',
    gamePk: 823088,
    atBatIndex: 66,
    category: 'challenge',
    inProgress: true,
    outcome: 'Under Review',
    description: 'Call on field: runner safe at second.',
    scoreBeforeObserved: true,
    beforeState: { description: 'Call on field: runner safe at second.', score: { away: 3, home: 4 }, outs: 2, timestamp: '2026-09-10T22:40:25Z' },
    eventTimestamp: '2026-09-10T22:40:35.578Z',
    timestamp: '2026-09-10T22:40:35.578Z',
  };
  const resolved = {
    id: '823088:66:play:MC',
    gamePk: 823088,
    atBatIndex: 66,
    category: 'challenge',
    inProgress: false,
    outcome: 'Call Stands / Confirmed',
    description: 'Rangers challenged (force play), call on the field was upheld.',
    scoreBeforeObserved: false,
    afterState: { description: 'Rangers challenged (force play), call on the field was upheld.', score: { away: 3, home: 4 }, outs: 3, timestamp: '2026-09-10T22:40:35Z' },
    eventTimestamp: '2026-09-10T22:40:35.500Z',
    timestamp: '2026-09-10T22:40:35.500Z',
  };
  const merged = FeedLog.mergeRow(live, resolved);
  assert.equal(merged.inProgress, false, 'resolved review must supersede stale inProgress even with earlier ms');
  assert.equal(merged.scoreBeforeObserved, true, 'live observation flag must stay sticky');
  assert.equal(merged.beforeState.description, 'Call on field: runner safe at second.');
  assert.equal(merged.eventTimestamp, '2026-09-10T22:40:35.500Z', 'earliest eventTimestamp stays anchored');
  assert.ok(Array.isArray(merged.history) && merged.history.length >= 2, 'state transition history preserved');
});

check('FeedLog.mergeLogs overlays incoming snapshots on top of base snapshots', () => {
  const base = { v: 1, date: '2026-09-10', entries: [], snapshots: { '823088': { plays: { '1': { eventType: 'single' } } } } };
  const incoming = { v: 1, date: '2026-09-10', entries: [], snapshots: { '823088': { plays: { '1': { eventType: 'field_error' }, '2': { eventType: 'walk' } } } } };
  const merged = FeedLog.mergeLogs(base, incoming);
  assert.equal(merged.snapshots['823088'].plays['1'].eventType, 'field_error');
  assert.equal(merged.snapshots['823088'].plays['2'].eventType, 'walk');
});

async function checkAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (err) {
    console.error('FAIL ' + name + '\n     ' + err.message);
    process.exitCode = 1;
  }
}

await checkAsync('FeedLog.probeServer fetches subsequent dates when server is available (no cached boolean)', async () => {
  const seen = [];
  const subCtx = createSandbox({
    fetch: async (url) => {
      seen.push(String(url));
      const d = new URL(url, 'http://localhost').searchParams.get('date');
      return { ok: true, status: 200, json: async () => ({ v: 1, date: d, entries: [] }) };
    },
  });
  loadScripts(subCtx, ['assets/js/feed-log.js']);
  const first = await subCtx.FeedLog.probeServer('2026-09-09');
  const second = await subCtx.FeedLog.probeServer('2026-09-10');
  assert.equal(first.date, '2026-09-09');
  assert.equal(second.date, '2026-09-10', 'second date must return remote JSON, not boolean true');
  assert.equal(seen.length, 2);
});

console.log('\nreviews-feed-test: ' + passed + ' checks passed');
