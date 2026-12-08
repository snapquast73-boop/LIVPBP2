/* ============================================================================
 * scoring-page.js — standalone Official Scoring Log controller (scoring.html).
 *
 * Completely independent from FeedLog and ReplayFeed (reviews-feed.js):
 *   - reads/writes ONLY `ScoringLog` (`livpbp_scoring_log_<YYYY-MM-DD>` and
 *     optional `/api/scoring-log` + SSE when `server.mjs` is running);
 *   - syncs live across open tabs via `window` `storage` events (so Replay Feed
 *     or Game pages immediately update this page without polling);
 *   - optional independent Live Monitor polls MLB StatsAPI in-memory snapshots
 *     when toggled on or when the user clicks "Scan Now".
 * ==========================================================================*/
(function (global) {
  'use strict';

  var MONITOR_LIVE_MS = 10000;
  var MONITOR_IDLE_MS = 30000;

  var SCORING_FIELDS = [
    'metaData', 'timeStamp',
    'gameData', 'game', 'pk', 'datetime', 'dateTime', 'officialDate', 'gameDate',
    'status', 'abstractGameState', 'detailedState',
    'teams', 'away', 'home', 'abbreviation',
    'liveData', 'plays', 'allPlays', 'about', 'atBatIndex', 'inning', 'halfInning',
    'isComplete', 'startTime', 'endTime',
    'result', 'event', 'eventType', 'description', 'isOut', 'rbi', 'awayScore', 'homeScore',
    'count', 'balls', 'strikes', 'outs',
    'runners', 'details', 'movementReason',
    'playEvents', 'isPitch',
    'matchup', 'batter', 'pitcher', 'fullName', 'id',
  ].join(',');

  var currentDate = UI.todayStr();
  var currentTab = 'all';
  var log = null;
  var monitorOn = false;
  var monitorTimer = null;
  var scanning = false;
  var snapshots = {}; // in-memory per gamePk for this page's optional monitor
  var latestScan = 0;

  var TABS = [
    { id: 'all', label: 'All Entries' },
    { id: 'os_pending', label: '⏳ Pending Rulings' },
    { id: 'pending_resolved', label: '✓ Pending → Resolved' },
    { id: 'scoring_change', label: '✏️ Scoring Changes' },
  ];

  function init() {
    var params = new URLSearchParams(window.location.search);
    if (params.get('date') && /^\d{4}-\d{2}-\d{2}$/.test(params.get('date'))) {
      currentDate = params.get('date');
    }
    loadCurrentDate();
    ScoringLog.onStorageChange(function (changedDate, updated) {
      refreshSavedDates();
      if (changedDate === currentDate) {
        log = updated;
        renderAll();
      }
    });
    bindControls();
    syncDateUI();
    renderAll();
    setStatus('Showing persisted scoring log for ' + currentDate + ' (isolated from Replay Feed alerts).');
  }

  function loadCurrentDate() {
    snapshots = {};
    log = ScoringLog.loadDate(currentDate, function (merged) {
      if (typeof document === 'undefined' || !document) return;
      log = merged;
      refreshSavedDates();
      renderAll();
      if (ScoringLog.isServerAvailable()) {
        ScoringLog.subscribe(currentDate, function (incoming) {
          if (typeof document === 'undefined' || !document) return;
          if (incoming.date && incoming.date !== currentDate) return;
          log = ScoringLog.mergeLogs(log || ScoringLog.loadDate(currentDate), incoming, { respectCleared: true });
          refreshSavedDates();
          renderAll();
        });
      }
    });
    refreshSavedDates();
  }

  function syncDateUI() {
    var picker = document.getElementById('date-picker');
    var label = document.getElementById('date-label');
    if (picker) picker.value = currentDate;
    if (label) label.textContent = UI.formatDateLabel(currentDate);
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('date', currentDate);
      window.history.replaceState({}, '', url.toString());
    } catch (_) { /* ignore */ }
  }

  function setStatus(text) {
    var el = document.getElementById('status-line');
    if (el) el.textContent = text;
  }

  function setFeedback(text) {
    var el = document.getElementById('scoring-feedback');
    if (!el) return;
    el.textContent = text;
    if (text) {
      setTimeout(function () {
        if (el.textContent === text) el.textContent = '';
      }, 4500);
    }
  }

  function bindControls() {
    var monitorBtn = document.getElementById('monitor-toggle-btn');
    var scanBtn = document.getElementById('scan-now-btn');
    var selectEl = document.getElementById('saved-dates-select');
    var jsonBtn = document.getElementById('export-json-btn');
    var csvBtn = document.getElementById('export-csv-btn');
    var importInput = document.getElementById('import-json-input');
    var clearBtn = document.getElementById('clear-date-btn');

    function paintMonitor() {
      if (!monitorBtn) return;
      monitorBtn.textContent = monitorOn ? '🔴 Live Monitor On' : '⏸ Live Monitor Off';
      monitorBtn.setAttribute('aria-pressed', monitorOn ? 'true' : 'false');
    }
    paintMonitor();

    if (monitorBtn) {
      monitorBtn.addEventListener('click', function () {
        monitorOn = !monitorOn;
        paintMonitor();
        if (monitorOn) scanNow();
        else stopMonitor();
      });
    }
    if (scanBtn) scanBtn.addEventListener('click', function () { scanNow(); });
    if (selectEl) {
      selectEl.addEventListener('change', function () {
        if (selectEl.value) goToDate(selectEl.value);
      });
    }
    if (jsonBtn) jsonBtn.addEventListener('click', exportJson);
    if (csvBtn) csvBtn.addEventListener('click', exportCsv);
    if (importInput) {
      importInput.addEventListener('change', function () {
        var file = importInput.files && importInput.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var res = ScoringLog.importJson(String(reader.result || ''), currentDate);
            currentDate = res.date;
            log = res.log;
            syncDateUI();
            refreshSavedDates();
            renderAll();
            setFeedback('Imported ' + res.imported + ' valid scoring entry/entries for ' + res.date + '.');
          } catch (err) {
            setFeedback('Import failed: ' + err.message);
          }
          importInput.value = '';
        };
        reader.readAsText(file);
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        log = ScoringLog.clearDate(currentDate);
        refreshSavedDates();
        renderAll();
        setFeedback('Cleared scoring log for ' + currentDate + '. Replay Feed alert log was not modified.');
      });
    }
  }

  function stopMonitor() {
    if (monitorTimer) { clearTimeout(monitorTimer); monitorTimer = null; }
  }

  function scheduleMonitor(games) {
    stopMonitor();
    if (!monitorOn) return;
    var hasLive = (games || []).some(function (g) {
      return g.status && g.status.abstractGameState === 'Live';
    });
    monitorTimer = setTimeout(scanNow, hasLive ? MONITOR_LIVE_MS : MONITOR_IDLE_MS);
  }

  function scanNow() {
    if (scanning) return;
    scanning = true;
    var req = (latestScan += 1);
    var scanDate = currentDate;
    var started = Date.now();
    setStatus('Scanning ' + scanDate + ' MLB feeds for pending rulings & scoring changes…');

    MLBAPI.getSchedule(scanDate)
      .then(function (sched) {
        var dates = sched.dates || [];
        var games = dates.length ? (dates[0].games || []) : [];
        var active = games.filter(function (g) {
          return g.status && g.status.abstractGameState !== 'Preview';
        });
        return Promise.all(active.map(function (g) {
          return MLBAPI.getGameLive(g.gamePk, { fields: SCORING_FIELDS })
            .catch(function () { return null; });
        })).then(function (feeds) {
          return { games: games, active: active, feeds: feeds };
        });
      })
      .then(function (result) {
        if (req !== latestScan || scanDate !== currentDate) return;
        var found = [];
        result.feeds.forEach(function (feed, idx) {
          if (!feed) return;
          var g = result.active[idx];
          var gpk = String((feed.gameData && feed.gameData.game && feed.gameData.game.pk) || (g && g.gamePk) || idx);
          var pending = Reviews.extractPendingRulings(feed);
          found = found.concat(pending);
          var snap = Reviews.snapshotPlays(feed);
          if (snapshots[gpk]) {
            var diff = Reviews.diffSnapshots(snapshots[gpk], snap);
            found = found.concat(diff.changes);
          }
          snapshots[gpk] = snap;
        });
        log = ScoringLog.recordBatch(scanDate, found);
        refreshSavedDates();
        renderAll();
        var elapsed = Date.now() - started;
        setStatus('Scanned ' + result.active.length + ' game(s) in ' + elapsed + 'ms · ' +
          (log.entries || []).length + ' logged row(s) · Updated ' + new Date().toLocaleTimeString() +
          (MLBAPI.quietRemainingMs() > 0 ? ' · API quiet period active' : ''));
        scheduleMonitor(result.games);
      })
      .catch(function (err) {
        if (req !== latestScan) return;
        setStatus('Scan error: ' + err.message);
        scheduleMonitor([]);
      })
      .then(function () { scanning = false; });
  }

  function refreshSavedDates() {
    if (typeof document === 'undefined' || !document) return;
    var sel = document.getElementById('saved-dates-select');
    if (!sel) return;
    var dates = ScoringLog.listSavedDates();
    if (!dates.length) {
      sel.innerHTML = '<option value="">No saved dates yet</option>';
      return;
    }
    var opts = '<option value="">Jump to saved date…</option>' + dates.map(function (d) {
      return '<option value="' + UI.esc(d.date) + '"' +
        (d.date === currentDate ? ' selected' : '') + '>' +
        UI.esc(d.date + ' (' + d.count + ')') + '</option>';
    }).join('');
    sel.innerHTML = opts;
  }

  function fmtScore(score) {
    if (!score || (score.away === null && score.home === null)) return '—';
    return (score.away === null ? '—' : score.away) + '–' + (score.home === null ? '—' : score.home);
  }

  function matchesTab(row) {
    if (currentTab === 'all') return true;
    if (currentTab === 'pending_resolved') return row.category === 'scoring_change' && row.wasPendingRuling === true;
    return row.category === currentTab;
  }

  function renderStats() {
    var el = document.getElementById('scoring-stats');
    if (!el) return;
    var entries = (log && log.entries) || [];
    var pending = entries.filter(function (e) { return e.category === 'os_pending'; }).length;
    var changes = entries.filter(function (e) { return e.category === 'scoring_change'; }).length;
    var resolved = entries.filter(function (e) { return e.category === 'scoring_change' && e.wasPendingRuling === true; }).length;
    var gamesSet = {};
    entries.forEach(function (e) { if (e.gamePk) gamesSet[e.gamePk] = true; });
    var boxes = [
      ['Total Logged', entries.length],
      ['⏳ Pending Rulings', pending],
      ['✏️ Scoring Changes', changes],
      ['✓ Pending → Resolved', resolved],
      ['Games Affected', Object.keys(gamesSet).length],
    ];
    el.innerHTML = boxes.map(function (b) {
      return '<div class="stat-box"><div class="stat-val">' + b[1] + '</div>' +
        '<div class="stat-lbl">' + UI.esc(b[0]) + '</div></div>';
    }).join('');
  }

  function renderTabs() {
    var el = document.getElementById('scoring-tabs');
    if (!el) return;
    el.innerHTML = TABS.map(function (t) {
      return '<button class="tab-btn' + (currentTab === t.id ? ' tab-on' : '') +
        '" data-tab="' + t.id + '">' + UI.esc(t.label) + '</button>';
    }).join('');
    Array.prototype.forEach.call(el.querySelectorAll('.tab-btn'), function (btn) {
      btn.addEventListener('click', function () {
        currentTab = btn.dataset.tab;
        renderTabs();
        renderTable();
      });
    });
  }

  function rowHtml(e) {
    var eventTime = e.eventTimestamp || e.timestamp || '';
    var utcTip = UI.formatUtcIsoSeconds ? UI.formatUtcIsoSeconds(eventTime) : eventTime;
    var batter = (e.batter && typeof e.batter === 'object') ? (e.batter.name || '') : (e.batter || '');
    var pitcher = (e.pitcher && typeof e.pitcher === 'object') ? (e.pitcher.name || '') : (e.pitcher || '');
    var matchup = batter + (pitcher ? ' vs ' + pitcher : '');

    var stateBits = [];
    if (e.balls !== null && e.balls !== undefined && e.strikes !== null && e.strikes !== undefined) {
      stateBits.push(e.balls + '-' + e.strikes);
    }
    if (e.outs !== null && e.outs !== undefined) stateBits.push(e.outs + ' out' + (e.outs === 1 ? '' : 's'));
    if (e.pitchCount) stateBits.push(e.pitchCount + 'p');
    if (e.pitcherPitchCount !== null && e.pitcherPitchCount !== undefined) {
      stateBits.push(e.pitcherPitchCount + ' game P');
    }

    var typeBadge = e.category === 'os_pending'
      ? '<span class="pill pill-review">Pending</span>'
      : (e.wasPendingRuling
        ? '<span class="pill pill-final">Pending → Final</span>'
        : '<span class="pill pill-final">Change</span>');

    var beforeCall = e.category === 'scoring_change'
      ? ((e.from && (e.from.event || e.from.eventType)) || '')
      : (e.label || 'Official Scorer Ruling Pending');
    var beforeDesc = e.category === 'scoring_change'
      ? ((e.from && e.from.description) || (e.beforeState && e.beforeState.description) || '')
      : ((e.beforeState && e.beforeState.description) || e.description || e.reason || '');

    var afterCall = e.category === 'scoring_change'
      ? ((e.to && (e.to.event || e.to.eventType)) || '')
      : 'Pending';
    var afterDesc = e.category === 'scoring_change'
      ? ((e.to && e.to.description) || e.description || '')
      : '';

    var scoreTxt = (e.category === 'scoring_change' && e.scoreBefore &&
      (e.scoreBefore.away !== e.scoreActual.away || e.scoreBefore.home !== e.scoreActual.home))
      ? (fmtScore(e.scoreBefore) + ' → ' + fmtScore(e.scoreActual))
      : fmtScore(e.scoreActual);

    var sourceUrl = ScoringLog.feedUrl(e.gamePk, e.feedTimecode || '');
    var gameLabel = (e.awayAbbr || '') + (e.awayAbbr || e.homeAbbr ? ' @ ' : '') + (e.homeAbbr || '');
    return '<tr>' +
      '<td title="' + UI.esc(utcTip) + '">' +
        '<div>' + UI.esc(UI.formatTimestamp(eventTime) || '—') + '</div>' +
        (utcTip ? '<div class="muted small">' + UI.esc(utcTip) + '</div>' : '') +
      '</td>' +
      '<td>' + (e.gamePk
        ? '<a href="game.html?gamePk=' + encodeURIComponent(e.gamePk) + '">' + UI.esc(gameLabel || ('Game ' + e.gamePk)) + '</a>'
        : UI.esc(gameLabel)) + '</td>' +
      '<td><div>' + UI.esc(UI.inningLabel(e.inning, e.halfInning)) + '</div>' +
        (stateBits.length ? '<div class="muted small">' + UI.esc(stateBits.join(' · ')) + '</div>' : '') + '</td>' +
      '<td>' + UI.esc(matchup) + '</td>' +
      '<td>' + typeBadge + '</td>' +
      '<td><strong>' + UI.esc(beforeCall) + '</strong>' +
        (beforeDesc ? '<div class="muted small">' + UI.esc(beforeDesc) + '</div>' : '') + '</td>' +
      '<td><strong>' + UI.esc(afterCall) + '</strong>' +
        (afterDesc ? '<div class="muted small">' + UI.esc(afterDesc) + '</div>' : '') + '</td>' +
      '<td>' + UI.esc(scoreTxt) + '</td>' +
      '<td>' + (sourceUrl
        ? '<a href="' + UI.esc(sourceUrl) + '" target="_blank" rel="noopener">MLB feed</a>'
        : '') + '</td>' +
    '</tr>';
  }

  function renderTable() {
    var body = document.getElementById('scoring-table-body');
    if (!body) return;
    var rows = ((log && log.entries) || []).filter(matchesTab).sort(ScoringLog.compareNewestFirst);
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="9" class="muted">No matching official-scorer pending rulings or scoring changes logged for ' +
        UI.esc(currentDate) + '. Keep Live Monitor on or open the Replay Feed during live games to capture rulings automatically.</td></tr>';
      return;
    }
    body.innerHTML = rows.map(rowHtml).join('');
  }

  function renderAll() {
    renderStats();
    renderTabs();
    renderTable();
  }

  function downloadFile(filename, content, mime) {
    try {
      var blob = new Blob([content], { type: mime });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (err) {
      setFeedback('Export failed: ' + err.message);
    }
  }

  function exportJson() {
    var payload = {
      v: 1,
      date: currentDate,
      exportedAt: new Date().toISOString(),
      entries: (log && log.entries) || [],
    };
    downloadFile('scoring-log-' + currentDate + '.json', JSON.stringify(payload, null, 2), 'application/json');
  }

  function exportCsv() {
    downloadFile('scoring-log-' + currentDate + '.csv', ScoringLog.toCsv((log && log.entries) || []), 'text/csv;charset=utf-8');
  }

  function goToDate(next) {
    currentDate = next;
    stopMonitor();
    loadCurrentDate();
    syncDateUI();
    renderAll();
    if (monitorOn) scanNow();
  }

  global.ScoringPage = {
    prevDay: function () { goToDate(UI.shiftDate(currentDate, -1)); },
    nextDay: function () { goToDate(UI.shiftDate(currentDate, 1)); },
    today: function () { goToDate(UI.todayStr()); },
    pickDate: function () {
      var picker = document.getElementById('date-picker');
      if (picker && picker.value) goToDate(picker.value);
    },
    scanNow: scanNow,
  };

  document.addEventListener('DOMContentLoaded', init);
})(window);
