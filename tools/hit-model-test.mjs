/* Deterministic, network-free checks for the two-sided hit model
 * (assets/js/props.js). Run: node tools/hit-model-test.mjs */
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
loadScripts(ctx, ['assets/js/ui.js', 'assets/js/api.js', 'assets/js/props.js']);
const Props = ctx.Props;

const avgBatter = { rate: 0.275, atBats: 520 };
const avgPitcher = { rate: 0.245, atBats: 600 };

check('league anchor is .245 and the count table is complete', () => {
  assert.equal(Props.LEAGUE, 0.245);
  const keys = Object.keys(Props.COUNT_FACTORS);
  assert.equal(keys.length, 12);
  assert.equal(Props.COUNT_FACTORS['3-1'] > Props.COUNT_FACTORS['0-0'], true);
  assert.equal(Props.COUNT_FACTORS['0-2'] < Props.COUNT_FACTORS['0-0'], true);
});

check('log5 pushes equal above-league inputs above the league rate', () => {
  const p = Props.log5(0.30, 0.30, Props.LEAGUE);
  assert.ok(p > 0.30 && p < 0.40, 'expected 0.30–0.40, got ' + p);
  const mid = Props.log5(Props.LEAGUE, Props.LEAGUE, Props.LEAGUE);
  assert.ok(Math.abs(mid - Props.LEAGUE) < 1e-9, 'league vs league must return the league rate');
});

check('realistic matchup lands in the documented 22–30% band', () => {
  const f = Props.compute({ batter: avgBatter, pitcher: avgPitcher });
  assert.ok(f.perPA >= 0.22 && f.perPA <= 0.30, 'got ' + f.perPA.toFixed(3));
  assert.ok(['Elite matchup', 'Favorable', 'Neutral', 'Tough', "Pitcher's edge"].indexOf(f.tier) >= 0);
});

check('per-PA output never leaves the clamp band', () => {
  const stacked = Props.compute({
    batter: { rate: 0.520, atBats: 500 },
    pitcher: { rate: 0.060, atBats: 500 },
    count: { balls: 3, strikes: 0 },
  });
  assert.ok(stacked.perPA <= 0.78 && stacked.perPA >= 0.10, 'stacked case out of band: ' + stacked.perPA);
  const weak = Props.compute({
    batter: { rate: 0.120, atBats: 300 },
    pitcher: { rate: 0.400, atBats: 500 },
    count: { balls: 0, strikes: 2 },
  });
  assert.ok(weak.perPA >= 0.10, 'weak case below band: ' + weak.perPA);
});

check('hitter-friendly inputs beat pitcher-friendly inputs', () => {
  const good = Props.compute({
    batter: { rate: 0.320, atBats: 550 },
    pitcher: { rate: 0.280, atBats: 600 },
  });
  const bad = Props.compute({
    batter: { rate: 0.190, atBats: 550 },
    pitcher: { rate: 0.190, atBats: 600 },
  });
  assert.ok(good.perPA > bad.perPA, 'strong spot must outrank weak spot');
});

check('a two-strike count lowers the per-PA estimate', () => {
  const neutral = Props.compute({ batter: avgBatter, pitcher: avgPitcher, count: { balls: 0, strikes: 0 } });
  const twoStrike = Props.compute({ batter: avgBatter, pitcher: avgPitcher, count: { balls: 0, strikes: 2 } });
  assert.ok(twoStrike.perPA < neutral.perPA, '0-2 must be below 0-0');
  const hitterCount = Props.compute({ batter: avgBatter, pitcher: avgPitcher, count: { balls: 3, strikes: 1 } });
  assert.ok(hitterCount.perPA > neutral.perPA, '3-1 must be above 0-0');
});

