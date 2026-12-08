/* Deterministic, network-free checks for server.mjs (HTTP endpoints,
 * feed-log envelope merge with flat client entries & irregularities object,
 * SSE stream, and malformed URL / traversal safety).
 * Run: node tools/server-test.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createSandbox, loadScripts, readFixture, REPO_ROOT } from './lib/browser-env.mjs';

let passed = 0;
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed += 1;
    console.log('ok   ' + name);
  }).catch((err) => {
    console.error('FAIL ' + name + '\n     ' + err.message);
    process.exitCode = 1;
  });
}

const PORT = 18940 + Math.floor(Math.random() * 500);
const BASE = 'http://127.0.0.1:' + PORT;
const TEST_DATE = '2099-11-22';
const DATA_DIR = path.join(REPO_ROOT, 'data');
const LOG_FILE = path.join(DATA_DIR, 'feed-log-' + TEST_DATE + '.json');

function cleanupLog() {
  try { fs.unlinkSync(LOG_FILE); } catch (_) { /* ignore */ }
}

const srv = spawn(process.execPath, [path.join(REPO_ROOT, 'server.mjs')], {
  cwd: REPO_ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('server failed to start')), 5000);
  srv.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening on')) {
      clearTimeout(timer);
      resolve();
    }
  });
  srv.on('exit', (code) => {
    clearTimeout(timer);
    reject(new Error('server exited early with code ' + code));
  });
});

