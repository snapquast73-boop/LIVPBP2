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

  // Poll cadence. The Replay Feed is the latency-critical surface, so a live
  // slate is polled every LIVE_SCAN_MS (8 s) instead of 20 s. One scan of a
  // 15-game slate is 1 schedule + N projected feed reads; the cadence stays
  // inside the request budget recorded in docs/api-compliance.md, and the 429
  // guard below always extends it.
  var LIVE_SCAN_MS = 8000;
  var WARM_SCAN_MS = 30000;   // nothing live, but the date has started/finished games
  var IDLE_SCAN_MS = 60000;   // nothing has started yet
  var SOUND_COOLDOWN_MS = 2500;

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
  var scanTimer = null;
  var ticker = null;
  var countdown = 0;
  var scanning = false;
  var latestScan = 0;
  var soundOn = localStorage.getItem('livpbp_sound') === '1';
  var notifyOn = localStorage.getItem('livpbp_notify') === '1';
  var lastChimeAt = 0;
  var seenIds = {};
  var audioCtx = null;
  var registryReady = Promise.resolve();
  var lastSlateSize = null;   // games on the last scanned date (null = not scanned yet)
  var orderedIds = [];        // ids of the cards currently in the feed, in order
  var lastScanAt = null;      // when the last successful scan finished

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
    rebuildSeen();
    syncDateUI();
    bindControls();
    renderAll();
    if (FeedLog.isServerAvailable()) attachStream();
    scan();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stopTimers();
      else { scan(); }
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
    var testBtn = document.getElementById('sound-test-btn');
    var notifyBtn = document.getElementById('notify-toggle-btn');
    var refreshBtn = document.getElementById('refresh-btn');

    function paintButtons() {
      if (soundBtn) soundBtn.textContent = soundOn ? '🔔 Alert sound On' : '🔕 Alert sound Off';
      if (soundBtn) soundBtn.title = soundOn
        ? 'Alert sound is on — every new alert row plays a ~3 s raindrop. Click to mute.'
        : 'Alert sound is off. Click to turn it on and hear the raindrop immediately.';
      if (notifyBtn) notifyBtn.textContent = notifyOn ? '🔴 Run Alerts On' : '⚪ Run Alerts Off';
      if (soundBtn) soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
      if (notifyBtn) notifyBtn.setAttribute('aria-pressed', notifyOn ? 'true' : 'false');
    }
    paintButtons();

    if (soundBtn) {
      soundBtn.addEventListener('click', function () {
        soundOn = !soundOn;
        localStorage.setItem('livpbp_sound', soundOn ? '1' : '0');
        // This click is a user gesture, so it both unlocks the audio context and
        // proves the sound works: turning it on always plays the raindrop once,
        // bypassing the cooldown so a quick on/off test is audible.
        if (soundOn) playRaindrop(1);
        paintButtons();
      });
    }
    if (testBtn) {
      testBtn.addEventListener('click', function () {
        // Preview-only: never changes the soundOn setting, never alerts.
        playRaindrop(1);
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
  }

  /* ---------------------------------------------------------------- sound */

  /**
   * A soft rain-drop alert, about three seconds long.
   *
   * Design goals, given that this is meant to be heard all day:
   *   - no square/sawtooth edges, no sharp attack: sine partials with a short
   *     fade-in, so nothing clicks even on laptop speakers;
   *   - falling pitch per drop (the "plip" of a drop), not a rising alarm;
   *   - peak gain well under 0.1 so it stays comfortable at season length;
   *   - drops are detuned slightly so repeats do not sound mechanical.
   * Pure WebAudio: no asset to load, nothing to fail.
   */
  var RAINDROP_DROPS = [
    { at: 0.00, from: 1180, to: 640, gain: 0.062, decay: 0.34 },
    { at: 0.22, from: 1020, to: 560, gain: 0.052, decay: 0.38 },
    { at: 0.52, from: 1320, to: 720, gain: 0.048, decay: 0.30 },
    { at: 0.78, from: 940, to: 520, gain: 0.054, decay: 0.42 },
    { at: 1.18, from: 1120, to: 600, gain: 0.045, decay: 0.36 },
    { at: 1.62, from: 860, to: 470, gain: 0.050, decay: 0.46 },
    { at: 2.05, from: 1240, to: 660, gain: 0.040, decay: 0.34 },
    { at: 2.48, from: 980, to: 540, gain: 0.034, decay: 0.44 },
  ];

  /** Lazily created, resumed on a user gesture (browser autoplay rules). */
  function audio() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  /** Schedule one raindrop alert on `ctx`. Returns the end time in seconds. */
  function scheduleRaindrop(ctx, startAt, gainScale) {
    var scale = typeof gainScale === 'number' ? gainScale : 1;
    var end = startAt;
    RAINDROP_DROPS.forEach(function (d) {
      // body of the drop: fundamental + a quieter higher partial
      [1, 2].forEach(function (partial, k) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        var t0 = startAt + d.at;
        var peak = d.gain * scale * (k === 0 ? 1 : 0.22);
        var tail = d.decay * (k === 0 ? 1 : 0.6);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(d.from * partial, t0);
        osc.frequency.exponentialRampToValueAtTime(d.to * partial, t0 + tail);
        // fade in over 25 ms, decay exponentially: no click, no hard attack
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + tail);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + tail + 0.02);
      });
      end = Math.max(end, startAt + d.at + d.decay);
    });
    return end;
  }

  /** Play the alert if sound is on (respecting the cooldown). */
  function chime() {
    if (!soundOn) return;
    var now = Date.now();
    if (now - lastChimeAt < SOUND_COOLDOWN_MS) return;
    lastChimeAt = now;
    playRaindrop(1);
  }

  /** Ignore the cooldown: used by the "test the alert" button. */
  function playRaindrop(gainScale) {
    try {
      var ctx = audio();
      if (!ctx) return;
      scheduleRaindrop(ctx, ctx.currentTime + 0.02, gainScale);
    } catch (err) {
      console.warn('ReplayFeed: alert sound unavailable', err);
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

  /* ----------------------------------------------------------- poll timing */

  /**
   * How long to wait before the next scan.
   *
   * The whole point of this page is to be first, so it spends its budget where
   * a review can actually appear:
   *   - a game is Live                        -> LIVE_SCAN_MS
   *   - no game is live but one is scored yet  -> WARM_SCAN_MS (finals are still
   *     re-read at a lower rate, because that is where a post-game official
   *     scoring change lands)
   *   - nothing has started yet               -> IDLE_SCAN_MS
   * A 429 quiet period always wins: while `MLBAPI.quietRemainingMs()` is set the
   * page waits it out instead of probing, so it can never answer a slow-down
   * request with a retry storm.
   */
  function nextDelay(games) {
    var quiet = MLBAPI.quietRemainingMs();
    if (quiet > 0) return Math.min(Math.max(quiet + 1000, 5000), 300000);
    var live = false;
    var inProgress = false;
    (games || []).forEach(function (g) {
      var state = g && g.status && g.status.abstractGameState;
      if (state === 'Live') live = true;
      if (state === 'Live' || state === 'Final') inProgress = true;
    });
    if (live) return LIVE_SCAN_MS;
    return inProgress ? WARM_SCAN_MS : IDLE_SCAN_MS;
  }

  function scheduleNextScan(games) {
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    if (ticker) { clearInterval(ticker); ticker = null; }
    var delay = nextDelay(games);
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

    // New rows trigger the sound / notification, once per row.
    var fresh = collected.filter(function (row) {
      return row && row.id && !seenIds[row.id];
    });
    fresh.forEach(function (row) { seenIds[row.id] = true; });

    var alertable = fresh.filter(function (row) {
      return row.category !== 'abs' && row.category !== 'scoring_change' &&
        row.category !== 'irregularity';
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

    lastScanAt = Date.now();
    renderAll();
    var quietLeft = MLBAPI.quietRemainingMs();
    setStatus('Updated ' + new Date().toLocaleTimeString() + ' · Scanned ' +
      result.scannable.length + ' game(s) · next in ' +
      Math.round(nextDelay(result.games) / 1000) + 's' +
      (quietLeft > 0 ? ' · API asked us to slow down (' + Math.ceil(quietLeft / 1000) + 's)' : ''));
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
    // Only ranges the payload actually supports are shown. Nothing about the
    // retrieval itself ("page opened after the ruling", "not observed") is shown
    // here: a missing value renders as an em dash in its own row instead.
    var rows = ['<div class="tracker-row"><span class="stat-lbl">Before review</span><span>' +
      UI.esc(fmtScore(e.scoreBefore)) + '</span></div>'];
    if (e.possibleAfter) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Possible after</span><span>' +
        UI.esc(fmtScore(e.possibleAfter)) + ' <span class="muted">(if the reviewed run(s) come off)</span></span></div>');
    } else if (e.runsAtRisk) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Possible after</span>' +
        '<span class="muted">score impact pending</span></div>');
    }
    if (e.scoreActual && (e.scoreActual.away !== null || e.scoreActual.home !== null)) {
      rows.push('<div class="tracker-row"><span class="stat-lbl">Actual after</span><span>' +
        UI.esc(fmtScore(e.scoreActual)) + '</span></div>');
    }
    return '<div class="tracker">' + rows.join('') + '</div>';
  }

  /** Official feed URL for a game, used as the per-row source link. */
  function feedUrlFor(gamePk) {
    return MLBAPI.BASE_V11 + '/game/' + encodeURIComponent(gamePk) + '/feed/live';
  }

  /** Meaning of an official review code, from the /gameStatus registry. */
  function reviewTypeMeaning(code) {
    var info = Reviews.statusInfo(code);
    if (!info || !info.detailedState) return '';
    return ' (' + info.detailedState + ')';
  }

  /**
   * The event's own clock, never the moment the page learned about it.
   * A row with no official clock says so instead of showing a fetch time.
   */
  function eventTimeLabel(e) {
    if (e.timestampPrecision === 'second' && e.timestamp) {
      return UI.formatDateTime(e.timestamp) + ' event time';
    }
    if (e.timestampPrecision === 'date' && e.timestamp) {
      return UI.formatDateTime(e.timestamp) + ' (game date; play time not published)';
    }
    return 'Event time not published';
  }

  function entryHtml(e) {
    var bits = [];
    if (e.challengerAbbr) {
      bits.push(e.challengerAbbr + ' ' + (e.category === 'abs' ? 'ABS challenge' : 'challenge'));
    }
    // `reviewType` is shown with its official meaning, not as a bare code.
    if (e.reviewType) bits.push('reviewType ' + e.reviewType + reviewTypeMeaning(e.reviewType));
    if (e.pitchNumber) bits.push('pitch ' + e.pitchNumber + (e.pitchCountBefore ? ' (' + e.pitchCountBefore + ' before)' : ''));
    if (e.countAfter) bits.push('count after ' + e.countAfter.balls + '-' + e.countAfter.strikes);
    if (e.batter && e.batter.name) bits.push(e.batter.name + ' vs ' + (e.pitcher && e.pitcher.name ? e.pitcher.name : ''));

    return '<article class="feed-card' + (e.runsAtRisk > 0 ? ' risk' : '') +
      (e.category === 'irregularity' ? ' flagged' : '') + '">' +
      '<div class="feed-card-head">' +
        '<div><strong>' + (e.awayAbbr && e.homeAbbr
          ? UI.esc(e.awayAbbr) + ' @ ' + UI.esc(e.homeAbbr)
          : 'Game ' + UI.esc(e.gamePk === undefined || e.gamePk === null ? '?' : e.gamePk)) + '</strong>' +
          '<span class="muted"> · ' + UI.esc(UI.inningLabel(e.inning, e.halfInning)) + ' · ' +
          UI.esc(e.label || '') + '</span>' +
          '<div class="event-time">' + UI.esc(eventTimeLabel(e)) + '</div></div>' +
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
      (e.gamePk ? '<div class="muted small">' +
        '<a href="game.html?gamePk=' + encodeURIComponent(e.gamePk) + '">Open Game →</a> · ' +
        '<a href="' + UI.esc(feedUrlFor(e.gamePk)) + '" target="_blank" rel="noopener">' +
        'MLB feed</a></div>' : '') +
    '</article>';
  }

  function renderFeed() {
    var el = document.getElementById('feed-list');
    if (!el) return;
    var rows = FeedLog.sortEntries(allEntries().filter(matchesTab));
    if (!rows.length) {
      // An off-day (or the off-season) is not a filter miss: say so, the way
      // the reference build does, instead of implying that tracking failed.
      el.innerHTML = lastSlateSize === 0
        ? '<div class="empty-state">No games scheduled for ' + UI.esc(UI.formatDateLabel(currentDate)) +
          ' — nothing to track today.</div>'
        : '<div class="empty-state">No matching review events for this date/filter.</div>';
      return;
    }
    // Rows are keyed by id in feed order. If the order did not change, the list
    // is left exactly as it is: this is what stops the feed jumping around while
    // a reader is scrolling it. New/changed order replaces the list in one go.
    if (FeedLog.orderChanged(orderedIds, rows)) {
      orderedIds = rows.map(function (r) { return String(r.id); });
      el.innerHTML = rows.map(entryHtml).join('');
    }
  }

  /* ------------------------------------------------------------ date nav */

  function goToDate(next) {
    currentDate = next;
    lastSlateSize = null;
    orderedIds = [];
    log = FeedLog.loadDate(currentDate, function (merged) {
      log = merged;
      rebuildSeen();
      renderAll();
    });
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
  };
  document.addEventListener('DOMContentLoaded', init);
})(window);