check('≥1-hit projection uses remaining plate appearances', () => {
  const f = Props.compute({ batter: avgBatter, pitcher: avgPitcher, remainingPAs: 4 });
  const expected = 1 - Math.pow(1 - f.perPA, 4);
  assert.ok(Math.abs(f.atLeastOne - expected) < 1e-9);
  assert.ok(f.atLeastOne > f.perPA);
  const final = Props.compute({ batter: avgBatter, pitcher: avgPitcher, remainingPAs: 0 });
  assert.equal(final.atLeastOne, 0);
});

check('missing inputs fall back to the league anchor and say so', () => {
  const f = Props.compute({});
  assert.equal(f.notes.length, 3, 'two season fallbacks + the no-platoon note');
  assert.match(f.notes[0], /Batter season input missing/);
  assert.match(f.notes[1], /Pitcher season input missing/);
  assert.ok(Math.abs(f.perPA - Props.LEAGUE) < 0.02, 'fallback must sit near .245, got ' + f.perPA);
  assert.equal(f.drivers.length >= 2, true);
});

check('platoon split moves the estimate in the right direction', () => {
  const base = Props.compute({ batter: avgBatter, pitcher: avgPitcher });
  const withSplit = Props.compute({
    batter: { ...avgBatter, platoon: { rate: 0.340, atBats: 200 } },
    pitcher: avgPitcher,
  });
  assert.ok(withSplit.perPA > base.perPA, 'a strong platoon split must raise the estimate');
});

check('season rate extraction reads the verified stats shape', () => {
  const payload = {
    stats: [{
      type: { displayName: 'season' },
      group: { displayName: 'hitting' },
      splits: [{ season: '2026', stat: { hits: 144, atBats: 523, avg: '.275', ops: '.889' } }],
    }, {
      type: { displayName: 'statSplits' },
      splits: [
        { season: '2026', stat: { hits: 49, atBats: 179 }, split: { code: 'vl', description: 'vs Left' } },
        { season: '2026', stat: { hits: 95, atBats: 344 }, split: { code: 'vr', description: 'vs Right' } },
      ],
    }],
  };
  const season = Props.seasonRateFromSplits(payload, 'hitting');
  assert.ok(Math.abs(season.rate - 144 / 523) < 1e-9);
  assert.equal(season.atBats, 523);
  const vl = Props.platoonFromSplits(payload, 'vl');
  assert.equal(vl.atBats, 179);
});

check('game-log form ignores the modeled game even from an ISO gameDate', () => {
  // The feed exposes gameDate as "2026-06-01T23:40:00Z", which is
  // lexicographically greater than the bare log date "2026-06-01" it prefixes
  // — a full-string comparison would leak the modeled game's own result.
  const payload = {
    stats: [{
      type: { displayName: 'gameLog' },
      splits: [
        { date: '2026-05-30', stat: { hits: 2, atBats: 4 } },
        { date: '2026-05-31', stat: { hits: 1, atBats: 4 } },
        { date: '2026-06-01', stat: { hits: 4, atBats: 4 } },
      ],
    }],
  };
  const form = Props.formFromGameLog(payload, '2026-06-01T23:40:00Z', 8);
  assert.equal(form.atBats, 8, 'the modeled game must be excluded');
  assert.ok(Math.abs(form.rate - 3 / 8) < 1e-9);
});

check('game-log form ignores the modeled game itself', () => {
  const payload = {
    stats: [{
      type: { displayName: 'gameLog' },
      splits: [
        { date: '2026-05-30', stat: { hits: 2, atBats: 4 } },
        { date: '2026-05-31', stat: { hits: 1, atBats: 4 } },
        { date: '2026-06-01', stat: { hits: 4, atBats: 4 } },
      ],
    }],
  };
  const form = Props.formFromGameLog(payload, '2026-06-01', 8);
  assert.equal(form.atBats, 8, 'the 2026-06-01 game must be excluded');
  assert.ok(Math.abs(form.rate - 3 / 8) < 1e-9);
});

check('remaining-PA estimate is zero for a Final game', () => {
  const feed = readFixture('feed-824027.json');
  assert.equal(Props.estimateRemainingPAs(feed), 0);
});

