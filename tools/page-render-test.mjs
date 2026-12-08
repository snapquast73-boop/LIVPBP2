/* End-to-end render checks for the three pages, run in jsdom against the
 * synthetic fixtures in tools/fixtures/. No network access is used or needed.
 *
 *   node tools/page-render-test.mjs
 *
 * Each page is loaded exactly as GitHub Pages serves it (same <script> order,
 * no bundler), with `fetch` stubbed to the recorded StatsAPI shapes. The test
 * fails on any uncaught page error, any console.error, or a missing element. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { REPO_ROOT, readFixture } from './lib/browser-env.mjs';

const schedule = readFixture('schedule-2026-06-01.json');
const gameStatus = readFixture('game-status.json');
const feed = readFixture('feed-824027.json');

let passed = 0;
const failures = [];
const openWindows = [];
// Tests that need a different game state (e.g. a Live feed, whose poll delay
// is 3 s instead of the Final fixture's 30 s) set this before rendering.
let feedOverride = null;

function jsonResponse(payload, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: () => Promise.resolve(payload),
  });
}

function feedFor(gamePk) {
  const copy = JSON.parse(JSON.stringify(feedOverride || feed));
  if (String(gamePk) !== String(feed.gamePk)) {
    copy.gameData.game.pk = Number(gamePk);
    copy.gamePk = Number(gamePk);
  }
  return copy;
}

function makeFetch(calls) {
  return (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/api/v1/schedule')) return jsonResponse(schedule);
    if (target.includes('/gameStatus')) return jsonResponse(gameStatus);
    if (target.includes('/eventTypes')) return jsonResponse([]);
    if (target.includes('/feed/live')) {
      const m = target.match(/\/game\/(\d+)\/feed\/live/);
      return jsonResponse(feedFor(m ? m[1] : feed.gamePk));
    }
    if (target.includes('/playByPlay')) return jsonResponse({ allPlays: feed.liveData.plays.allPlays });
    if (target.includes('/people/') && target.includes('stats=')) {
      const isPitching = target.includes('group=pitching');
      const season = isPitching
        ? { hits: 92, atBats: 420, era: '3.11' }
        : { hits: 144, atBats: 523, avg: '.275', ops: '.889' };
      return jsonResponse({
        stats: [
          { type: { displayName: 'season' }, group: { displayName: isPitching ? 'pitching' : 'hitting' }, splits: [{ season: '2026', stat: season }] },
          {
            type: { displayName: 'statSplits' },
            splits: [
              { season: '2026', stat: { hits: 49, atBats: 179 }, split: { code: 'vl', description: 'vs Left' } },
              { season: '2026', stat: { hits: 95, atBats: 344 }, split: { code: 'vr', description: 'vs Right' } },
            ],
          },
          { type: { displayName: 'gameLog' }, splits: [{ date: '2026-05-31', stat: { hits: 2, atBats: 4 } }] },
        ],
      });
    }
    if (target.includes('/api/feed-log')) return Promise.reject(new Error('static hosting'));
    return jsonResponse({}, 404);
  };
}

function waitFor(fn, timeoutMs) {
  const limit = Date.now() + (timeoutMs || 4000);
  return new Promise((resolve, reject) => {
    (function tick() {
      let value;
      try { value = fn(); } catch (err) { value = false; }
      if (value) return resolve(value);
      if (Date.now() > limit) return reject(new Error('timeout waiting for condition'));
      setTimeout(tick, 25);
    })();
  });
}

async function renderPage(pageFile, { query, until }) {
  const htmlPath = path.join(REPO_ROOT, pageFile);
  const html = fs.readFileSync(htmlPath, 'utf8');
  const calls = [];
  const errors = [];
  const dom = new JSDOM(html, {
    url: 'https://example.test/' + pageFile + (query || ''),
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const win = dom.window;
  openWindows.push(win);
  win.fetch = makeFetch(calls);
  win.addEventListener('error', (ev) => errors.push('window error: ' + (ev.message || ev.type)));
  const origError = win.console.error;
  win.console.error = (...args) => { errors.push('console.error: ' + args.map(String).join(' ')); };
  const scripts = Array.from(win.document.querySelectorAll('script[src]'))
    .map((s) => s.getAttribute('src'));
  for (const src of scripts) {
    const abs = path.join(REPO_ROOT, src);
    win.eval(fs.readFileSync(abs, 'utf8'));
  }
  win.document.dispatchEvent(new win.Event('DOMContentLoaded', { bubbles: true }));
  if (until) await waitFor(until(win));
  return { dom, win, calls, errors, origError };
}

async function run(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (err) {
    failures.push(name);
    console.error('FAIL ' + name + '\n     ' + err.message);
    process.exitCode = 1;
  }
}

await run('scoreboard renders every game, tabs, decisions and probables', async () => {
  const page = await renderPage('index.html', {
    query: '?date=2026-06-01',
    until: (win) => () => (win.document.getElementById('game-list').textContent || '').includes('Rockies'),
  });
  const doc = page.win.document;
  const list = doc.getElementById('game-list').textContent;
  assert.match(list, /Colorado Rockies/);
  assert.match(list, /Detroit Tigers/);
  assert.match(list, /Seattle Mariners/);
  assert.match(list, /W: Antonio Senzatela/, 'final game must show the W/L decisions');
  assert.match(list, /Probables: SEA Emerson Hancock/, 'scheduled game must show probables');
  const tabs = doc.getElementById('tabs').textContent;
  assert.match(tabs, /Live \(1\)/);
  assert.match(tabs, /Final \(1\)/);
  assert.match(tabs, /Scheduled \(1\)/);
  assert.match(doc.getElementById('banner').textContent, /Under review now/);
  assert.match(doc.getElementById('banner').textContent, /Tag play/);
  assert.equal(page.calls.filter((c) => c.includes('/schedule')).length > 0, true);
  assert.deepEqual(page.errors, [], 'page must not log errors');
  page.win.close();
});

await run('scoreboard filters by tab without losing the date', async () => {
  const page = await renderPage('index.html', {
    query: '?date=2026-06-01',
    until: (win) => () => (win.document.getElementById('game-list').textContent || '').includes('Rockies'),
  });
  const doc = page.win.document;
  const finalBtn = Array.from(doc.querySelectorAll('#tabs .tab-btn'))
    .find((b) => b.textContent.indexOf('Final') === 0);
  finalBtn.dispatchEvent(new page.win.Event('click', { bubbles: true }));
  const list = doc.getElementById('game-list').textContent;
  assert.match(list, /Angels/, 'the Final game must stay visible');
  assert.doesNotMatch(list, /Mariners/, 'Scheduled game must be filtered out');
  assert.doesNotMatch(list, /Tigers/, 'Live game must be filtered out');
  assert.match(page.win.location.search, /date=2026-06-01/);
  page.win.close();
});

await run('game page renders header, linescore, plays, box score and reviews', async () => {
  const page = await renderPage('game.html', {
    query: '?gamePk=824027',
    until: (win) => () => (win.document.getElementById('header-center').textContent || '').includes('9'),
  });
  const doc = page.win.document;
  assert.equal(doc.getElementById('header-center').querySelector('.header-score').textContent.trim(), '9 – 8');
  assert.match(doc.getElementById('header-meta').textContent, /Angel Stadium/);
  assert.match(doc.getElementById('header-decisions').textContent, /W: Antonio Senzatela/);
  assert.match(doc.getElementById('header-decisions').textContent, /L: Kirby Yates/);
  assert.match(doc.getElementById('linescore-wrap').textContent, /Linescore/);
  assert.match(doc.getElementById('linescore-wrap').textContent, /Source/);
  assert.match(doc.getElementById('plays-wrap').textContent, /Jose Siri doubles/);
  assert.match(doc.getElementById('plays-wrap').textContent, /Manager Challenge · Under Review/);
  assert.equal(doc.getElementById('reviews-tab-count').textContent, '2');
  assert.match(doc.getElementById('live-panel').textContent, /On deck/);
  assert.match(doc.getElementById('live-panel').textContent, /Adam Frazier/);
  page.win.close();
});

await run('game page box-score tab lists batting and pitching lines', async () => {
  const page = await renderPage('game.html', {
    query: '?gamePk=824027',
    until: (win) => () => (win.document.getElementById('boxscore-wrap').textContent || '').includes('Freeland'),
  });
  const doc = page.win.document;
  const box = doc.getElementById('boxscore-wrap').textContent;
  assert.match(box, /Kyle Freeland/);
  assert.match(box, /MLB feed/, 'every table row must link its official source');
  assert.equal(Array.from(doc.querySelectorAll('#boxscore-wrap a[href*="statsapi.mlb.com"]')).length > 0,
    true, 'box-score rows must carry an official source link');
  assert.match(box, /Kirby Yates/);
  assert.match(box, /Jose Siri/);
  page.win.close();
});

await run('game page keeps counters unassigned when challenger identity is unverified', async () => {
  const page = await renderPage('game.html', {
    query: '?gamePk=824027',
    until: (win) => () => (win.document.getElementById('reviews-wrap').textContent || '').includes('Manager Challenge'),
  });
  const doc = page.win.document;
  const reviews = doc.getElementById('reviews-wrap').textContent;
  assert.match(reviews, /Before review/);
  assert.match(reviews, /Possible after/);
  assert.match(reviews, /Actual after/);
  assert.doesNotMatch(reviews, /challenge(?:s)? left now/,
    'do not attach official counters to a side using undocumented challengeTeamId');
  assert.match(reviews, /Overturn rate/);
  page.win.close();
});

await run('replay feed renders rows, stats, active strip and risk banner', async () => {
  const page = await renderPage('reviews.html', {
    query: '?date=2026-06-01',
    until: (win) => () => (win.document.getElementById('feed-list').textContent || '').includes('@'),
  });
  const doc = page.win.document;
  const stats = doc.getElementById('feed-stats').textContent;
  assert.match(stats, /Reviews & Challenges/);
  assert.match(stats, /ABS Challenges/);
  assert.match(stats, /Scoring Changes/);
  assert.match(doc.getElementById('active-strip').textContent, /Under review now/);
  assert.match(doc.getElementById('banner').textContent, /Runs at risk/);
  const feedText = doc.getElementById('feed-list').textContent;
  assert.match(feedText, /COL @ LAA/);
  assert.match(feedText, /Before review/);
  assert.match(feedText, /Challenges left/);
  const storedKey = 'livpbp_feed_log_2026-06-01';
  const storedRaw = page.win.localStorage.getItem(storedKey);
  assert.ok(storedRaw, 'feed log must be persisted to localStorage');
  assert.ok(JSON.parse(storedRaw).entries.length >= 2, 'persisted log must hold the scanned rows');
  assert.deepEqual(page.errors.filter((e) => !/feed-log|static hosting/i.test(e)), [],
    'no unexpected page errors');
  page.win.close();
});

await run('replay feed tab filters isolate ABS rows', async () => {
  const page = await renderPage('reviews.html', {
    query: '?date=2026-06-01',
    until: (win) => () => (win.document.getElementById('feed-list').textContent || '').includes('@'),
  });
  const doc = page.win.document;
  // Uploaded README, verbatim: "All (every category except ABS pitch challenges)".
  // ABS rows live on the ABS tab; session 9a7095ef flagged the deviation, the
  // deviation was reverted, and this assertion keeps the documented behaviour.
  assert.doesNotMatch(doc.getElementById('feed-list').textContent, /ABS Challenge/,
    'the All tab excludes ABS rows, as the uploaded README documents');
  assert.ok(doc.querySelectorAll('#feed-list article.feed-card').length >= 1,
    'the All tab still renders the non-ABS rows');
  const absBtn = Array.from(doc.querySelectorAll('#feed-tabs .tab-btn'))
    .find((b) => b.textContent.trim() === 'ABS');
  absBtn.dispatchEvent(new page.win.Event('click', { bubbles: true }));
  assert.match(doc.getElementById('feed-list').textContent, /ABS Challenge/,
    'the ABS tab shows the ABS rows');
  page.win.close();
});

await run('game page auto-refreshes on its poll clock', async () => {
  // Regression test (session 1731ad28): startTimer used to only paint the
  // countdown — nothing ever called loadGame() again, so the "live" game
  // page loaded once and never updated. A Live feed polls every 3 s; the
  // second fetch must arrive without any user interaction.
  const liveFeed = JSON.parse(JSON.stringify(feed));
  liveFeed.gameData.status = {
    abstractGameState: 'Live', codedGameState: 'L', detailedState: 'In Progress',
    statusCode: 'IR', abstractGameCode: 'L',
  };
  feedOverride = liveFeed;
  const page = await renderPage('game.html', {
    query: '?gamePk=824027',
    until: (win) => () => (win.document.getElementById('header-center').textContent || '').includes('9'),
  });
  feedOverride = null;
  const feedCalls = () => page.calls.filter((c) => c.includes('/feed/live')).length;
  // Note: this harness dispatches DOMContentLoaded on top of jsdom's own
  // event, so init may run twice and the first render can fetch more than
  // once. What matters is that the count keeps growing on its own.
  const afterFirstRender = feedCalls();
  assert.ok(afterFirstRender >= 1, 'the first load fetches the feed');
  await waitFor(() => feedCalls() > afterFirstRender, 10000);
  assert.deepEqual(page.errors, [], 'page must not log errors while polling');
  page.win.close();
});

await run('replay feed does not repaint when a poll adds nothing new', async () => {
  // Regression: the feed polls every 3-5 s and used to rebuild its list every
  // time, so a reader's scroll position and text selection were destroyed. An
  // unchanged poll must leave the painted DOM untouched.
  const page = await renderPage('reviews.html', {
    query: '?date=2026-06-01',
    until: (win) => () => (win.document.getElementById('feed-list').textContent || '').includes('@'),
  });
  const doc = page.win.document;
  const before = Array.from(doc.querySelectorAll('#feed-list article.feed-card'));
  assert.ok(before.length >= 1, 'the feed painted at least one card');
  // Mark the painted nodes; a repaint would replace them with new elements.
  before.forEach((el, i) => { el.dataset.probe = 'painted-' + i; });
  doc.getElementById('refresh-btn').dispatchEvent(new page.win.Event('click', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const after = Array.from(doc.querySelectorAll('#feed-list article.feed-card'));
  assert.equal(JSON.stringify(after.map((el) => el.dataset.probe)),
    JSON.stringify(before.map((el) => el.dataset.probe)),
    'an unchanged poll must not rebuild the feed (same DOM nodes survive)');
  page.win.close();
});

await run('scoring.html renders persisted Official Scoring Log entries with per-row source links', async () => {
  const page = await renderPage('scoring.html', {
    query: '?date=2026-09-10',
    until: (win) => () => (win.document.getElementById('scoring-stats').textContent || '').includes('Total Logged'),
  });
  const win = page.win;
  const doc = win.document;
  win.ScoringLog.recordBatch('2026-09-10', [{
    id: '823088:19:score',
    gamePk: 823088,
    awayAbbr: 'TEX',
    homeAbbr: 'SEA',
    inning: 5,
    halfInning: 'bottom',
    atBatIndex: 19,
    batter: 'Cal Raleigh',
    pitcher: 'Nathan Eovaldi',
    category: 'scoring_change',
    wasPendingRuling: true,
    from: { event: 'Official Scorer Ruling Pending', description: 'Sharp grounder; ruling pending.' },
    to: { event: 'Field Error', description: 'Reaches on fielding error by shortstop.' },
    scoreBefore: { away: 1, home: 2 },
    scoreActual: { away: 1, home: 2 },
    eventTimestamp: '2026-09-10T21:03:15Z',
    timestamp: '2026-09-10T21:03:15Z',
  }]);
  // Re-navigate to same date to simulate refresh restore from localStorage.
  doc.getElementById('date-picker').value = '2026-09-10';
  win.ScoringPage.pickDate();
  const body = doc.getElementById('scoring-table-body').textContent;
  assert.match(body, /Cal Raleigh vs Nathan Eovaldi/);
  assert.match(body, /Sharp grounder; ruling pending\./);
  assert.match(body, /Reaches on fielding error by shortstop\./);
  assert.ok(doc.querySelector('#scoring-table-body a[href*="statsapi.mlb.com/api/v1.1/game/823088/feed/live"]'),
    'scoring table row must link its official MLB feed');
  assert.deepEqual(page.errors, [], 'scoring.html must not log errors');
  page.win.close();
});

await run('replay feed switches cleanly between Cards and Table views and offers Test Sound', async () => {
  const page = await renderPage('reviews.html', {
    query: '?date=2026-06-01',
    until: (win) => () => (win.document.getElementById('feed-list').textContent || '').includes('@'),
  });
  const doc = page.win.document;
  assert.ok(doc.getElementById('sound-test-btn'), 'Test Sound button must exist');
  doc.getElementById('view-table-btn').dispatchEvent(new page.win.Event('click', { bubbles: true }));
  assert.ok(doc.querySelector('#feed-list table'), 'Table view renders a table');
  assert.ok(doc.querySelector('#feed-list table a[href*="statsapi.mlb.com"]'), 'Table rows carry MLB feed links');
  page.win.close();
});

openWindows.forEach((win) => { try { win.close(); } catch (err) { /* ignore */ } });
console.log('\npage-render-test: ' + passed + ' pages checked, ' + failures.length + ' failed');
process.exit(failures.length ? 1 : 0);
