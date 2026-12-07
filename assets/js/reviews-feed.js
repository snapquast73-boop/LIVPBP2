/* ============================================================================
 * reviews-feed.js — the all-games Replay Feed page (reviews.html).
 *
 * One scan:
 *   1. GET /api/v1/schedule  (hydrate=team,review)   → slate + manager counters
 *   2. for every game that is not Preview:
 *        GET /api/v1.1/game/{gamePk}/feed/live?fields=…
 *      (the `fields` projection keeps the per-game payload small while still
 *       carrying reviewDetails, absChallenges and the play list)
 *   3. parse reviews + pending rulings, diff play snapshots for scoring changes
 *   4. merge into the persistent feed log and re-render
 *
 * Everything shown is read from the official payload. Anything the payload does
 * not support is marked "not observed" / "pending" or surfaced as an
 * irregularity — never inferred.
 * ==========================================================================*/
(function (global) {
  'use strict';

  // Fastest safe cadence. The lean status sweep runs every 5 s and triggers an
  // immediate scan the moment a game *enters* a review — that covers the start
  // of a challenge or review. The full all-games scan then runs every 5 s while
  // any game is live, and every 3 s while a review is actually under way
  // (FAST_SCAN_MS), which is what catches the ruling itself (Stands /
  // Confirmed / Overturned, an official-scorer pending ruling or a scoring
  // change) — a resolved review leaves the review status, so the sweep has
  // nothing fresh to announce and only the full scan can see the outcome.
  // Idle (no live games) is 30 s. The game page polls a single feed every 3 s.
  // All of them respect the API's HTTP 429 quiet period (see api.js), so a
  // host that asks us to slow down stops every timer.
  var LIVE_SCAN_MS = 5000;
  var FAST_SCAN_MS = 3000;
  var IDLE_SCAN_MS = 30000;
  var STATUS_SWEEP_MS = 5000;
  // The chime itself is ~3 s; a shorter cooldown would let a second alert start
  // on top of the first and turn two events into one muddy sound.
  var SOUND_COOLDOWN_MS = 3500;

  // NOTE: the `fields` projection is leaf-name based. Naming `reviewDetails` alone
  // returns `"reviewDetails": {}` — the object arrives empty and every row collapses
  // to "Replay Review / Unknown". Request only the review children the UI uses;
  // challengeTeamId is intentionally omitted because its semantics are unverified.
  var FEED_FIELDS = [
    'liveData', 'plays', 'allPlays', 'reviewDetails', 'reviewType',
    'isOverturned', 'inProgress', 'about', 'atBatIndex', 'inning',
    'halfInning', 'startTime', 'endTime', 'result', 'event', 'eventType', 'description',
    'awayScore', 'homeScore', 'isOut', 'rbi', 'runners', 'details', 'isScoringEvent',
    'playIndex',
    'movementReason', 'matchup', 'batter', 'pitcher', 'fullName', 'id', 'playEvents',
    'count', 'balls', 'strikes', 'outs', 'pitchNumber', 'isPitch', 'gameData', 'game',
    'pk', 'season', 'gameDate', 'scheduledInnings', 'status', 'detailedState',
    'abstractGameState', 'teams', 'away', 'home', 'abbreviation', 'review', 'used',
    'remaining', 'absChallenges', 'usedSuccessful', 'usedFailed', 'linescore',
    // StatsAPI `fields` keeps only the keys it is given, at every depth:
    // `reviewDetails` alone comes back as `{}`. Its used children and the
    // pitch-event position (`playEvents[].index`) must be listed explicitly.
    // https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails
    'index', 'teamName', 'clubName', 'shortName', 'name',
  ].join(',');

  var currentDate = UI.todayStr();
  var currentTab = 'all';
  var log = null;
  var scoringLog = null;
  var scanTimer = null;
  var sweepTimer = null;
  var ticker = null;
  var countdown = 0;
  var scanning = false;
  var sweeping = false;
  var latestScan = 0;
  var latestSweep = 0;
  var lastScanMs = null;
  var soundOn = localStorage.getItem('livpbp_sound') === '1';
  var notifyOn = localStorage.getItem('livpbp_notify') === '1';
  var lastChimeAt = 0;
  var seenIds = {};
  var audioCtx = null;
  var registryReady = Promise.resolve();
  var feedIds = [];        // ids painted in the alert feed, in order
  var scoringIds = [];     // ids painted in the scoring-log table, in order
  var lastSlateSize = null;   // games on the last scanned date (null = not scanned yet)
  var lastSweepReviewKeys = null; // gamePk:statusCode set from the last sweep

  function init() {
    var params = new URLSearchParams(window.location.search);
    if (params.get('date')) currentDate = params.get('date');
    // The official status registry supplies review reasons and boundary labels;
    // the first scan waits for it so labels are right from the first render.
    registryReady = MLBAPI.getGameStatusRegistry()
      .then(function (rows) { Reviews.buildStatusMap(rows); })
      .catch(function (err) { console.warn('gameStatus registry unavailable', err); });
    log = FeedLog.loadDate(currentDate, function (merged) {
      log = merged;
      rebuildSeen();
      renderAll();
      // Subscribe to the optional server push only once we know it is there.
      if (FeedLog.isServerAvailable()) attachStream();
    });
    // Separate scoring log: loaded independently so a scoring-log failure can
    // never break the alert feed (and vice versa).
    try {
      scoringLog = (typeof ScoringLog !== 'undefined' && ScoringLog)
        ? ScoringLog.loadDate(currentDate) : null;
    } catch (err) {
      console.warn('ReplayFeed: scoring log unavailable', err);
      scoringLog = null;
    }
    rebuildSeen();
    syncDateUI();
    bindControls();
    renderAll();
    if (FeedLog.isServerAvailable()) attachStream();
    scan();
    startSweep();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stopTimers();
      else { scan(); startSweep(); }
    });
  }

  function attachStream() {
    FeedLog.subscribe(currentDate, function (incoming) {
      if (incoming.date && incoming.date !== currentDate) return;
      log = FeedLog.mergeLogs(log, incoming);
      rebuildSeen();
      renderAll();
    });
  }

  function stopTimers() {
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    if (sweepTimer) { clearTimeout(sweepTimer); sweepTimer = null; }
    if (ticker) { clearInterval(ticker); ticker = null; }
  }

  function rebuildSeen() {
    seenIds = {};
    (log.entries || []).forEach(function (row) { seenIds[row.id] = true; });
  }

  function syncDateUI() {
    var picker = document.getElementById('date-picker');
    var label = document.getElementById('date-label');
    if (picker) picker.value = currentDate;
    if (label) label.textContent = UI.formatDateLabel(currentDate);
    var url = new URL(window.location.href);
    url.searchParams.set('date', currentDate);
    try { window.history.replaceState({}, '', url.toString()); } catch (err) { /* ignore */ }
  }

  function setStatus(text) {
    var el = document.getElementById('status-line');
    if (el) el.textContent = text;
  }

  /* -------------------------------------------------------------- controls */

  function bindControls() {
    var soundBtn = document.getElementById('sound-toggle-btn');
    var notifyBtn = document.getElementById('notify-toggle-btn');
    var refreshBtn = document.getElementById('refresh-btn');

    function paintButtons() {
      if (soundBtn) soundBtn.textContent = soundOn ? '🔊 Sound On' : '🔇 Sound Off';
      if (notifyBtn) notifyBtn.textContent = notifyOn ? '🔴 Run Alerts On' : '⚪ Run Alerts Off';
      if (soundBtn) soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      if (notifyBtn) notifyBtn.setAttribute('aria-pressed', notifyOn ? 'true' : 'false');
    }
    paintButtons();

    if (soundBtn) {
      soundBtn.addEventListener('click', function () {
        soundOn = !soundOn;
        localStorage.setItem('livpbp_sound', soundOn ? '1' : '0');
        if (soundOn) chime(); // user gesture: also unlocks the audio context
        paintButtons();
      });
    }
    if (notifyBtn) {
      notifyBtn.addEventListener('click', function () {
        if (!notifyOn && typeof Notification !== 'undefined' &&
          Notification.permission === 'default') {
          Notification.requestPermission();
        }
        notifyOn = !notifyOn;
        localStorage.setItem('livpbp_notify', notifyOn ? '1' : '0');
        paintButtons();
      });
    }
    if (refreshBtn) refreshBtn.addEventListener('click', function () { scan(); });
    var exportBtn = document.getElementById('scoring-export-btn');
    var clearBtn = document.getElementById('scoring-clear-btn');
    if (exportBtn) exportBtn.addEventListener('click', exportScoringLog);
    if (clearBtn) clearBtn.addEventListener('click', clearScoringLog);
  }

  /* ---------------------------------------------------------------- sound */

  /**
   * A gentle ~3-second synthesized raindrop alert, designed to be heard all
   * day: six soft sine drops falling like rain over ~1.4 s, blooming into a
   * warm three-note chime that decays over ~1.6 s. Pure WebAudio, no asset,
   * low volume. The toggle button plays it once when turned on, so the alert
   * system can be tested without waiting for a game event.
   */
  function chime() {
    if (!soundOn) return;
    var now = Date.now();
    if (now - lastChimeAt < SOUND_COOLDOWN_MS) return;
    lastChimeAt = now;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var ctx = audioCtx;
      var start = ctx.currentTime;
      // Raindrops: soft, slightly descending sine plinks with a quick decay.
      var drops = [0, 0.22, 0.44, 0.66, 0.88, 1.1];
      drops.forEach(function (offset, i) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'sine';
        var base = 920 - i * 40;
        osc.frequency.setValueAtTime(base, start + offset);
        osc.frequency.exponentialRampToValueAtTime(base * 0.62, start + offset + 0.22);
        gain.gain.setValueAtTime(0.0001, start + offset);
        gain.gain.exponentialRampToValueAtTime(0.07, start + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start + offset);
        osc.stop(start + offset + 0.45);
      });
      // Warm chime bloom: three notes, long gentle decay (total ~3 s).
      [523.25, 659.25, 783.99].forEach(function (freq, i) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        var at = start + 1.25 + i * 0.25;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.09, at + 0.06);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 1.25);
      });
    } catch (err) {
      console.warn('ReplayFeed: chime unavailable', err);
    }
  }

  function notify(title, body) {
    if (!notifyOn) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body: body, tag: 'livpbp-run-risk' });
    } catch (err) {
      console.warn('ReplayFeed: notification failed', err);
    }
  }

  /* ------------------------------------------------------------------ scan */

  function scheduleNextScan(games) {
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    if (ticker) { clearInterval(ticker); ticker = null; }
    var live = (games || []).some(function (g) {
      return g.status && g.status.abstractGameState === 'Live';
    });
    // A review in progress is the one moment where seconds matter most: the
    // ruling is what the alert is for. Poll faster until it resolves.
    var underReview = ((log && log.entries) || []).some(function (e) {
      return e && e.inProgress === true;
    });
    var delay = !live ? IDLE_SCAN_MS : (underReview ? FAST_SCAN_MS : LIVE_SCAN_MS);
    countdown = Math.round(delay / 1000);
    paintCountdown();
    ticker = setInterval(function () {
      countdown -= 1;
      paintCountdown();
    }, 1000);
    scanTimer = setTimeout(scan, delay);
  }

  function paintCountdown() {
    var el = document.getElementById('countdown');
    if (el) el.textContent = countdown > 0 ? countdown + 's' : '';
  }

  function scan() {
    if (scanning) return;
    scanning = true;
    var request = (latestScan += 1);
    var dateAtScan = currentDate;
    var startedAt = Date.now();
    setStatus('Scanning games for reviews & challenges…');

    registryReady.then(function () {
      return MLBAPI.getSchedule(currentDate, { hydrate: 'team,review,linescore' });
    })
      .then(function (sched) {
        var dates = sched.dates || [];
        var games = dates.length ? (dates[0].games || []) : [];
        var scannable = games.filter(function (g) {
          return g.status && g.status.abstractGameState !== 'Preview';
        });
        return Promise.all(scannable.map(function (g) {
          return MLBAPI.getGameLive(g.gamePk, { fields: FEED_FIELDS })
            .catch(function () { return null; });
        })).then(function (feeds) {
          return { games: games, scannable: scannable, feeds: feeds };
        });
      })
      .then(function (result) {
        if (request !== latestScan || dateAtScan !== currentDate) return;
        lastScanMs = Date.now() - startedAt;
        process(result);
        scheduleNextScan(result.games);
      })
      .catch(function (err) {
        if (request !== latestScan) return;
        console.error(err);
        setStatus('Error scanning schedule: ' + err.message);
        scheduleNextScan([]);
      })
      .then(function () { scanning = false; });
  }

  /**
   * Lean status sweep: a few KB for the slate. When a game newly enters a
   * review status, trigger an immediate full scan instead of waiting for the
   * next 10 s tick — this is what makes detection feel instant.
   */
  function startSweep() {
    if (sweepTimer) { clearTimeout(sweepTimer); sweepTimer = null; }
    sweepTimer = setTimeout(sweepStatus, STATUS_SWEEP_MS);
  }

  function sweepStatus() {
    if (sweeping || scanning || document.hidden) { startSweep(); return; }
    sweeping = true;
    var request = (latestSweep += 1);
    var dateAtSweep = currentDate;
    MLBAPI.getScheduleStatus(currentDate).then(function (data) {
      if (request !== latestSweep || dateAtSweep !== currentDate) return;
      var dates = data.dates || [];
      var list = dates.length ? (dates[0].games || []) : [];
      var next = {};
      list.forEach(function (g) {
        var code = g.status && g.status.statusCode;
        var flagged = g.flags && g.flags.inReview === true;
        if (flagged || (code && Reviews.isReviewStatus(code))) {
          next[String(g.gamePk) + ':' + (code || '')] = true;
        }
      });
      var freshReview = false;
      if (lastSweepReviewKeys) {
        Object.keys(next).forEach(function (k) {
          if (!lastSweepReviewKeys[k]) freshReview = true;
        });
      }
      lastSweepReviewKeys = next;
      if (freshReview) scan();
    }).catch(function (err) {
      console.warn('ReplayFeed: status sweep failed', err);
    }).then(function () {
      sweeping = false;
      startSweep();
    });
  }

  function process(result) {
    lastSlateSize = result.games.length;
    var collected = [];
    var irregularities = [];
    var snapshotNext = {};
    var ripples = [];

    result.feeds.forEach(function (feed, idx) {
      if (!feed) return;
      var game = result.scannable[idx];
      var gamePk = String((feed.gameData && feed.gameData.game && feed.gameData.game.pk) ||
        (game && game.gamePk) || idx);
      var reviews = Reviews.extractGameReviews(feed);
      var pending = Reviews.extractPendingRulings(feed);
      collected = collected.concat(reviews, pending);

      // Scoring changes: diff against the previous observation.
      var snap = Reviews.snapshotPlays(feed);
      var prev = (log.snapshots && log.snapshots[gamePk]) || null;
      if (prev) {
        var diff = Reviews.diffSnapshots(prev, snap);
        collected = collected.concat(diff.changes);
        irregularities = irregularities.concat(diff.irregularities);
      }
      snapshotNext[gamePk] = snap;

      // Counter irregularities (a used counter moving backwards).
      var counters = Reviews.counterSnapshot(feed);
      var prevCounters = (log.grace && log.grace['counters:' + gamePk]) || null;
      if (prevCounters) {
        Reviews.diffCounters(prevCounters, counters).forEach(function (row) {
          row.gamePk = Number(gamePk);
          row.awayAbbr = snap.awayAbbr;
          row.homeAbbr = snap.homeAbbr;
          irregularities.push(row);
        });
      }
      log.grace = log.grace || {};
      log.grace['counters:' + gamePk] = counters;

      reviews.forEach(function (r) {
        if (r.inProgress && r.runsAtRisk > 0) ripples.push(r);
      });
    });

    // Mark observation: a review first seen while still in progress was
    // observed live (its Before-review score is real); one first seen already
    // resolved was not (page opened after the ruling). The flag is sticky via
    // FeedLog.mergeRow, so a later resolution never erases a live sighting.
    var nowMs = Date.now();
    collected.forEach(function (row) {
      if (!row || !row.id) return;
      if (row.firstSeenAt === undefined) row.firstSeenAt = nowMs;
      if (!seenIds[row.id]) {
        row.scoreBeforeObserved = row.inProgress === true;
      }
    });

    // New rows trigger the sound / notification, once per row. Every event
    // that appears in the alert feed chimes — challenges, reviews, boundary
    // calls, ABS, official-scorer pending and official scoring changes.
    // Irregularities (data-quality notes on the Flagged tab) do not chime.
    var fresh = collected.filter(function (row) {
      return row && row.id && !seenIds[row.id];
    });
    fresh.forEach(function (row) { seenIds[row.id] = true; });

    var alertable = fresh.filter(function (row) {
      return row.category !== 'irregularity';
    });
    var riskNow = fresh.filter(function (row) { return row.inProgress && row.runsAtRisk > 0; });
    if (alertable.length || riskNow.length) {
      chime();
      if (riskNow.length) {
        notify('Runs at risk', riskNow.map(function (r) {
          return r.awayAbbr + ' @ ' + r.homeAbbr + ' — ' + r.runsAtRisk + ' run(s) at risk';
        }).join('\n'));
      }
    }

    var merged = FeedLog.mergeLogs(log, {
      v: 1,
      date: currentDate,
      entries: collected,
      snapshots: {},
      irregularities: {},
    });
    merged.snapshots = snapshotNext;
    irregularities.forEach(function (row) {
      if (row && row.id) merged.irregularities[row.id] = row;
    });
    merged.savedAt = Date.now();
    log = FeedLog.saveDate(currentDate, merged);

    // Dual-write scoring entries to the separate persistent scoring log.
    // Isolated in try/catch: a scoring-log failure must never break the feed.
    try {
      if (typeof ScoringLog !== 'undefined' && ScoringLog) {
        var scoringRows = (log.entries || []).filter(function (r) {
          return ScoringLog.isScoringEntry(r);
        });
        scoringLog = ScoringLog.saveDate(currentDate, ScoringLog.mergeLogs(
          scoringLog || ScoringLog.loadDate(currentDate),
          { v: 1, date: currentDate, entries: scoringRows }
        ));
      }
    } catch (err) {
      console.warn('ReplayFeed: scoring log write failed', err);
    }

    renderAll();
    setStatus('Updated ' + new Date().toLocaleTimeString() + ' · Scanned ' +
      result.scannable.length + ' game(s)' +
      (lastScanMs !== null ? ' in ' + lastScanMs + 'ms' : '') +
      (MLBAPI.quietRemainingMs() > 0 ? ' · API asked us to slow down' : ''));
  }

  /* --------------------------------------------------------------- render */

  function allEntries() {
    var entries = (log.entries || []).slice();
    var irregular = Object.keys(log.irregularities || {}).map(function (k) {
      return log.irregularities[k];
    });
    return entries.concat(irregular.filter(function (row) {
      return row && row.category === 'irregularity';
    }));
  }

  function renderAll() {
    renderStats();
    renderTabs();
    renderActiveStrip();
    renderBanner();
    renderFeed();
    renderScoringSection();
    var pill = document.getElementById('live-dot');
    if (pill) pill.classList.toggle('stale', MLBAPI.quietRemainingMs() > 0);
  }

  function renderStats() {
    var el = document.getElementById('feed-stats');
    if (!el) return;
    var entries = allEntries().filter(function (e) { return e.category !== 'irregularity'; });
    var nonAbs = entries.filter(function (e) {
      return e.category !== 'abs' && e.category !== 'scoring_change';
    });
    var abs = entries.filter(function (e) { return e.category === 'abs'; });
    var active = entries.filter(function (e) { return e.inProgress; });
    var risk = entries.filter(function (e) { return e.runsAtRisk > 0; });
    var changes = entries.filter(function (e) { return e.category === 'scoring_change'; });
    var flagged = allEntries().filter(function (e) { return e.category === 'irregularity'; });

    var boxes = [
      ['Reviews & Challenges', nonAbs.length],
      ['ABS Challenges', abs.length],
      ['Under Review', active.length],
      ['Runs at Risk', risk.length],
      ['✏️ Scoring Changes', changes.length],
      ['Flagged', flagged.length],
    ];
    el.innerHTML = boxes.map(function (b) {
      return '<div class="stat-box"><div class="stat-val">' + b[1] + '</div>' +
        '<div class="stat-lbl">' + UI.esc(b[0]) + '</div></div>';
    }).join('');
  }

  var TABS = [
    { id: 'all', label: 'All' },
    { id: 'abs', label: 'ABS' },
    { id: 'challenge', label: 'Challenges' },
    { id: 'review', label: 'Reviews' },
    { id: 'boundary', label: 'Boundary Calls' },
    { id: 'active', label: 'Under Review' },
    { id: 'risk', label: '⚠️ Runs at Risk' },
    { id: 'scoring_change', label: '✏️ Scoring Changes' },
    { id: 'irregularity', label: 'Flagged' },
  ];

  function renderTabs() {
    var el = document.getElementById('feed-tabs');
    if (!el) return;
    el.innerHTML = TABS.map(function (t) {
      return '<button class="tab-btn' + (currentTab === t.id ? ' tab-on' : '') +
        '" data-tab="' + t.id + '">' + UI.esc(t.label) + '</button>';
    }).join('');
    Array.prototype.forEach.call(el.querySelectorAll('.tab-btn'), function (btn) {
      btn.addEventListener('click', function () {
        currentTab = btn.dataset.tab;
        renderTabs();
        renderFeed();
      });
    });
  }

  function renderActiveStrip() {
    var el = document.getElementById('active-strip');
    if (!el) return;
    var active = allEntries().filter(function (e) { return e.inProgress; });
    if (!active.length) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = '<div class="active-strip">' +
      '<div class="active-strip-head">🚨 Under review now</div>' +
      active.map(function (e) {
        return '<div class="active-row">' +
          '<strong>' + UI.esc(e.awayAbbr) + ' @ ' + UI.esc(e.homeAbbr) + '</strong> · ' +
          UI.esc(UI.inningLabel(e.inning, e.halfInning)) + ' · ' + UI.esc(e.label) +
          (e.countersSummary ? ' <span class="muted">(' + UI.esc(e.countersSummary) + ')</span>' : '') +
          ' · <a href="game.html?gamePk=' + encodeURIComponent(e.gamePk) + '">Open game →</a>' +
        '</div>';
      }).join('') + '</div>';
  }

  function renderBanner() {
    var el = document.getElementById('banner');
    if (!el) return;
    var atRisk = allEntries().filter(function (e) {
      return e.inProgress && e.runsAtRisk > 0;
    });
    if (!atRisk.length) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = '<div class="banner-box">⚠️ <strong>Runs at risk:</strong> ' +
      atRisk.map(function (e) {
        var bits = [e.awayAbbr + ' @ ' + e.homeAbbr + ' — ' + e.runsAtRisk + ' run(s)'];
        if (e.possibleAfter) {
          bits.push('call stands ' + fmtScore(e.scoreActual) + ', possible ' + fmtScore(e.possibleAfter));
        }
        return UI.esc(bits.join(' · '));
      }).join(' | ') + '</div>';
  }

  function fmtScore(score) {
    if (!score || (score.away === null && score.home === null)) return '—';
    return (score.away === null ? '—' : score.away) + '–' + (score.home === null ? '—' : score.home);
  }

  function matchesTab(e) {
    if (currentTab === 'all') {
      // Uploaded README, verbatim: "**All** (every category except ABS pitch
      // challenges …)"; ABS has its own tab and its own counter. Session 9a7095ef
      // flagged PR #27 for deviating from that text — the deviation was reverted,
      // see COORDINATION.md. Data-quality notes stay on the "Flagged" tab.
      return e.category !== 'abs' && e.category !== 'irregularity';
    }
    if (currentTab === 'active') return e.inProgress === true;
    if (currentTab === 'risk') return e.runsAtRisk > 0;
    if (currentTab === 'irregularity') return e.category === 'irregularity';
    return e.category === currentTab;
  }

  function trackerHtml(e) {
    if (e.category === 'scoring_change') {
      return '<div class="tracker">' +
        '<div class="tracker-row"><span class="stat-lbl">Initial call</span><span>' +
          UI.esc(e.from && e.from.event) + '</span></div>' +
        '<div class="tracker-row"><span class="stat-lbl">Final ruling</span><span>' +
          UI.esc(e.to && e.to.event) + '</span></div>' +
        '<div class="tracker-row"><span class="stat-lbl">Score after play</span><span>' +
          UI.esc(fmtScore(e.scoreActual)) + '</span></div>' +
        '</div>';
    }
    if (e.category === 'irregularity') {
      return '<div class="tracker"><div class="tracker-row">' + UI.esc(e.detail || '') + '</div></div>';
    }
    // "Before review" is shown only when the call-on-field score was observed
    // live (first seen while the review was still in progress). A page opened
    // after the ruling never shows an unobserved score — the row is omitted
    // entirely, not zero-filled or guessed.
    var rows = [];
    if (e.scoreBeforeObserved === true) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Before review</span><span>' +
        UI.esc(fmtScore(e.scoreBefore)) + '</span></div>');
    }
    if (e.possibleAfter) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Possible after</span><span>' +
        UI.esc(fmtScore(e.possibleAfter)) + ' <span class="muted">(if the reviewed run(s) come off)</span></span></div>');
    } else if (e.runsAtRisk) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Possible after</span>' +
        '<span class="muted">score impact pending</span></div>');
    }
    if (e.scoreActual && (e.scoreActual.away !== null || e.scoreActual.home !== null)) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Actual after</span><span>' +
        UI.esc(fmtScore(e.scoreActual)) + ' <span class="muted">(official score after the reviewed play)</span></span></div>');
    }
    return '<div class="tracker">' + rows.join('') + '</div>';
  }

  function entryHtml(e) {
    // Human-readable context only — no raw payload dumps (no reviewType codes,
    // no inProgress/isOverturned booleans, no challengeTeamId). The outcome
    // pill already carries the human outcome; the description carries the
    // official wording.
    var bits = [];
    if (e.challengerAbbr) {
      bits.push(e.challengerAbbr + ' ' + (e.category === 'abs' ? 'ABS challenge' : 'challenge'));
    }
    if (e.pitchNumber) bits.push('pitch ' + e.pitchNumber + (e.pitchCountBefore ? ' (' + e.pitchCountBefore + ' before)' : ''));
    if (e.countAfter) bits.push('count after ' + e.countAfter.balls + '-' + e.countAfter.strikes);
    if (e.outs !== null && e.outs !== undefined) bits.push(e.outs + ' out' + (e.outs === 1 ? '' : 's'));
    if (e.batter && e.batter.name) bits.push(e.batter.name + ' vs ' + (e.pitcher && e.pitcher.name ? e.pitcher.name : ''));
    var eventTime = e.eventTimestamp || e.timestamp;
    var sourceUrl = UI.feedUrl ? UI.feedUrl(e.gamePk) : '';

    return '<article class="feed-card' + (e.runsAtRisk > 0 ? ' risk' : '') +
      (e.category === 'irregularity' ? ' flagged' : '') + '">' +
      '<div class="feed-card-head">' +
        '<div><strong>' + (e.awayAbbr && e.homeAbbr
          ? UI.esc(e.awayAbbr) + ' @ ' + UI.esc(e.homeAbbr)
          : 'Game ' + UI.esc(e.gamePk === undefined || e.gamePk === null ? '?' : e.gamePk)) + '</strong>' +
          '<span class="muted"> · ' + UI.esc(UI.inningLabel(e.inning, e.halfInning)) + ' · ' +
          UI.esc(e.label || '') +
          (eventTime ? ' · ' + UI.esc(UI.formatTimestamp(eventTime)) : '') + '</span></div>' +
        '<div>' + (e.runsAtRisk > 0
          ? '<span class="pill pill-risk">⚠️ ' + e.runsAtRisk + ' run(s) at risk</span> ' : '') +
          '<span class="pill ' + (e.inProgress ? 'pill-review' : 'pill-final') + '">' +
          UI.esc(e.outcome || e.label || '') + '</span></div>' +
      '</div>' +
      '<div>' + UI.esc(e.description || e.reason || '') + '</div>' +
      (bits.length ? '<div class="muted small">' + UI.esc(bits.join(' · ')) + '</div>' : '') +
      trackerHtml(e) +
      (e.counterLine ? '<div class="counter-line">' + UI.esc(e.counterLine) + '</div>' : '') +
      (e.countersSummary ? '<div class="muted small">' + UI.esc(e.countersSummary) + '</div>' : '') +
      (e.note ? '<div class="muted small">' + UI.esc(e.note) + '</div>' : '') +
      (e.gamePk ? '<div class="muted small"><a href="game.html?gamePk=' +
        encodeURIComponent(e.gamePk) + '">Open Game →</a>' +
        (sourceUrl ? ' · <a href="' + UI.esc(sourceUrl) + '" target="_blank" rel="noopener">MLB feed</a>' : '') +
        '</div>' : '') +
    '</article>';
  }

  function renderFeed() {
    var el = document.getElementById('feed-list');
    if (!el) return;
    // Strict event-time order, most recent first, with stable tie-breakers —
    // a row's position never changes when a later poll updates its outcome.
    var rows = allEntries().filter(matchesTab).sort(FeedLog.compareEntriesNewestFirst);
    if (!rows.length) {
      // An off-day (or the off-season) is not a filter miss: say so, the way
      // the reference build does, instead of implying that tracking failed.
      el.innerHTML = lastSlateSize === 0
        ? '<div class="empty-state">No games scheduled for ' + UI.esc(UI.formatDateLabel(currentDate)) +
          ' — nothing to track today.</div>'
        : '<div class="empty-state">No matching review events for this date/filter.</div>';
      return;
    }
    // Repaint only when the row ORDER changed: a poll that adds nothing new must
    // not disturb a reader's scroll position or text selection.
    if (FeedLog.orderChanged(feedIds, rows)) {
      feedIds = rows.map(function (r) { return String(r.id); });
      el.innerHTML = rows.map(entryHtml).join('');
    }
  }

  /* ------------------------------------------- scoring log (separate) */

  function scoringRows() {
    try {
      if (typeof ScoringLog !== 'undefined' && ScoringLog && scoringLog) {
        return (scoringLog.entries || []).slice().sort(ScoringLog.compareNewestFirst);
      }
    } catch (err) { /* fall through to feed-log rows */ }
    return (log.entries || []).filter(function (r) {
      return r && (r.category === 'os_pending' || r.category === 'scoring_change');
    }).sort(FeedLog.compareEntriesNewestFirst);
  }

  function scoringRowHtml(e) {
    var eventTime = e.eventTimestamp || e.timestamp;
    var matchup = '';
    if (e.category === 'scoring_change') {
      matchup = (e.batter || '') + (e.pitcher ? ' vs ' + e.pitcher : '');
    } else if (e.batter && e.batter.name) {
      matchup = e.batter.name + ' vs ' + (e.pitcher && e.pitcher.name ? e.pitcher.name : '');
    }
    var initial = e.category === 'scoring_change'
      ? ((e.from && e.from.event) || '')
      : (e.reason || e.label || '');
    var final = e.category === 'scoring_change'
      ? ((e.to && e.to.event) || '')
      : 'Pending';
    var sourceUrl = UI.feedUrl ? UI.feedUrl(e.gamePk) : '';
    return '<tr>' +
      '<td>' + UI.esc(UI.formatTimestamp(eventTime)) + '</td>' +
      '<td>' + UI.esc((e.awayAbbr || '') + ' @ ' + (e.homeAbbr || '')) + '</td>' +
      '<td>' + UI.esc(UI.inningLabel(e.inning, e.halfInning)) + '</td>' +
      '<td>' + UI.esc(matchup) + '</td>' +
      '<td>' + UI.esc(e.category === 'os_pending' ? 'Pending' : 'Change') + '</td>' +
      '<td>' + UI.esc(initial) + '</td>' +
      '<td>' + UI.esc(final) + '</td>' +
      '<td>' + UI.esc(fmtScore(e.scoreActual)) + '</td>' +
      '<td>' + (sourceUrl
        ? '<a href="' + UI.esc(sourceUrl) + '" target="_blank" rel="noopener">MLB feed</a>'
        : '') + '</td>' +
    '</tr>';
  }

  function renderScoringSection() {
    var el = document.getElementById('scoring-log-body');
    var countEl = document.getElementById('scoring-log-count');
    if (!el) return;
    var rows = scoringRows();
    if (countEl) countEl.textContent = String(rows.length);
    if (!rows.length) {
      if (scoringIds.length) {
        scoringIds = [];
        el.innerHTML = '<tr><td colspan="9" class="muted">No official-scorer pending rulings or scoring changes observed for this date yet.</td></tr>';
      }
      return;
    }
    if (FeedLog.orderChanged(scoringIds, rows)) {
      scoringIds = rows.map(function (r) { return String(r.id); });
      el.innerHTML = rows.map(scoringRowHtml).join('');
    }
  }

  function exportScoringLog() {
    try {
      var rows = scoringRows();
      var blob = new Blob([JSON.stringify({
        v: 1, date: currentDate, exportedAt: new Date().toISOString(), entries: rows,
      }, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'scoring-log-' + currentDate + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (err) {
      console.warn('ReplayFeed: scoring export failed', err);
    }
  }

  function clearScoringLog() {
    try {
      if (typeof ScoringLog !== 'undefined' && ScoringLog) {
        scoringLog = ScoringLog.saveDate(currentDate, { v: 1, date: currentDate, entries: [] });
      }
      renderScoringSection();
    } catch (err) {
      console.warn('ReplayFeed: scoring clear failed', err);
    }
  }

  /* ------------------------------------------------------------ date nav */

  function goToDate(next) {
    currentDate = next;
    feedIds = [];
    scoringIds = [];
    lastSlateSize = null;
    lastSweepReviewKeys = null;
    log = FeedLog.loadDate(currentDate, function (merged) {
      log = merged;
      rebuildSeen();
      renderAll();
    });
    try {
      scoringLog = (typeof ScoringLog !== 'undefined' && ScoringLog)
        ? ScoringLog.loadDate(currentDate) : null;
    } catch (err) {
      scoringLog = null;
    }
    rebuildSeen();
    syncDateUI();
    renderAll();
    scan();
  }

  function prevDay() { goToDate(UI.shiftDate(currentDate, -1)); }
  function nextDay() { goToDate(UI.shiftDate(currentDate, 1)); }
  function today() { goToDate(UI.todayStr()); }
  function pickDate() {
    var picker = document.getElementById('date-picker');
    if (picker && picker.value) goToDate(picker.value);
  }

  global.ReplayFeed = {
    prevDay: prevDay,
    nextDay: nextDay,
    today: today,
    pickDate: pickDate,
    chime: chime,
    exportScoringLog: exportScoringLog,
    clearScoringLog: clearScoringLog,
  };
  document.addEventListener('DOMContentLoaded', init);
})(window);