try {
  cleanupLog();

  await check('/api/health returns 200 ok', async () => {
    const res = await fetch(BASE + '/api/health');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
  });

  await check('static pages serve 200 and missing routes return 404.html', async () => {
    for (const route of ['/', '/index.html', '/game.html', '/reviews.html', '/flagged.html']) {
      const res = await fetch(BASE + route);
      assert.equal(res.status, 200, route + ' expected 200');
    }
    const miss = await fetch(BASE + '/does-not-exist.html');
    assert.equal(miss.status, 404);
    const html = await miss.text();
    assert.match(html, /404/);
  });

  await check('malformed percent-encoded URL returns 400 without crashing the server', async () => {
    const bad = await fetch(BASE + '/%E0%A4%A');
    assert.equal(bad.status, 400);
    const alive = await fetch(BASE + '/api/health');
    assert.equal(alive.status, 200);
  });

  await check('repeated POST /api/feed-log with real client FeedLog envelopes merges idempotently', async () => {
    const ctx = createSandbox();
    loadScripts(ctx, ['assets/js/ui.js', 'assets/js/api.js', 'assets/js/reviews.js', 'assets/js/feed-log.js']);
    ctx.Reviews.buildStatusMap(readFixture('game-status.json'));
    const feed = readFixture('feed-824027.json');
    const items = JSON.parse(JSON.stringify(ctx.Reviews.extractGameReviews(feed)));
    assert.ok(items.length >= 2, 'fixture produces multiple review entries');

    const envelope1 = JSON.parse(JSON.stringify(ctx.FeedLog.normalize({
      v: 1,
      date: TEST_DATE,
      entries: [items[0]],
      snapshots: { 824027: { gamePk: 824027, plays: { 0: { eventType: 'strikeout' } } } },
      irregularities: {
        '824027:1:edit': { id: '824027:1:edit', gamePk: 824027, category: 'irregularity', label: 'Edit 1' },
      },
    }, TEST_DATE)));

    const res1 = await fetch(BASE + '/api/feed-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope1),
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.ok, true);
    assert.equal(body1.entriesCount, 1);

    // Second POST adds the second review entry, updates the first, and adds a second irregularity.
    const updatedFirst = { ...items[0], outcome: 'Overturned', inProgress: false, timestamp: '2099-11-22T12:00:00Z' };
    const envelope2 = JSON.parse(JSON.stringify(ctx.FeedLog.normalize({
      v: 1,
      date: TEST_DATE,
      entries: [updatedFirst, items[1]],
      snapshots: { 824027: { gamePk: 824027, plays: { 1: { eventType: 'double' } } } },
      irregularities: {
        '824027:1:edit': { id: '824027:1:edit', gamePk: 824027, category: 'irregularity', label: 'Edit 1' },
        '824027:2:gone': { id: '824027:2:gone', gamePk: 824027, category: 'irregularity', label: 'Play disappeared' },
      },
    }, TEST_DATE)));

    const res2 = await fetch(BASE + '/api/feed-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope2),
    });
    assert.equal(res2.status, 200, 'second POST must succeed without throwing on irregularities');
    const body2 = await res2.json();
    assert.equal(body2.ok, true);
    assert.equal(body2.entriesCount, 2, 'distinct flat client entries must both survive');

    const getRes = await fetch(BASE + '/api/feed-log?date=' + TEST_DATE);
    assert.equal(getRes.status, 200);
    const merged = await getRes.json();
    assert.equal(merged.entries.length, 2);
    const foundFirst = merged.entries.find((e) => e.id === items[0].id);
    assert.equal(foundFirst.outcome, 'Overturned');
    assert.ok(merged.irregularities['824027:1:edit'], 'first irregularity preserved');
    assert.ok(merged.irregularities['824027:2:gone'], 'second irregularity preserved');
    assert.ok(merged.snapshots['824027'].plays['0'], 'earlier play snapshot preserved');
    assert.ok(merged.snapshots['824027'].plays['1'], 'later play snapshot merged');
  });

  await check('a retired nested entry cannot blank the id of a flat row (silent data loss)', async () => {
    // Reproduced on main before this fix: POST a flat review row, then a retired
    // { gamePk, review } entry that resolves to the same merge key. The legacy
    // branch used to replace the row wholesale, dropping `id`; the client then
    // discarded the row on its next read, losing the entry with no error.
    const ID_DATE = '2099-11-25';
    const idLog = path.join(DATA_DIR, 'feed-log-' + ID_DATE + '.json');
    try { fs.unlinkSync(idLog); } catch (_) { /* ignore */ }
    const post = (body) => fetch(BASE + '/api/feed-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v: 1, date: ID_DATE, ...body }),
    });
    await post({
      entries: [{
        id: 'x:1:review', timestamp: '2099-11-25T10:00:00Z',
        observedAt: '2099-11-25T10:00:01Z', outcome: 'Under Review',
      }],
    });
    const legacy = await post({ entries: [{ gamePk: 'x:1', review: { id: 'review', title: 't' } }] });
    assert.equal(legacy.status, 200, 'a legacy entry over a flat row must not error');
    const body = await (await fetch(BASE + '/api/feed-log?date=' + ID_DATE)).json();
    const flat = body.entries.find((e) => e.id === 'x:1:review');
    assert.ok(flat, 'the flat row must keep its id so the client can still read it');
    assert.equal(flat.outcome, 'Under Review', 'the modern shape is not replaced by the legacy one');
    try { fs.unlinkSync(idLog); } catch (_) { /* ignore */ }
  });

  await check('a newer observation wins even when the event clock is older', async () => {
    // `timestamp` is the event's official clock and is identical on every copy of
    // the same event, so it cannot decide which copy is newer. observedAt does.
    const date = '2099-11-26';
    const file = path.join(DATA_DIR, 'feed-log-' + date + '.json');
    try { fs.unlinkSync(file); } catch (_) { /* ignore */ }
    const post = (entries) => fetch(BASE + '/api/feed-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v: 1, date, entries }),
    });
    await post([{ id: 'e', timestamp: '2099-11-26T09:00:00Z', observedAt: '2099-11-26T09:00:05Z', outcome: 'Under Review' }]);
    await post([{ id: 'e', timestamp: '2099-11-26T09:00:00Z', observedAt: '2099-11-26T09:05:00Z', outcome: 'Overturned' }]);
    const body = await (await fetch(BASE + '/api/feed-log?date=' + date)).json();
    assert.equal(body.entries[0].outcome, 'Overturned', 'the later observation must win');
    assert.equal(body.entries[0].timestamp, '2099-11-26T09:00:00Z',
      'the event clock itself is never rewritten');
    try { fs.unlinkSync(file); } catch (_) { /* ignore */ }
  });

  await check('retired envelopes (nested { gamePk, review } entries + note-array irregularities) still merge without losing flat rows', async () => {
    const LEGACY_DATE = '2099-11-23'; // its own date: must not disturb TEST_DATE used by the SSE check
    const legacyLog = path.join(DATA_DIR, 'feed-log-' + LEGACY_DATE + '.json');
    try { fs.unlinkSync(legacyLog); } catch (_) { /* ignore */ }
    // 1) retired client shape: nested review entries, per-gamePk note-array irregularities
    const legacyEnvelope = {
      v: 1,
      date: LEGACY_DATE,
      entries: [{
        gamePk: 824027,
        review: { id: 1, gamePk: 824027, category: 'review', eventType: 'Home run', title: 'Kikuchi solo HR', timestamp: '2099-11-22T01:00:00Z' },
        matchupLabel: 'SEA @ LAA',
      }],
      irregularities: { 824027: ['Play disappeared', 'homeScore=-1'] },
    };
    const resLegacy = await fetch(BASE + '/api/feed-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(legacyEnvelope),
    });
    assert.equal(resLegacy.status, 200, 'retired-shape POST must not 500');
    const bodyLegacy = await resLegacy.json();
    assert.equal(bodyLegacy.ok, true);
    assert.equal(bodyLegacy.entriesCount, 1, 'retired nested entry must be stored');

    // 2) a flat client envelope posted afterwards must keep the retired row (no wipe).
    //    Hand-written in the exact shape FeedLog.normalize() emits (the normalizer itself is
    //    covered by tools/reviews-feed-test.mjs).
    const flatEnvelope = {
      v: 1,
      date: LEGACY_DATE,
      entries: [{ id: '824027:99', gamePk: 824027, category: 'review', eventType: 'Single', title: 'late entry', timestamp: '2099-11-22T02:00:00Z' }],
      irregularities: { '824027:99:edit': { id: '824027:99:edit', gamePk: 824027, category: 'irregularity', label: 'Edit' } },
    };
    const resFlat = await fetch(BASE + '/api/feed-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(flatEnvelope),
    });
    assert.equal(resFlat.status, 200);
    assert.equal((await resFlat.json()).entriesCount, 2, 'retired row must survive the flat POST');

    // 3) GET: both shapes present; both irregularity shapes preserved
    const merged = await (await fetch(BASE + '/api/feed-log?date=' + LEGACY_DATE)).json();
    const legacyRow = merged.entries.find((e) => e.gamePk === 824027 && e.review && e.review.id === 1);
    assert.ok(legacyRow, 'retired nested entry preserved');
    assert.equal(legacyRow.review.eventType, 'Home run');
    assert.ok(merged.entries.find((e) => e.id === '824027:99'), 'flat entry preserved');
    assert.ok(Array.isArray(merged.irregularities['824027']) && merged.irregularities['824027'].includes('Play disappeared'),
      'retired note-array irregularities preserved');
    assert.ok(merged.irregularities['824027:99:edit'], 'flat id-keyed irregularity preserved');
  });

  await check('SSE stream /api/feed-log/stream emits connected and initial snapshot', async () => {
    const controller = new AbortController();
    const res = await fetch(BASE + '/api/feed-log/stream?date=' + TEST_DATE, {
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    const reader = res.body.getReader();
    let buf = '';
    while (!buf.includes('event: feed-log')) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += Buffer.from(value).toString('utf8');
    }
    controller.abort();
    assert.match(buf, /event: connected/);
    assert.match(buf, /event: feed-log/);
  });

  await check('isolated /api/scoring-log GET/POST/dates/SSE & /scoring alias never disturb /api/feed-log', async () => {
    const SCORING_DATE = '2099-12-07';
    const scoringFile = path.join(DATA_DIR, 'scoring-log-' + SCORING_DATE + '.json');
    try { fs.unlinkSync(scoringFile); } catch (_) { /* ignore */ }
    const pageRes = await fetch(BASE + '/scoring');
    assert.equal(pageRes.status, 200, '/scoring clean route must serve scoring.html');

    const postRes = await fetch(BASE + '/api/scoring-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        v: 1,
        date: SCORING_DATE,
        entries: [
          { id: '823088:19:score', gamePk: 823088, category: 'scoring_change', eventTimestamp: '2099-12-07T01:00:00Z' },
          { id: '823088:66:play:MC', gamePk: 823088, category: 'challenge', eventTimestamp: '2099-12-07T01:05:00Z' },
        ],
      }),
    });
    assert.equal(postRes.status, 200);
    const saved = await postRes.json();
    assert.equal(saved.entriesCount, 1, 'non-scoring challenge rows must be rejected from scoring log');

    const datesRes = await (await fetch(BASE + '/api/scoring-log/dates')).json();
    assert.ok(datesRes.dates.includes(SCORING_DATE));

    const feedCheck = await (await fetch(BASE + '/api/feed-log?date=' + SCORING_DATE)).json();
    assert.equal((feedCheck.entries || []).length, 0, 'scoring-log writes must NEVER enter feed-log');

    const controller = new AbortController();
    const sseRes = await fetch(BASE + '/api/scoring-log/stream?date=' + SCORING_DATE, { signal: controller.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    let buf = '';
    while (!buf.includes('event: scoring-log')) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += Buffer.from(value).toString('utf8');
    }
    controller.abort();
    assert.match(buf, /event: connected/);
    assert.match(buf, /event: scoring-log/);
    try { fs.unlinkSync(scoringFile); } catch (_) { /* ignore */ }
    try {
      const sIdxPath = path.join(DATA_DIR, 'scoring-log-index.json');
      if (fs.existsSync(sIdxPath)) {
        const sIdx = JSON.parse(fs.readFileSync(sIdxPath, 'utf8'));
        delete sIdx[SCORING_DATE];
        if (Object.keys(sIdx).length === 0) fs.unlinkSync(sIdxPath);
        else fs.writeFileSync(sIdxPath, JSON.stringify(sIdx, null, 2), 'utf8');
      }
    } catch (_) { /* ignore */ }
  });
} finally {
  cleanupLog();
  try {
    const idxPath = path.join(DATA_DIR, 'feed-log-index.json');
    if (fs.existsSync(idxPath)) {
      const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      delete idx[TEST_DATE];
      if (Object.keys(idx).length === 0) {
        fs.unlinkSync(idxPath);
        fs.rmdirSync(DATA_DIR);
      } else {
        fs.writeFileSync(idxPath, JSON.stringify(idx, null, 2), 'utf8');
      }
    }
  } catch (_) { /* ignore */ }
  srv.kill('SIGTERM');
}

console.log('\nserver-test: ' + passed + ' checks passed');
