/* Deterministic, network-free checks for MLBAPI.applyDiffPatch (RFC 6902),
 * StatsAPI multi-team player-stats `fields=`, and second-precision timecode
 * helpers in assets/js/ui.js.
 * Run: node tools/diff-patch-test.mjs */
import assert from 'node:assert/strict';
import { createSandbox, loadScripts } from './lib/browser-env.mjs';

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

const requestedUrls = [];
const ctx = createSandbox({
  fetch: async (url) => {
    requestedUrls.push(String(url));
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ stats: [] }),
    };
  },
});
loadScripts(ctx, ['assets/js/ui.js', 'assets/js/api.js']);
const MLBAPI = ctx.MLBAPI;
const UI = ctx.UI;

check('applyDiffPatch applies add, replace, remove, copy, move, and test atomically', () => {
  const base = {
    metaData: { timeStamp: '20260602_044843' },
    liveData: {
      plays: {
        allPlays: [{
          about: { atBatIndex: 0, endTime: '2026-06-02T04:48:40.000Z' },
          result: { awayScore: 1, homeScore: 2, description: 'Initial call' },
          playEvents: [{ index: 0, details: { description: 'Called Strike' } }],
        }],
      },
    },
    extra: { 'a/b': { 'c~d': 1 }, scratch: 'temp' },
  };
  const snapshotBefore = JSON.stringify(base);
  const patch = [{
    diff: [
      { op: 'test', path: '/metaData/timeStamp', value: '20260602_044843' },
      { op: 'replace', path: '/metaData/timeStamp', value: '20260602_044852' },
      { op: 'replace', path: '/liveData/plays/allPlays/0/result/description', value: 'Updated call' },
      { op: 'add', path: '/liveData/plays/allPlays/0/playEvents/-', value: { index: 1, details: { description: 'Ball' } } },
      { op: 'copy', from: '/liveData/plays/allPlays/0/result/homeScore', path: '/liveData/plays/allPlays/0/result/awayScore' },
      { op: 'move', from: '/extra/scratch', path: '/extra/moved' },
      { op: 'replace', path: '/extra/a~1b/c~0d', value: 42 },
      { op: 'remove', path: '/liveData/plays/allPlays/0/playEvents/0' },
    ],
  }];
  const res = MLBAPI.applyDiffPatch(base, patch);
  assert.equal(res.fullReplace, false);
  assert.equal(res.opsApplied, 8);
  assert.equal(res.feed.metaData.timeStamp, '20260602_044852');
  assert.equal(res.feed.liveData.plays.allPlays[0].result.description, 'Updated call');
  assert.equal(res.feed.liveData.plays.allPlays[0].result.awayScore, 2);
  assert.equal(res.feed.liveData.plays.allPlays[0].playEvents.length, 1);
  assert.equal(res.feed.liveData.plays.allPlays[0].playEvents[0].index, 1);
  assert.equal(res.feed.extra.moved, 'temp');
  assert.equal('scratch' in res.feed.extra, false);
  assert.equal(res.feed.extra['a/b']['c~d'], 42);
  assert.equal(JSON.stringify(base), snapshotBefore, 'base feed must never be mutated');
});

check('applyDiffPatch treats empty [{"diff":[]}] as a zero-op match (verified on game 823088)', () => {
  const base = { gameData: {}, liveData: {}, metaData: { timeStamp: '20260910_224035' } };
  const res = MLBAPI.applyDiffPatch(base, [{ diff: [] }]);
  assert.equal(res.opsApplied, 0);
  assert.equal(res.fullReplace, false);
  assert.equal(res.feed, base);
});

check('applyDiffPatch passes through full-feed replacement objects when timecode expires', () => {
  const base = { gameData: { v: 1 }, liveData: { v: 1 } };
  const full = { gameData: { v: 2 }, liveData: { v: 2 }, metaData: { timeStamp: '20260910_224105' } };
  const res = MLBAPI.applyDiffPatch(base, full);
  assert.equal(res.fullReplace, true);
  assert.equal(res.feed.gameData.v, 2);
});

check('applyDiffPatch rolls back cleanly on failed test op and rejects unsafe pointer segments', () => {
  const base = { metaData: { timeStamp: '20260602_044843' } };
  assert.throws(() => MLBAPI.applyDiffPatch(base, [{
    diff: [
      { op: 'replace', path: '/metaData/timeStamp', value: 'changed' },
      { op: 'test', path: '/metaData/timeStamp', value: 'wrong' },
    ],
  }]));
  assert.equal(base.metaData.timeStamp, '20260602_044843', 'failed patch must leave base intact');
  assert.throws(() => MLBAPI.applyDiffPatch(base, [{
    diff: [{ op: 'add', path: '/__proto__/polluted', value: true }],
  }]), /Unsafe JSON Pointer/);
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

await checkAsync('getPlayerStats requests team,id (multi-team MLB total vs club splits) and omits duplicate avg', async () => {
  requestedUrls.length = 0;
  await MLBAPI.getPlayerStats(622608, 'pitching', 2026, 'season,statSplits,gameLog', 'vl,vr');
  assert.equal(requestedUrls.length, 1);
  const url = new URL(requestedUrls[0]);
  const leaves = (url.searchParams.get('fields') || '').split(',');
  assert.ok(leaves.includes('team'), 'team leaf required for multi-team players');
  assert.ok(leaves.includes('id'), 'id leaf required for split.team.id');
  assert.equal(leaves.filter((l) => l === 'avg').length, 1, 'avg must not be duplicated');
});

check('UI.parseTimecode, formatUtcIsoSeconds, and feedUrl(gamePk, timecode) handle official values', () => {
  assert.equal(UI.parseTimecode('20260910_224035'), '2026-09-10T22:40:35Z');
  assert.equal(UI.parseTimecode('not-a-timecode'), '');
  assert.equal(UI.formatUtcIsoSeconds('2026-09-10T22:40:35.578Z'), '2026-09-10T22:40:35Z');
  assert.equal(
    UI.feedUrl(823088, '20260910_224035'),
    'https://statsapi.mlb.com/api/v1.1/game/823088/feed/live?timecode=20260910_224035'
  );
});

console.log('\ndiff-patch-test: ' + passed + ' checks passed');