/* --------------------------------------------------------------------------
 * Multi-club / multi-season rows. The StatsAPI returns one splits[] row PER
 * TEAM once a player has appeared for more than one club, and — for
 * stats=season — one league-wide total row with no `team`. `stats=vsPlayer`
 * returns one row per season plus a `vsPlayerTotal` career row. Reading
 * splits[0] therefore used a partial-season (or single-season) line.
 * Fixtures are trimmed verbatim copies of the official responses
 * (statsapi.mlb.com, fetched 2026-11-22).
 * ------------------------------------------------------------------------ */

check('season rate uses the official total row for a two-club pitcher', () => {
  const payload = readFixture('stats-622608-season.json');
  const season = Props.seasonRateFromSplits(payload, 'pitching');
  assert.equal(season.hits, 73, 'official MLB total hits (not the 51-hit Colorado row)');
  assert.equal(season.atBats, 280, 'official MLB total at-bats (not the 199-AB Colorado row)');
  assert.ok(Math.abs(season.rate - 73 / 280) < 1e-12);
  assert.equal(season.splitsUsed, 1, 'the API total row needs no summing');
});

check('season rate sums club rows when the total row is absent', () => {
  const payload = readFixture('stats-622608-season.json');
  payload.stats[0].splits = payload.stats[0].splits.filter((s) => s.team);
  const season = Props.seasonRateFromSplits(payload, 'pitching');
  assert.equal(season.hits, 51 + 22);
  assert.equal(season.atBats, 199 + 81);
  assert.equal(season.splitsUsed, 2);
});

check('season rate for a single-club player is unchanged', () => {
  const season = Props.seasonRateFromSplits(readFixture('stats-660271-season.json'), 'hitting');
  assert.equal(season.hits, 144);
  assert.equal(season.atBats, 523);
  assert.ok(Math.abs(season.rate - 144 / 523) < 1e-12);
});

check('platoon split uses the official total row per split code', () => {
  const payload = readFixture('stats-622608-platoon.json');
  const vl = Props.platoonFromSplits(payload, 'vl');
  const vr = Props.platoonFromSplits(payload, 'vr');
  assert.equal(vl.atBats, 131, 'vs Left total (not the 31-AB Milwaukee row)');
  assert.equal(vl.rate, 33 / 131);
  assert.equal(vr.atBats, 149, 'vs Right total (not the 50-AB Milwaukee row)');
  assert.equal(vr.rate, 40 / 149);
});

check('platoon split sums club rows when no total row exists', () => {
  const payload = readFixture('stats-622608-platoon.json');
  payload.stats[0].splits = payload.stats[0].splits.filter((s) => s.team);
  const vl = Props.platoonFromSplits(payload, 'vl');
  assert.equal(vl.atBats, 31 + 100);
  assert.equal(vl.rate, 33 / 131);
  assert.equal(vl.splitsUsed, 2);
});

check('platoon split never mixes the two split codes', () => {
  const payload = readFixture('stats-622608-platoon.json');
  const onlyLeft = { stats: [{ type: { displayName: 'statSplits' }, splits: payload.stats[0].splits.filter((s) => s.split.code === 'vl') }] };
  assert.equal(Props.platoonFromSplits(onlyLeft, 'vr'), null, 'no vs-Right rows means no vs-Right rate');
});

check('head-to-head uses the career vsPlayerTotal row, not one season', () => {
  const h2h = Props.careerVsPitcher(readFixture('stats-660271-vsplayer.json'));
  assert.equal(h2h.atBats, 6, 'career at-bats, not the 2-AB 2018 row');
  assert.ok(Math.abs(h2h.rate - 2 / 6) < 1e-12);
});

check('head-to-head sums season rows when vsPlayerTotal is absent', () => {
  const payload = readFixture('stats-660271-vsplayer.json');
  payload.stats = payload.stats.filter((b) => b.type.displayName !== 'vsPlayerTotal');
  const h2h = Props.careerVsPitcher(payload);
  assert.equal(h2h.atBats, 2 + 1 + 1 + 2);
  assert.equal(h2h.seasons, 4);
  assert.ok(Math.abs(h2h.rate - 2 / 6) < 1e-12);
});

