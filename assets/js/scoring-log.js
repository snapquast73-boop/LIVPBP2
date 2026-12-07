/* ============================================================================
 * scoring-log.js — the persistent Official Scoring log (scoring.html).
 *
 * This module is deliberately SEPARATE from the Replay Feed's alert pipeline:
 *   - it owns its own storage keys (livpbp_scoring_log_<date>), its own polling
 *     timers, and its own DOM targets;
 *   - nothing here plays a sound, raises a notification, or reads/writes the
 *     Replay Feed's log, so a change in this log can never disturb an alert;
 *   - a failure here is contained: the Replay Feed keeps working untouched.
 *
 * What is logged (and nothing else):
 *   1. Official Scorer Ruling Pending  — the payload's own event types
 *      `os_ruling_pending_primary` / `os_ruling_pending_prior`
 *      (`GET /api/v1/eventTypes`), i.e. an at-bat or play not yet scored.
 *   2. Official scoring changes — detected by diffing consecutive polls of every
 *      completed play's official classification (result.eventType / isOut /
 *      count.outs / error runners). The StatsAPI payload carries no
 *      scoring-change marker, so a change is only observable as a difference
 *      between two observations; the first observation of a play is the
 *      baseline and never produces a row.
 *
 * Both layers persist: localStorage survives a refresh (newest 14 dates kept),
 * and — when the optional server.mjs is running — the same envelope is POSTed to
 * /api/scoring-log and merged by id. On static GitHub Pages hosting those calls
 * fail and are ignored.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var PREFIX = 'livpbp_scoring_log_';
  var MAX_DATES = 14;
  var MAX_ROWS = 1000;
  var LIVE_POLL_MS = 15000;
  var IDLE_POLL_MS = 60000;
  var SAVE_COALESCE_MS = 1200;

  var currentDate = UI.todayStr();
  var log = null;
  var pollTimer = null;
  var ticker = null;
  var countdown = 0;
  var polling = false;
  var latestPoll = 0;
  var prevIds = [];
  var lastSlateSize = null;
  var serverAvailable = null;

  function emptyLog(dateStr) {
    return {
      v: 1,
      kind: 'scoring-log',
      date: dateStr,
      savedAt: Date.now(),
      entries: [],
      snapshots: {},
    };
  }

  function normalize(payload, dateStr) {
    var base = emptyLog(dateStr);
    if (!payload || typeof payload !== 'object') return base;
    var rows = Array.isArray(payload.entries) ? payload.entries.filter(function (r) {
      return r && typeof r === 'object' && typeof r.id === 'string';
    }) : [];
    var byId = {};
    rows.forEach(function (r) { byId[r.id] = r; });
    base.entries = FeedLog.sortEntries(Object.keys(byId).map(function (k) { return byId[k]; }))
      .slice(0, MAX_ROWS);
    base.savedAt = typeof payload.savedAt === 'number' ? payload.savedAt : Date.now();
    base.snapshots = (payload.snapshots && typeof payload.snapshots === 'object')
      ? payload.snapshots : {};
    return base;
  }

  function readLocal(dateStr) {
    try {
      var raw = localStorage.getItem(PREFIX + dateStr);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.entries)) return null;
      return normalize(parsed, dateStr);
    } catch (err) {
      console.warn('ScoringLog: unreadable local log for', dateStr, err);
      return null;
    }
  }

  function pruneOldDates() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i += 1) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) keys.push(k);
      }
      keys.sort().reverse();
      keys.slice(MAX_DATES).forEach(function (k) { localStorage.removeItem(k); });
    } catch (err) { /* storage full or blocked: the server layer still applies */ }
  }

  function writeLocal(envelope) {
    try {
      localStorage.setItem(PREFIX + envelope.date, JSON.stringify(envelope));
      pruneOldDates();
      return true;
    } catch (err) {
      console.warn('ScoringLog: local save failed for', envelope.date, err);
      return false;
    }
  }

  /* ---------------------------------------------------------- server bridge */

  var saveTimer = null;
  var pending = null;

  function probeServer(dateStr) {
    if (serverAvailable !== null) return Promise.resolve(serverAvailable);
    return fetch('/api/scoring-log?date=' + encodeURIComponent(dateStr), {
      headers: { Accept: 'application/json' },
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (payload) {
      serverAvailable = !!(payload && payload.v === 1);
      return payload;
    }).catch(function () {
      serverAvailable = false;
      return null;
    });
  }

  function pushToServer(envelope) {
    pending = envelope;
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      var payload = pending;
      pending = null;
      if (!payload || serverAvailable !== true) return;
      fetch('/api/scoring-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      }).catch(function () { /* static hosting: ignore */ });
    }, SAVE_COALESCE_MS);
  }

  function mergeLogs(a, b) {
    var base = normalize(a || {}, (a && a.date) || (b && b.date) || '');
    var incoming = normalize(b || {}, base.date);
    var byId = {};
    base.entries.forEach(function (r) { byId[r.id] = r; });
    incoming.entries.forEach(function (r) {
      var prev = byId[r.id];
      var prevSeen = prev ? Date.parse(prev.observedAt || '') : NaN;
      var nextSeen = Date.parse(r.observedAt || '');
      if (!prev || (Number.isFinite(nextSeen) && (!Number.isFinite(prevSeen) || nextSeen >= prevSeen))) {
        byId[r.id] = r;
      }
    });
    var merged = emptyLog(base.date);
    merged.entries = FeedLog.sortEntries(Object.keys(byId).map(function (k) { return byId[k]; }))
      .slice(0, MAX_ROWS);
    merged.snapshots = Object.assign({}, incoming.snapshots, base.snapshots);
    return merged;
  }

  function loadDate(dateStr) {
    var local = readLocal(dateStr) || emptyLog(dateStr);
    return local;
  }

  function saveDate(envelope) {
    var clean = normalize(envelope, envelope.date);
    clean.savedAt = Date.now();
    writeLocal(clean);
    pushToServer(clean);
    return clean;
  }

  /* ------------------------------------------------------------------- poll */

  function setStatus(text) {
    var el = document.getElementById('scoring-status');
    if (el) el.textContent = text;
  }

  function scheduleNext(games) {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (ticker) { clearInterval(ticker); ticker = null; }
    var live = (games || []).some(function (g) {
      return g.status && g.status.abstractGameState === 'Live';
    });
    var delay = live ? LIVE_POLL_MS : IDLE_POLL_MS;
    countdown = Math.round(delay / 1000);
    paintCountdown();
    ticker = setInterval(function () {
      countdown -= 1;
      paintCountdown();
    }, 1000);
    pollTimer = setTimeout(poll, delay);
  }

  function paintCountdown() {
    var el = document.getElementById('scoring-countdown');
    if (el) el.textContent = countdown > 0 ? countdown + 's' : '';
  }

  function poll() {
    if (polling) return;
    polling = true;
    var request = (latestPoll += 1);
    var dateAtPoll = currentDate;
    setStatus('Reading official scorer state…');
    MLBAPI.getSchedule(currentDate, { hydrate: 'team' })
      .then(function (sched) {
        var dates = (sched && sched.dates) || [];
        var games = dates.length ? (dates[0].games || []) : [];
        var scannable = games.filter(function (g) {
          return g.status && g.status.abstractGameState !== 'Preview';
        });
        return Promise.all(scannable.map(function (g) {
          return MLBAPI.getGameLive(g.gamePk, { fields: ScoringLog.FIELDS })
            .catch(function () { return null; });
        })).then(function (feeds) {
          return { games: games, scannable: scannable, feeds: feeds };
        });
      })
      .then(function (result) {
        if (request !== latestPoll || dateAtPoll !== currentDate) return;
        ingest(result);
        scheduleNext(result.games);
      })
      .catch(function (err) {
        if (request !== latestPoll) return;
        console.error('ScoringLog: schedule read failed', err);
        setStatus('Could not read the schedule: ' + err.message);
        scheduleNext([]);
      })
      .then(function () { polling = false; });
  }

  /**
   * Fold one poll of the whole slate into the log. Pure apart from `log`, so it
   * can be exercised by the offline test suite.
   */
  function ingest(result) {
    lastSlateSize = result.games.length;
    var collected = [];
    var snapshotsNext = {};

    result.feeds.forEach(function (feed, idx) {
      if (!feed) return;
      var game = result.scannable[idx] || {};
      var gameData = feed.gameData || {};
      var gamePk = String((gameData.game && gameData.game.pk) || game.gamePk || idx);

      // 1. Pending rulings come straight from the payload's own event types.
      Reviews.extractPendingRulings(feed).forEach(function (row) {
        collected.push(stamp(row, gamePk));
      });

      // 2. Scoring changes: diff this poll against the previous one.
      var snap = Reviews.snapshotPlays(feed);
      var prev = (log && log.snapshots) ? log.snapshots[gamePk] : null;
      if (prev) {
        Reviews.diffSnapshots(prev, snap).changes.forEach(function (row) {
          collected.push(stamp(row, gamePk));
        });
      }
      snapshotsNext[gamePk] = snap;
    });

    var merged = mergeLogs(log, { v: 1, kind: 'scoring-log', date: currentDate, entries: collected });
    merged.snapshots = snapshotsNext;
    log = saveDate(merged);
    render();
    setStatus('Updated ' + new Date().toLocaleTimeString() + ' · Scanned ' +
      result.scannable.length + ' game(s)' +
      (MLBAPI.quietRemainingMs() > 0 ? ' · API asked us to slow down' : ''));
  }

  /** Normalise a Reviews row for this log (nested under the log envelope). */
  function stamp(row, gamePk) {
    var copy = Object.assign({}, row);
    copy.gamePk = Number(gamePk);
    copy.loggedAt = new Date().toISOString();
    if (!copy.timestamp) copy.timestamp = '';
    return copy;
  }

  /* ----------------------------------------------------------------- render */

  var TABS = [
    { id: 'all', label: 'All' },
    { id: 'os_pending', label: 'Ruling Pending' },
    { id: 'scoring_change', label: 'Scoring Changes' },
  ];
  var currentTab = 'all';

  function fmtScore(s) {
    if (!s) return '';
    return (s.away === null || s.away === undefined ? '—' : s.away) + '–' +
      (s.home === null || s.home === undefined ? '—' : s.home);
  }

  function whenText(row) {
    if (row.timestampPrecision === 'second' && row.timestamp) return UI.formatDateTime(row.timestamp);
    if (row.timestampPrecision === 'date' && row.timestamp) return UI.formatDateTime(row.timestamp) + ' (date only)';
    return 'time not observed';
  }

  function rowHtml(row) {
    var cells = [];
    cells.push('<td>' + UI.esc(whenText(row)) + '</td>');
    cells.push('<td>' + UI.esc(row.awayAbbr) + ' @ ' + UI.esc(row.homeAbbr) + '</td>');
    cells.push('<td>' + UI.esc(UI.inningLabel(row.inning, row.halfInning)) + '</td>');
    cells.push('<td>' + UI.esc(row.label || '') + '</td>');
    if (row.category === 'scoring_change') {
      cells.push('<td>' + UI.esc((row.from && row.from.event) || '') + ' → ' +
        UI.esc((row.to && row.to.event) || '') + '</td>');
      cells.push('<td>' + UI.esc(fmtScore(row.scoreActual)) + '</td>');
    } else {
      cells.push('<td>' + UI.esc(row.reason || '') + '</td>');
      cells.push('<td>' + UI.esc(fmtScore(row.scoreActual)) + '</td>');
    }
    cells.push('<td>' + UI.esc(row.batter && row.batter.name ? row.batter.name : '') + '</td>');
    cells.push('<td><a href="game.html?gamePk=' + encodeURIComponent(row.gamePk) +
      '">Game</a> · <a href="' + UI.esc(MLBAPI.BASE_V11 + '/game/' +
      encodeURIComponent(row.gamePk) + '/feed/live') +
      '" target="_blank" rel="noopener">MLB feed</a></td>');
    return '<tr>' + cells.join('') + '</tr>';
  }

  function render() {
    var body = document.getElementById('scoring-table-body');
    var emptyEl = document.getElementById('scoring-empty');
    var nav = document.getElementById('scoring-tabs');
    if (nav) {
      nav.innerHTML = TABS.map(function (t) {
        return '<button class="tab-btn' + (currentTab === t.id ? ' tab-on' : '') +
          '" data-tab="' + t.id + '">' + UI.esc(t.label) + '</button>';
      }).join('');
      Array.prototype.forEach.call(nav.querySelectorAll('.tab-btn'), function (btn) {
        btn.addEventListener('click', function () {
          currentTab = btn.dataset.tab;
          prevIds = [];
          render();
        });
      });
    }
    if (!body) return;
    var rows = (log.entries || []).filter(function (r) {
      return currentTab === 'all' ? true : r.category === currentTab;
    });
    FeedLog.sortEntries(rows);

    // Only touch the DOM when the visible order actually changed, so a reader
    // scrolling the table is never disturbed by an unchanged re-render.
    var ids = rows.map(function (r) { return String(r.id); });
    if (FeedLog.orderChanged(prevIds, rows) || !prevIds.length) {
      prevIds = ids;
      body.innerHTML = rows.map(rowHtml).join('');
    }
    if (emptyEl) {
      emptyEl.textContent = rows.length ? '' : (lastSlateSize === 0
        ? 'No games scheduled for ' + UI.formatDateLabel(currentDate) + ' — nothing to log today.'
        : 'No pending rulings or scoring changes observed for this date yet.');
    }
    var countEl = document.getElementById('scoring-count');
    if (countEl) countEl.textContent = String((log.entries || []).length);
    var savedEl = document.getElementById('scoring-saved');
    if (savedEl) {
      savedEl.textContent = log && log.savedAt
        ? 'Saved ' + new Date(log.savedAt).toLocaleTimeString() + ' · survives a refresh'
        : '';
    }
  }

  /* ------------------------------------------------------------------- boot */

  function goToDate(next) {
    currentDate = next;
    lastSlateSize = null;
    log = loadDate(currentDate);
    prevIds = [];
    var picker = document.getElementById('scoring-date-picker');
    if (picker) picker.value = currentDate;
    var label = document.getElementById('scoring-date-label');
    if (label) label.textContent = UI.formatDateLabel(currentDate);
    render();
    poll();
  }

  function init() {
    var params = new URLSearchParams(window.location.search);
    if (params.get('date')) currentDate = params.get('date');
    log = loadDate(currentDate);
    probeServer(currentDate).then(function (remote) {
      if (!remote) return;
      log = saveDate(mergeLogs(log, remote));
      render();
    });
    var picker = document.getElementById('scoring-date-picker');
    if (picker) {
      picker.value = currentDate;
      picker.addEventListener('change', function () { goToDate(picker.value); });
    }
    var refresh = document.getElementById('scoring-refresh');
    if (refresh) refresh.addEventListener('click', function () { poll(); });
    var label = document.getElementById('scoring-date-label');
    if (label) label.textContent = UI.formatDateLabel(currentDate);
    render();
    poll();
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
        if (ticker) { clearInterval(ticker); ticker = null; }
      } else {
        poll();
      }
    });
  }

  global.ScoringLog = {
    init: init,
    poll: poll,
    ingest: ingest,
    render: render,
    normalize: normalize,
    mergeLogs: mergeLogs,
    // Test/embedding hooks: point the module at a date and re-read its log.
    useDate: function (dateStr) {
      currentDate = dateStr || currentDate;
      log = loadDate(currentDate);
      return log;
    },
    replay: function (result) { ingest(result); return log; },
    getLog: function () { return log; },
    FIELDS: [
      'liveData', 'plays', 'allPlays', 'about', 'atBatIndex', 'inning', 'halfInning',
      'startTime', 'endTime', 'result', 'event', 'eventType', 'description', 'isOut',
      'awayScore', 'homeScore', 'rbi', 'runners', 'details', 'isScoringEvent',
      'playIndex', 'movementReason', 'matchup', 'batter', 'pitcher', 'fullName', 'id',
      'playEvents', 'count', 'outs', 'gameData', 'game', 'pk', 'gameDate', 'status',
      'detailedState', 'abstractGameState', 'teams', 'away', 'home', 'abbreviation',
      'teamName', 'clubName', 'shortName', 'name',
    ].join(','),
    PREFIX: PREFIX,
    LIVE_POLL_MS: LIVE_POLL_MS,
    IDLE_POLL_MS: IDLE_POLL_MS,
    MAX_DATES: MAX_DATES,
  };
  // Same boot pattern as the other pages: one DOMContentLoaded listener.
  document.addEventListener('DOMContentLoaded', init);
})(window);
