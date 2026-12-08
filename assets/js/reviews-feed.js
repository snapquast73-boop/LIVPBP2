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
  // Re-scan Final games for 30 minutes after they end (at most every 30 s) to
  // catch late scoring changes/rulings, then stop re-fetching settled Finals on
  // automatic live polls (initial load & manual Refresh still scan all games).
  var FINAL_GRACE_MS = 30 * 60 * 1000;
  var FINAL_RESCAN_MS = 30000;

  // NOTE: the `fields` projection is leaf-name based. Naming `reviewDetails` alone
  // returns `"reviewDetails": {}` — the object arrives empty and every row collapses
  // to "Replay Review / Unknown". Request only the review children the UI uses;
  // challengeTeamId is intentionally omitted because its semantics are unverified.
  var FEED_FIELDS = [
    'metaData', 'timeStamp',
    'liveData', 'plays', 'allPlays', 'currentPlay', 'reviewDetails', 'reviewType',
    'isOverturned', 'inProgress', 'about', 'atBatIndex', 'inning', 'isComplete',
    'halfInning', 'startTime', 'endTime', 'result', 'event', 'eventType', 'description',
    'awayScore', 'homeScore', 'isOut', 'rbi', 'runners', 'details', 'isScoringEvent',
    'playIndex',
    'movementReason', 'matchup', 'batter', 'pitcher', 'fullName', 'id', 'playEvents',
    'count', 'balls', 'strikes', 'outs', 'pitchNumber', 'isPitch', 'gameData', 'game',
    'pk', 'season', 'gameDate', 'datetime', 'dateTime', 'officialDate', 'scheduledInnings',
    'status', 'statusCode', 'reason', 'detailedState',
    'abstractGameState', 'teams', 'away', 'home', 'abbreviation', 'runs', 'review', 'used',
    'remaining', 'absChallenges', 'usedSuccessful', 'usedFailed', 'linescore',
    // StatsAPI `fields` keeps only the keys it is given, at every depth:
    // `reviewDetails` alone comes back as `{}`. Its used children and the
    // pitch-event position (`playEvents[].index`) must be listed explicitly.
    // https://statsapi.mlb.com/api/v1.1/game/824027/feed/live?fields=liveData,plays,allPlays,about,atBatIndex,reviewDetails
    'index', 'teamName', 'clubName', 'shortName', 'name',
  ].join(',');

  var currentDate = UI.todayStr();
  var currentTab = 'all';
  var viewMode = localStorage.getItem('livpbp_feed_view') === 'table' ? 'table' : 'cards';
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
  var prevStateById = {};
  var hasScannedOnce = false;
  var lastFeedHtml = '';
  var lastScoringHtml = '';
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
      if (typeof ScoringLog !== 'undefined' && ScoringLog) {
        scoringLog = ScoringLog.loadDate(currentDate, function (mergedScoring) {
          scoringLog = mergedScoring;
          renderScoringSection();
          if (ScoringLog.isServerAvailable()) {
            ScoringLog.subscribe(currentDate, function (incoming) {
              if (incoming.date && incoming.date !== currentDate) return;
              scoringLog = ScoringLog.mergeLogs(scoringLog || ScoringLog.loadDate(currentDate), incoming, { respectCleared: true });
              renderScoringSection();
            });
          }
        });
        ScoringLog.onStorageChange(function (changedDate, updatedEnv) {
          if (changedDate !== currentDate) return;
          scoringLog = updatedEnv;
          renderScoringSection();
        });
      }
    } catch (err) {
      console.warn('ReplayFeed: scoring log unavailable', err);
      scoringLog = null;
    }
    rebuildSeen();
    syncDateUI();
    bindControls();
    renderAll();
    if (FeedLog.isServerAvailable()) attachStream();
    scan({ forceAll: true });
    startSweep();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        // Keep alert monitoring running in the background while Sound or Run
        // Alerts are toggled on so all-day listening works across browser tabs.
        if (!soundOn && !notifyOn) stopTimers();
      } else {
        scan();
        startSweep();
      }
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
    prevStateById = {};
    (log.entries || []).forEach(function (row) {
      if (!row || !row.id) return;
      seenIds[row.id] = true;
      prevStateById[row.id] = {
        inProgress: row.inProgress === true,
        outcome: row.outcome || '',
        eventType: (row.to && row.to.eventType) || row.eventType || '',
      };
    });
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
    var testBtn = document.getElementById('sound-test-btn');
    var notifyBtn = document.getElementById('notify-toggle-btn');
    var refreshBtn = document.getElementById('refresh-btn');
    var cardsBtn = document.getElementById('view-cards-btn');
    var tableBtn = document.getElementById('view-table-btn');

    function paintButtons() {
      if (soundBtn) soundBtn.textContent = soundOn ? '🔊 Sound On' : '🔇 Sound Off';
      if (notifyBtn) notifyBtn.textContent = notifyOn ? '🔴 Run Alerts On' : '⚪ Run Alerts Off';
      if (soundBtn) soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      if (notifyBtn) notifyBtn.setAttribute('aria-pressed', notifyOn ? 'true' : 'false');
      if (cardsBtn) cardsBtn.classList.toggle('tab-on', viewMode === 'cards');
      if (tableBtn) tableBtn.classList.toggle('tab-on', viewMode === 'table');
    }
    paintButtons();

    if (soundBtn) {
      soundBtn.addEventListener('click', function () {
        soundOn = !soundOn;
        localStorage.setItem('livpbp_sound', soundOn ? '1' : '0');
        if (soundOn) chime({ force: true, preview: true }); // user gesture: unlock & preview
        paintButtons();
      });
    }
    if (testBtn) {
      testBtn.addEventListener('click', function () {
        chime({ force: true, preview: true });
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
    if (refreshBtn) refreshBtn.addEventListener('click', function () { scan({ forceAll: true }); });
    if (cardsBtn) {
      cardsBtn.addEventListener('click', function () {
        viewMode = 'cards';
        localStorage.setItem('livpbp_feed_view', 'cards');
        lastFeedHtml = '';
        paintButtons();
        renderFeed();
      });
    }
    if (tableBtn) {
      tableBtn.addEventListener('click', function () {
        viewMode = 'table';
        localStorage.setItem('livpbp_feed_view', 'table');
        lastFeedHtml = '';
        paintButtons();
        renderFeed();
      });
    }
    var exportBtn = document.getElementById('scoring-export-btn');
    var csvBtn = document.getElementById('scoring-csv-btn');
    var clearBtn = document.getElementById('scoring-clear-btn');
    if (exportBtn) exportBtn.addEventListener('click', exportScoringLog);
    if (csvBtn) csvBtn.addEventListener('click', exportScoringCsv);
    if (clearBtn) clearBtn.addEventListener('click', clearScoringLog);
  }

  function showSoundFeedback(text) {
    var el = document.getElementById('sound-feedback');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    setTimeout(function () {
      if (el.textContent === text) el.classList.remove('show');
    }, 3200);
  }

  /* ---------------------------------------------------------------- sound */

  /**
   * A gentle ~3-second synthesized raindrop alert, designed to be heard all
   * day: six soft sine drops falling like rain over ~1.4 s, blooming into a
   * warm three-note chime that decays over ~1.6 s. Pure WebAudio, no asset,
   * low volume. The toggle button plays it once when turned on, and the
   * dedicated Test Sound button plays it on demand (`chime({ force: true })`).
   */
  function chime(options) {
    var opts = options || {};
    var force = opts.force === true;
    if (!force && !soundOn) return;
    var now = Date.now();
    if (!force && now - lastChimeAt < SOUND_COOLDOWN_MS) return;
    lastChimeAt = now;
    if (opts.preview) showSoundFeedback('💧 Playing ~3s raindrop alert preview…');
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

  function shouldScanGame(game, nowMs, forceAll) {
    if (!game || !game.status) return false;
    var state = game.status.abstractGameState;
    if (state === 'Preview') return false;
    if (forceAll || !hasScannedOnce) return true;
    if (state !== 'Final') return true;
    // 30-minute Final grace window: re-scan at most every 30 s, then skip settled Finals.
    var gpk = String(game.gamePk);
    log.grace = log.grace || {};
    log.settled = Array.isArray(log.settled) ? log.settled : [];
    if (log.settled.indexOf(gpk) !== -1) return false;
    var key = 'final:' + gpk;
    var rec = log.grace[key];
    if (!rec || typeof rec !== 'object') {
      log.grace[key] = { firstFinalAt: nowMs, lastScannedAt: 0 };
      return true;
    }
    if (nowMs - rec.firstFinalAt >= FINAL_GRACE_MS) {
      log.settled.push(gpk);
      return false;
    }
    return (nowMs - (rec.lastScannedAt || 0)) >= FINAL_RESCAN_MS;
  }

  function scan(options) {
    var opts = options || {};
    var forceAll = opts.forceAll === true;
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
        var nowMs = Date.now();
        var scannable = games.filter(function (g) {
          return shouldScanGame(g, nowMs, forceAll);
        });
        var skippedFinals = games.filter(function (g) {
          return g.status && g.status.abstractGameState === 'Final';
        }).length - scannable.filter(function (g) {
          return g.status && g.status.abstractGameState === 'Final';
        }).length;
        return Promise.all(scannable.map(function (g) {
          return MLBAPI.getGameLive(g.gamePk, { fields: FEED_FIELDS })
            .catch(function () { return null; });
        })).then(function (feeds) {
          return {
            games: games,
            scannable: scannable,
            feeds: feeds,
            skippedFinals: Math.max(0, skippedFinals),
          };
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
   * next 5 s tick — this is what makes detection feel instant.
   */
  function startSweep() {
    if (sweepTimer) { clearTimeout(sweepTimer); sweepTimer = null; }
    sweepTimer = setTimeout(sweepStatus, STATUS_SWEEP_MS);
  }

  function sweepStatus() {
    if (sweeping || scanning || (document.hidden && !soundOn && !notifyOn)) {
      startSweep();
      return;
    }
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
    var firstScanForView = !hasScannedOnce;
    hasScannedOnce = true;
    lastSlateSize = result.games.length;
    var collected = [];
    var irregularities = [];
    var snapshotNext = Object.assign({}, (log && log.snapshots) || {});
    var ripples = [];
    var nowMs = Date.now();
    log.grace = log.grace || {};

    result.feeds.forEach(function (feed, idx) {
      if (!feed) return;
      var game = result.scannable[idx];
      var gamePk = String((feed.gameData && feed.gameData.game && feed.gameData.game.pk) ||
        (game && game.gamePk) || idx);
      var prev = (log.snapshots && log.snapshots[gamePk]) || null;
      var reviews = Reviews.extractGameReviews(feed);
      if (prev && prev.plays && typeof Reviews.attachLiveBeforeState === 'function') {
        reviews.forEach(function (r) {
          var prevPlay = prev.plays[String(r.atBatIndex)];
          if (prevPlay) Reviews.attachLiveBeforeState(r, prevPlay);
        });
      }
      var statusReview = (typeof Reviews.extractActiveStatusReview === 'function')
        ? Reviews.extractActiveStatusReview(feed, reviews)
        : null;
      if (statusReview) reviews.push(statusReview);
      var pending = Reviews.extractPendingRulings(feed);
      collected = collected.concat(reviews, pending);

      // Update Final grace-window timestamps so settled games stop re-fetching after 30 min.
      var absState = (feed.gameData && feed.gameData.status && feed.gameData.status.abstractGameState) ||
        (game && game.status && game.status.abstractGameState) || '';
      if (absState === 'Final') {
        var fKey = 'final:' + gamePk;
        var fRec = log.grace[fKey];
        if (!fRec || typeof fRec !== 'object') {
          log.grace[fKey] = { firstFinalAt: nowMs, lastScannedAt: nowMs };
        } else {
          fRec.lastScannedAt = nowMs;
        }
      }

      // Scoring changes: diff against the previous observation.
      var snap = Reviews.snapshotPlays(feed);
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
        Reviews.diffCounters(prevCounters, counters, {
          gamePk: Number(gamePk),
          awayAbbr: snap.awayAbbr,
          homeAbbr: snap.homeAbbr,
          feedTimestamp: snap.feedTimestamp,
        }).forEach(function (row) {
          irregularities.push(row);
        });
      }
      log.grace['counters:' + gamePk] = counters;

      reviews.forEach(function (r) {
        if (r.inProgress && r.runsAtRisk > 0) ripples.push(r);
      });
    });

    // Drop superseded status-only early-detection rows when official reviewDetails
    // for the same game now carry a play/pitch review in progress or resolved.
    var realGamesWithAtBat = {};
    collected.forEach(function (r) {
      if (r && r.reviewScope !== 'status' && r.category !== 'os_pending' && r.category !== 'scoring_change') {
        realGamesWithAtBat[String(r.gamePk) + ':' + String(r.atBatIndex)] = true;
      }
    });
    if (log && Array.isArray(log.entries)) {
      log.entries = log.entries.filter(function (r) {
        if (!r || r.reviewScope !== 'status') return true;
        return !realGamesWithAtBat[String(r.gamePk) + ':' + String(r.atBatIndex)];
      });
    }

    // Mark observation: a review first seen while still in progress was
    // observed live (its Before-review score is real); one first seen already
    // resolved was not (page opened after the ruling). The flag is sticky via
    // FeedLog.mergeRow, so a later resolution never erases a live sighting.
    collected.forEach(function (row) {
      if (!row || !row.id) return;
      if (row.firstSeenAt === undefined) row.firstSeenAt = nowMs;
      if (!seenIds[row.id]) {
        row.scoreBeforeObserved = row.inProgress === true || row.category === 'scoring_change';
      }
    });

    // New rows AND live ruling resolutions (inProgress: true -> false) trigger
    // the alert sound. Every event that appears in the alert feed chimes —
    // challenges, reviews, boundary calls, ABS, official-scorer pending and
    // official scoring changes. Irregularities (Flagged tab) do not chime.
    // On the very first scan of a date, only actively in-progress reviews chime
    // so opening an archived slate never fires a historical noise burst.
    var fresh = collected.filter(function (row) {
      return row && row.id && !seenIds[row.id];
    });
    var transitioned = collected.filter(function (row) {
      if (!row || !row.id || !prevStateById[row.id]) return false;
      if (row.category === 'irregularity') return false;
      var prevS = prevStateById[row.id];
      return (prevS.inProgress === true && row.inProgress === false) ||
        (prevS.outcome && row.outcome && prevS.outcome !== row.outcome) ||
        (row.category === 'scoring_change' && row.to && row.to.eventType && prevS.eventType && prevS.eventType !== row.to.eventType);
    });

    collected.forEach(function (row) {
      if (!row || !row.id) return;
      seenIds[row.id] = true;
      prevStateById[row.id] = {
        inProgress: row.inProgress === true,
        outcome: row.outcome || '',
        eventType: (row.to && row.to.eventType) || row.eventType || '',
      };
    });

    var alertable = fresh.filter(function (row) {
      return row.category !== 'irregularity' && (!firstScanForView || row.inProgress === true);
    }).concat(transitioned);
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

    // Dual-write ONLY newly collected scoring entries to the separate persistent
    // scoring log via `recordBatch`, respecting any IDs the user cleared.
    // Isolated in try/catch: a scoring-log failure must never break alerting.
    try {
      if (typeof ScoringLog !== 'undefined' && ScoringLog) {
        scoringLog = ScoringLog.recordBatch(currentDate, collected);
      }
    } catch (err) {
      console.warn('ReplayFeed: scoring log write failed', err);
    }

    renderAll();
    setStatus('Updated ' + new Date().toLocaleTimeString() + ' · Scanned ' +
      result.scannable.length + ' game(s)' +
      (result.skippedFinals ? ' (' + result.skippedFinals + ' settled/grace Final skipped)' : '') +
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
    { id: 'os_pending', label: '⏳ Scorer Pending' },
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

  function stateLineBits(st) {
    if (!st) return '';
    var parts = [];
    if (st.score && (st.score.away !== null || st.score.home !== null)) parts.push('Score ' + fmtScore(st.score));
    if (st.balls !== null && st.balls !== undefined && st.strikes !== null && st.strikes !== undefined) {
      parts.push('Count ' + st.balls + '-' + st.strikes);
    }
    if (st.outs !== null && st.outs !== undefined) parts.push(st.outs + ' out' + (st.outs === 1 ? '' : 's'));
    if (st.pitchCount !== null && st.pitchCount !== undefined) parts.push(st.pitchCount + ' PA pitch' + (st.pitchCount === 1 ? '' : 'es'));
    if (st.pitcherPitchCount !== null && st.pitcherPitchCount !== undefined) parts.push(st.pitcherPitchCount + ' game pitches');
    if (st.timestamp) parts.push(UI.formatTimestamp(st.timestamp));
    return parts.join(' · ');
  }

  function beforeAfterWordingHtml(e) {
    if (e.category === 'scoring_change') {
      var fromDesc = (e.from && e.from.description) || (e.beforeState && e.beforeState.description) || '';
      var toDesc = (e.to && e.to.description) || e.description || '';
      if (!fromDesc || fromDesc === toDesc) return '';
      return '<div class="state-diff-grid">' +
        '<div class="state-diff-box">' +
          '<div class="stat-lbl">Official wording before</div>' +
          '<div class="small">' + UI.esc(fromDesc) + '</div>' +
          (e.beforeState ? '<div class="muted small">' + UI.esc(stateLineBits(e.beforeState)) + '</div>' : '') +
        '</div>' +
        '<div class="state-diff-box">' +
          '<div class="stat-lbl">Official wording after</div>' +
          '<div class="small">' + UI.esc(toDesc) + '</div>' +
          (e.afterState ? '<div class="muted small">' + UI.esc(stateLineBits(e.afterState)) + '</div>' : '') +
        '</div>' +
      '</div>';
    }
    if (e.beforeState && e.afterState && e.beforeState.description && e.afterState.description &&
        e.beforeState.description !== e.afterState.description) {
      return '<div class="state-diff-grid">' +
        '<div class="state-diff-box">' +
          '<div class="stat-lbl">Before ruling (observed live)</div>' +
          '<div class="small">' + UI.esc(e.beforeState.description) + '</div>' +
          '<div class="muted small">' + UI.esc(stateLineBits(e.beforeState)) + '</div>' +
        '</div>' +
        '<div class="state-diff-box">' +
          '<div class="stat-lbl">After ruling (official)</div>' +
          '<div class="small">' + UI.esc(e.afterState.description) + '</div>' +
          '<div class="muted small">' + UI.esc(stateLineBits(e.afterState)) + '</div>' +
        '</div>' +
      '</div>';
    }
    return '';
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
        '</div>' + beforeAfterWordingHtml(e);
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
    return '<div class="tracker">' + rows.join('') + '</div>' + beforeAfterWordingHtml(e);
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
    if (e.pitchNumber) {
      bits.push('pitch ' + e.pitchNumber + (e.pitchCountBefore ? ' (' + e.pitchCountBefore + ' before)' : ''));
    } else if (e.pitchCount) {
      bits.push(e.pitchCount + ' PA pitch' + (e.pitchCount === 1 ? '' : 'es'));
    }
    if (e.countAfter) {
      bits.push('count after ' + e.countAfter.balls + '-' + e.countAfter.strikes);
    } else if (e.balls !== null && e.balls !== undefined && e.strikes !== null && e.strikes !== undefined) {
      bits.push('count ' + e.balls + '-' + e.strikes);
    }
    if (e.outs !== null && e.outs !== undefined) bits.push(e.outs + ' out' + (e.outs === 1 ? '' : 's'));
    if (e.category === 'scoring_change') {
      if (e.batter) bits.push(e.batter + (e.pitcher ? ' vs ' + e.pitcher : ''));
    } else if (e.batter && e.batter.name) {
      bits.push(e.batter.name + (e.pitcher && e.pitcher.name ? ' vs ' + e.pitcher.name : ''));
    }
    var eventTime = e.eventTimestamp || e.timestamp;
    var utcTip = UI.formatUtcIsoSeconds ? UI.formatUtcIsoSeconds(eventTime) : eventTime;
    var sourceUrl = UI.feedUrl ? UI.feedUrl(e.gamePk, e.feedTimecode || '') : '';

    return '<article class="feed-card' + (e.runsAtRisk > 0 ? ' risk' : '') +
      (e.category === 'irregularity' ? ' flagged' : '') + '">' +
      '<div class="feed-card-head">' +
        '<div><strong>' + (e.awayAbbr && e.homeAbbr
          ? UI.esc(e.awayAbbr) + ' @ ' + UI.esc(e.homeAbbr)
          : 'Game ' + UI.esc(e.gamePk === undefined || e.gamePk === null ? '?' : e.gamePk)) + '</strong>' +
          '<span class="muted"> · ' + UI.esc(UI.inningLabel(e.inning, e.halfInning)) + ' · ' +
          UI.esc(e.label || '') +
          (eventTime ? ' · <time datetime="' + UI.esc(utcTip) + '" title="' + UI.esc(utcTip) + '">' +
            UI.esc(UI.formatTimestamp(eventTime)) + '</time>' : '') + '</span></div>' +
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

  function feedTableHtml(rows) {
    var body = rows.map(function (e) {
      var eventTime = e.eventTimestamp || e.timestamp;
      var utcTip = UI.formatUtcIsoSeconds ? UI.formatUtcIsoSeconds(eventTime) : eventTime;
      var matchup = '';
      if (e.category === 'scoring_change') {
        matchup = (e.batter || '') + (e.pitcher ? ' vs ' + e.pitcher : '');
      } else if (e.batter && e.batter.name) {
        matchup = e.batter.name + (e.pitcher && e.pitcher.name ? ' vs ' + e.pitcher.name : '');
      }
      var stateTxt = [];
      if (e.balls !== null && e.balls !== undefined && e.strikes !== null && e.strikes !== undefined) {
        stateTxt.push(e.balls + '-' + e.strikes);
      }
      if (e.outs !== null && e.outs !== undefined) stateTxt.push(e.outs + ' out');
      if (e.pitchCount) stateTxt.push(e.pitchCount + 'p');
      var sourceUrl = UI.feedUrl ? UI.feedUrl(e.gamePk, e.feedTimecode || '') : '';
      var beforeTxt = e.scoreBeforeObserved === true ? fmtScore(e.scoreBefore) : '';
      return '<tr>' +
        '<td title="' + UI.esc(utcTip) + '">' + UI.esc(UI.formatTimestamp(eventTime)) + '</td>' +
        '<td>' + (e.gamePk
          ? '<a href="game.html?gamePk=' + encodeURIComponent(e.gamePk) + '">' +
            UI.esc((e.awayAbbr || '') + ' @ ' + (e.homeAbbr || '')) + '</a>'
          : '') + '</td>' +
        '<td>' + UI.esc(UI.inningLabel(e.inning, e.halfInning)) + '</td>' +
        '<td>' + UI.esc(e.label || '') + '</td>' +
        '<td><span class="pill ' + (e.inProgress ? 'pill-review' : 'pill-final') + '">' +
          UI.esc(e.outcome || e.label || '') + '</span></td>' +
        '<td>' + UI.esc(matchup) + '</td>' +
        '<td>' + UI.esc(stateTxt.join(' · ')) + '</td>' +
        '<td>' + UI.esc(beforeTxt) + '</td>' +
        '<td>' + UI.esc(fmtScore(e.scoreActual)) + '</td>' +
        '<td>' + UI.esc(e.description || e.detail || e.reason || '') + '</td>' +
        '<td>' + (sourceUrl ? '<a href="' + UI.esc(sourceUrl) + '" target="_blank" rel="noopener">MLB feed</a>' : '') + '</td>' +
      '</tr>';
    }).join('');
    return '<div class="panel scroll-x"><table class="boxscore-table scoring-table">' +
      '<thead><tr><th>Event time</th><th>Game</th><th>Inning</th><th>Category</th><th>Outcome</th>' +
      '<th>Batter vs Pitcher</th><th>State</th><th>Before</th><th>After</th><th>Official wording</th><th>Source</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>';
  }

  function renderFeed() {
    var el = document.getElementById('feed-list');
    if (!el) return;
    // Strict event-time order, most recent first, with stable tie-breakers —
    // a row's position never changes when a later poll updates its outcome.
    var rows = allEntries().filter(matchesTab).sort(FeedLog.compareEntriesNewestFirst);
    var nextHtml;
    if (!rows.length) {
      // An off-day (or the off-season) is not a filter miss: say so, the way
      // the reference build does, instead of implying that tracking failed.
      nextHtml = lastSlateSize === 0
        ? '<div class="empty-state">No games scheduled for ' + UI.esc(UI.formatDateLabel(currentDate)) +
          ' — nothing to track today.</div>'
        : '<div class="empty-state">No matching review events for this date/filter.</div>';
    } else {
      nextHtml = viewMode === 'table' ? feedTableHtml(rows) : rows.map(entryHtml).join('');
    }
    if (!FeedLog.orderChanged(feedIds, rows) && nextHtml === lastFeedHtml) return;
    feedIds = rows.map(function (r) { return String(r.id); });
    lastFeedHtml = nextHtml;
    el.innerHTML = nextHtml;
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
    var nextHtml = !rows.length
      ? '<tr><td colspan="9" class="muted">No official-scorer pending rulings or scoring changes observed for this date yet.</td></tr>'
      : rows.map(scoringRowHtml).join('');
    if (!FeedLog.orderChanged(scoringIds, rows) && nextHtml === lastScoringHtml) return;
    scoringIds = rows.map(function (r) { return String(r.id); });
    lastScoringHtml = nextHtml;
    el.innerHTML = nextHtml;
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

  function exportScoringCsv() {
    try {
      if (typeof ScoringLog === 'undefined' || !ScoringLog || typeof ScoringLog.toCsv !== 'function') return;
      var csv = ScoringLog.toCsv(scoringRows());
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'scoring-log-' + currentDate + '.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (err) {
      console.warn('ReplayFeed: scoring CSV export failed', err);
    }
  }

  function clearScoringLog() {
    try {
      if (typeof ScoringLog !== 'undefined' && ScoringLog) {
        scoringLog = typeof ScoringLog.clearDate === 'function'
          ? ScoringLog.clearDate(currentDate)
          : ScoringLog.saveDate(currentDate, { v: 1, date: currentDate, entries: [] });
      }
      lastScoringHtml = '';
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
    hasScannedOnce = false;
    lastFeedHtml = '';
    lastScoringHtml = '';
    log = FeedLog.loadDate(currentDate, function (merged) {
      log = merged;
      rebuildSeen();
      renderAll();
    });
    try {
      scoringLog = (typeof ScoringLog !== 'undefined' && ScoringLog)
        ? ScoringLog.loadDate(currentDate, function (mergedScoring) {
            scoringLog = mergedScoring;
            renderScoringSection();
          }) : null;
    } catch (err) {
      scoringLog = null;
    }
    rebuildSeen();
    syncDateUI();
    renderAll();
    scan({ forceAll: true });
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