check('head-to-head returns nothing when the payload has no rows', () => {
  assert.equal(Props.careerVsPitcher(null), null);
  assert.equal(Props.careerVsPitcher({ stats: [] }), null);
});

check('head-to-head selection is independent of the type order in the payload', () => {
  // Sampled 2026-11-22 (statsapi.mlb.com/api/v1/people/592450/stats?stats=vsPlayer
  // &group=hitting&opposingPlayerId=621111&season=2024): the API listed
  // vsPlayerTotal first; the earlier reader took whichever type came last, so
  // a response-order change would have silently swapped career for season.
  const payload = readFixture('stats-660271-vsplayer.json');
  const a = Props.careerVsPitcher(payload);
  const flipped = { stats: payload.stats.slice().reverse() };
  const b = Props.careerVsPitcher(flipped);
  assert.deepEqual(a, b);
});

check('estimateRemainingPAs reads liveData.linescore.scheduledInnings (7-inning doubleheader)', () => {
  const sevenInn = {
    gameData: { game: {}, status: { abstractGameState: 'Live' } },
    liveData: { linescore: { currentInning: 6, scheduledInnings: 7 } },
  };
  const nineInn = {
    gameData: { game: {}, status: { abstractGameState: 'Live' } },
    liveData: { linescore: { currentInning: 6, scheduledInnings: 9 } },
  };
  assert.equal(Props.estimateRemainingPAs(sevenInn), 1);
  assert.equal(Props.estimateRemainingPAs(nineInn), 2);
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

await checkAsync('buildForecast reads gameData.datetime.officialDate when gameData.gameDate is absent', async () => {
  const srcFeed = {
    gameData: {
      game: { pk: 824027, season: '2026' },
      datetime: { officialDate: '2026-06-01', dateTime: '2026-06-02T01:38:00Z' },
      status: { abstractGameState: 'Live' },
    },
    liveData: {
      linescore: { currentInning: 1, scheduledInnings: 9 },
      plays: {
        allPlays: [],
        currentPlay: {
          count: { balls: 0, strikes: 0, outs: 0 },
          matchup: {
            batter: { id: 100, fullName: 'Test Batter' },
            pitcher: { id: 200, fullName: 'Test Pitcher' },
            batSide: { code: 'R' },
            pitchHand: { code: 'R' },
          },
        },
      },
    },
  };
  const savedGet = ctx.MLBAPI.getPlayerStats;
  const savedVs = ctx.MLBAPI.getVsPlayer;
  const priorOnly = [
    { date: '2026-05-30', stat: { atBats: 4, hits: 1 } },
    { date: '2026-05-29', stat: { atBats: 4, hits: 1 } },
    { date: '2026-05-28', stat: { atBats: 4, hits: 1 } },
  ];
  const withSameDay = [{ date: '2026-06-01', stat: { atBats: 20, hits: 20 } }, ...priorOnly];
  ctx.MLBAPI.getVsPlayer = async () => ({ stats: [] });
  try {
    ctx.MLBAPI.getPlayerStats = async () => ({
      stats: [{ type: { displayName: 'gameLog' }, splits: withSameDay }],
    });
    const fWith = await Props.buildForecast(srcFeed);
    ctx.MLBAPI.getPlayerStats = async () => ({
      stats: [{ type: { displayName: 'gameLog' }, splits: priorOnly }],
    });
    const fPrior = await Props.buildForecast(srcFeed);
    assert.equal(fWith.perPA, fPrior.perPA, 'same-day modeled game must be excluded via gameData.datetime.officialDate');
  } finally {
    ctx.MLBAPI.getPlayerStats = savedGet;
    ctx.MLBAPI.getVsPlayer = savedVs;
  }
});

console.log('\nhit-model-test: ' + passed + ' checks passed');
