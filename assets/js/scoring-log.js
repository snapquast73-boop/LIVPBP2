/* ============================================================================
 * scoring-log.js — separate, persistent log for Official Scoring pending
 * rulings and Official Scoring Changes.
 *
 * This subsystem is intentionally isolated from the alert feed (FeedLog):
 *   - its own localStorage prefix (`livpbp_scoring_log_`), so a scoring-log
 *     write or clear can never corrupt, pause, or reorder the alert feed;
 *   - its own optional server endpoints (`/api/scoring-log` and
 *     `/api/scoring-log/stream`, stored in `data/scoring-log-*.json` when
 *     `server.mjs` is running — fails open silently on static GitHub Pages);
 *   - its own envelope ({ v: 1, date, savedAt, entries, clearedIds }),
 *     newest 30 dates kept, 500 most-recent rows per date;
 *   - preserves exact official Before & After wording (`from`, `to`,
 *     `beforeState`, `afterState`) and multi-step `history[]`;
 *   - entries are sorted deterministically by official event time
 *     (`about.endTime`/`startTime` or `playEvents[i]` time), newest first;
 *   - every row carries the official game feed URL for manual review.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var PREFIX = 'livpbp_scoring_log_';
  var MAX_DATES = 30;
  var MAX_ROWS = 500;
  var SAVE_COALESCE_MS = 1200;

  function isScoringEntry(row) {
    return !!(row && (row.category === 'os_pending' || row.category === 'scoring_change'));
  }

  function entryTime(row) {
    return (row && (row.eventTimestamp || row.timestamp)) || '';
  }

  function compareNewestFirst(a, b) {
    var ta = Date.parse(entryTime(a));
    var tb = Date.parse(entryTime(b));
    if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) return tb - ta;
    if (Number.isFinite(tb) && !Number.isFinite(ta)) return 1;
    if (Number.isFinite(ta) && !Number.isFinite(tb)) return -1;
    var cmp = String(entryTime(b)).localeCompare(String(entryTime(a)));
    if (cmp !== 0) return cmp;
    var gDiff = Number((b && b.gamePk) || 0) - Number((a && a.gamePk) || 0);
    if (gDiff !== 0) return gDiff;
    var abDiff = Number((b && b.atBatIndex) || 0) - Number((a && a.atBatIndex) || 0);
    if (abDiff !== 0) return abDiff;
    return String((b && b.id) || '').localeCompare(String((a && a.id) || ''));
  }

  function earliestTimestamp(tA, tB) {
    if (!tA) return tB || '';
    if (!tB) return tA || '';
    if (tA === tB) return tA;
    var msA = Date.parse(tA);
    var msB = Date.parse(tB);
    if (Number.isFinite(msA) && Number.isFinite(msB)) return msA <= msB ? tA : tB;
    return String(tA) <= String(tB) ? tA : tB;
  }

  function emptyLog(dateStr) {
    return { v: 1, date: dateStr, savedAt: Date.now(), entries: [], clearedIds: [] };
  }

  function normalize(payload, dateStr) {
    if (!payload || typeof payload !== 'object') return emptyLog(dateStr);
    var entries = Array.isArray(payload.entries) ? payload.entries.filter(function (row) {
      return row && typeof row === 'object' && typeof row.id === 'string' && isScoringEntry(row);
    }) : [];
    var seen = {};
    var deduped = [];
    entries.forEach(function (row) {
      if (seen[row.id]) return;
      seen[row.id] = true;
      deduped.push(row);
    });
    deduped.sort(compareNewestFirst);
    var cleared = Array.isArray(payload.clearedIds)
      ? payload.clearedIds.filter(function (id) { return typeof id === 'string' && id; })
      : [];
    var clearedSet = {};
    var clearedDeduped = [];
    cleared.forEach(function (id) {
      if (!clearedSet[id]) { clearedSet[id] = true; clearedDeduped.push(id); }
    });
    return {
      v: 1,
      date: dateStr,
      savedAt: typeof payload.savedAt === 'number' ? payload.savedAt : Date.now(),
      entries: deduped.slice(0, MAX_ROWS),
      clearedIds: clearedDeduped.slice(-MAX_ROWS),
    };
  }

  /**
   * Merge two scoring rows with the same id while anchoring the earliest
   * official event timestamp, preserving original `from`/`beforeState` wording,
   * preferring resolved rulings over pending, and recording multi-step `history[]`.
   */
  function mergeRow(prev, next) {
    var msPrev = Date.parse(entryTime(prev));
    var msNext = Date.parse(entryTime(next));
    var winner = (Number.isFinite(msPrev) && Number.isFinite(msNext))
      ? (msNext >= msPrev ? next : prev)
      : (String(entryTime(next)) >= String(entryTime(prev)) ? next : prev);
    if (prev.category === 'os_pending' && next.category === 'scoring_change') winner = next;
    if (prev.inProgress === true && next.inProgress === false) winner = next;
    var loser = winner === next ? prev : next;
    var merged = Object.assign({}, loser, winner);

    if (prev.beforeState) merged.beforeState = prev.beforeState;
    else if (next.beforeState) merged.beforeState = next.beforeState;

    if (prev.category === 'scoring_change' && next.category === 'scoring_change' && prev.from) {
      merged.from = prev.from;
    }
    if (prev.wasPendingRuling || next.wasPendingRuling) {
      merged.wasPendingRuling = true;
    }

    var history = [];
    var histSeen = {};
    function pushStep(step) {
      if (!step || typeof step !== 'object') return;
      var sig = [step.eventType || '', step.event || '', step.description || ''].join('|');
      if (!sig.replace(/\|/g, '') || histSeen[sig]) return;
      histSeen[sig] = true;
      history.push(step);
    }
    (Array.isArray(prev.history) ? prev.history : []).forEach(pushStep);
    (Array.isArray(next.history) ? next.history : []).forEach(pushStep);
    if (prev.from) pushStep(prev.from);
    if (prev.to) pushStep(prev.to);
    if (next.from) pushStep(next.from);
    if (next.to) pushStep(next.to);
    if (history.length > 1) merged.history = history.slice(-10);

    var earliest = earliestTimestamp(entryTime(prev), entryTime(next));
    if (earliest) {
      merged.eventTimestamp = earliest;
      merged.timestamp = earliest;
    }
    return merged;
  }

  function readLocal(dateStr) {
    try {
      var raw = localStorage.getItem(PREFIX + dateStr);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.entries)) {
        console.warn('ScoringLog: malformed log for', dateStr, '— dropped');
        return null;
      }
      return normalize(parsed, dateStr);
    } catch (err) {
      console.warn('ScoringLog: failed to parse log for', dateStr, err);
      return null;
    }
  }

  function writeLocal(log) {
    try {
      localStorage.setItem(PREFIX + log.date, JSON.stringify(normalize(log, log.date)));
      pruneOldDates();
      return true;
    } catch (err) {
      console.warn('ScoringLog: failed to save log for', log.date, err);
      return false;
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
    } catch (err) {
      console.warn('ScoringLog: prune failed', err);
    }
  }

  /** List all locally persisted scoring-log dates (newest first). */
  function listSavedDates() {
    try {
      var out = [];
      for (var i = 0; i < localStorage.length; i += 1) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) {
          var d = k.slice(PREFIX.length);
          if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
            var env = readLocal(d);
            out.push({ date: d, count: env ? env.entries.length : 0 });
          }
        }
      }
      out.sort(function (a, b) { return b.date.localeCompare(a.date); });
      return out;
    } catch (_) {
      return [];
    }
  }

  /** Merge two scoring envelopes idempotently (by entry id, preserving history). */
  function mergeLogs(a, b, options) {
    var opts = options || {};
    var base = normalize(a || {}, (a && a.date) || (b && b.date) || '');
    var incoming = normalize(b || {}, base.date);
    var clearedMap = {};
    base.clearedIds.concat(incoming.clearedIds).forEach(function (id) { clearedMap[id] = true; });
    var respectCleared = opts.respectCleared === true;

    var byId = {};
    base.entries.concat(incoming.entries).forEach(function (row) {
      if (respectCleared && clearedMap[row.id]) return;
      var prev = byId[row.id];
      byId[row.id] = prev ? mergeRow(prev, row) : row;
    });
    var merged = emptyLog(base.date);
    merged.entries = Object.keys(byId).map(function (k) { return byId[k]; });
    merged.entries.sort(compareNewestFirst);
    merged.entries = merged.entries.slice(0, MAX_ROWS);
    merged.clearedIds = Object.keys(clearedMap).slice(-MAX_ROWS);
    merged.savedAt = Date.now();
    return merged;
  }

  /* ---------------------------------------------- optional server bridge */

  var serverAvailable = null; // null = unknown, true/false after first probe
  var saveTimer = null;
  var pendingPayload = null;
  var stream = null;
  var streamDate = null;
  var streamListeners = [];

  function probeServer(dateStr) {
    if (serverAvailable === false) return Promise.resolve(null);
    if (typeof fetch !== 'function') {
      serverAvailable = false;
      return Promise.resolve(null);
    }
    return fetch('/api/scoring-log?date=' + encodeURIComponent(dateStr), {
      headers: { Accept: 'application/json' },
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (payload) {
      var valid = !!(payload && payload.v === 1 && Array.isArray(payload.entries));
      if (serverAvailable === null) serverAvailable = valid;
      return valid ? payload : null;
    }).catch(function () {
      if (serverAvailable === null) serverAvailable = false;
      return null;
    });
  }

  function pushToServer(log) {
    pendingPayload = log;
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      var payload = pendingPayload;
      pendingPayload = null;
      if (!payload || serverAvailable !== true || typeof fetch !== 'function') return;
      fetch('/api/scoring-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      }).catch(function () { /* static hosting: fail open */ });
    }, SAVE_COALESCE_MS);
  }

  function subscribe(dateStr, onUpdate) {
    if (typeof onUpdate === 'function') streamListeners.push(onUpdate);
    if (typeof EventSource === 'undefined' || serverAvailable !== true) return function () {};
    if (stream && streamDate === dateStr) return function () {};
    if (stream) { try { stream.close(); } catch (_) { /* ignore */ } }
    streamDate = dateStr;
    try {
      stream = new EventSource('/api/scoring-log/stream?date=' + encodeURIComponent(dateStr));
      stream.addEventListener('scoring-log', function (ev) {
        try {
          var incoming = normalize(JSON.parse(ev.data), dateStr);
          streamListeners.forEach(function (fn) { fn(incoming); });
        } catch (err) {
          console.warn('ScoringLog: bad stream frame dropped', err);
        }
      });
    } catch (_) { /* ignore */ }
    return function () {
      if (stream) { try { stream.close(); } catch (_) { /* ignore */ } }
      stream = null;
      streamDate = null;
    };
  }

  /** Cross-tab localStorage listener for a given date (fail-open). */
  function onStorageChange(callback) {
    if (typeof global.addEventListener !== 'function' || typeof callback !== 'function') {
      return function () {};
    }
    var handler = function (ev) {
      if (!ev || !ev.key || ev.key.indexOf(PREFIX) !== 0) return;
      var dateStr = ev.key.slice(PREFIX.length);
      var env = readLocal(dateStr) || emptyLog(dateStr);
      callback(dateStr, env);
    };
    global.addEventListener('storage', handler);
    return function () {
      try { global.removeEventListener('storage', handler); } catch (_) { /* ignore */ }
    };
  }

  /* ---------------------------------------------------------------- public */

  function loadDate(dateStr, onMerged) {
    var local = readLocal(dateStr) || emptyLog(dateStr);
    if (typeof onMerged === 'function') {
      probeServer(dateStr).then(function (remote) {
        if (!remote) {
          onMerged(local);
          return;
        }
        var merged = mergeLogs(local, remote, { respectCleared: true });
        writeLocal(merged);
        onMerged(merged);
      });
    }
    return local;
  }

  function saveDate(dateStr, log) {
    var envelope = normalize(log, dateStr);
    envelope.savedAt = Date.now();
    writeLocal(envelope);
    pushToServer(envelope);
    return envelope;
  }

  /**
   * Fail-open isolated mirror helper: merge only scoring rows (`os_pending`
   * and `scoring_change`) for `dateStr`, skipping any row the user explicitly
   * cleared on this browser. Never throws.
   */
  function recordBatch(dateStr, rows) {
    try {
      if (!dateStr || !Array.isArray(rows)) return readLocal(dateStr) || emptyLog(dateStr);
      var scoringOnly = rows.filter(isScoringEntry);
      var current = readLocal(dateStr) || emptyLog(dateStr);
      if (!scoringOnly.length) return current;
      var merged = mergeLogs(current, { v: 1, date: dateStr, entries: scoringOnly }, { respectCleared: true });
      return saveDate(dateStr, merged);
    } catch (err) {
      console.warn('ScoringLog: recordBatch failed', err);
      return emptyLog(dateStr || '');
    }
  }

  /**
   * Clear a date's entries and remember their IDs so the very next live poll
   * does not immediately re-add rows the user just dismissed. Pass
   * `allowRediscover: true` to clear the dismissed list as well.
   */
  function clearDate(dateStr, options) {
    var opts = options || {};
    var current = readLocal(dateStr) || emptyLog(dateStr);
    var dismissed = opts.allowRediscover === true
      ? []
      : current.clearedIds.concat(current.entries.map(function (e) { return e.id; }));
    var next = { v: 1, date: dateStr, entries: [], clearedIds: dismissed };
    return saveDate(dateStr, next);
  }

  /** Strict fail-closed JSON import (validates rows via `normalize`). */
  function importJson(rawText, fallbackDate) {
    var parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) {
      throw new Error('Scoring log JSON must be an object with an entries array.');
    }
    var dateStr = (typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date))
      ? parsed.date
      : fallbackDate;
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      throw new Error('Valid YYYY-MM-DD date is required.');
    }
    var incoming = normalize({ v: 1, date: dateStr, entries: parsed.entries, clearedIds: [] }, dateStr);
    var existing = readLocal(dateStr) || emptyLog(dateStr);
    // Explicit user import re-admits imported IDs even if previously cleared.
    var importedIds = {};
    incoming.entries.forEach(function (e) { importedIds[e.id] = true; });
    existing.clearedIds = existing.clearedIds.filter(function (id) { return !importedIds[id]; });
    var merged = mergeLogs(existing, incoming, { respectCleared: false });
    return { date: dateStr, imported: incoming.entries.length, log: saveDate(dateStr, merged) };
  }

  function csvCell(val) {
    var s = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function fmtScoreCsv(score) {
    if (!score || (score.away === null && score.home === null)) return '';
    return (score.away === null ? '' : score.away) + '-' + (score.home === null ? '' : score.home);
  }

  /** Export entries to RFC 4180 CSV with an official MLB source URL on every row. */
  function toCsv(entries) {
    var cols = [
      'eventTimestamp', 'feedTimestamp', 'detectedAt', 'gamePk', 'matchup',
      'inning', 'halfInning', 'atBatIndex', 'outs', 'pitchCount',
      'batter', 'pitcher', 'category', 'wasPendingRuling',
      'beforeCall', 'beforeWording', 'afterCall', 'afterWording',
      'scoreBefore', 'scoreAfter', 'officialSourceUrl',
    ];
    var lines = [cols.join(',')];
    (entries || []).slice().sort(compareNewestFirst).forEach(function (e) {
      var batter = (e.batter && typeof e.batter === 'object') ? (e.batter.name || '') : (e.batter || '');
      var pitcher = (e.pitcher && typeof e.pitcher === 'object') ? (e.pitcher.name || '') : (e.pitcher || '');
      var beforeCall = e.category === 'scoring_change'
        ? ((e.from && (e.from.event || e.from.eventType)) || '')
        : (e.label || '');
      var beforeWording = e.category === 'scoring_change'
        ? ((e.from && e.from.description) || (e.beforeState && e.beforeState.description) || '')
        : ((e.beforeState && e.beforeState.description) || e.description || e.reason || '');
      var afterCall = e.category === 'scoring_change'
        ? ((e.to && (e.to.event || e.to.eventType)) || '')
        : 'Pending';
      var afterWording = e.category === 'scoring_change'
        ? ((e.to && e.to.description) || e.description || '')
        : '';
      var row = [
        entryTime(e),
        e.feedTimestamp || '',
        e.detectedAt || '',
        e.gamePk === undefined || e.gamePk === null ? '' : e.gamePk,
        (e.awayAbbr || '') + (e.awayAbbr || e.homeAbbr ? ' @ ' : '') + (e.homeAbbr || ''),
        e.inning === undefined || e.inning === null ? '' : e.inning,
        e.halfInning || '',
        e.atBatIndex === undefined || e.atBatIndex === null ? '' : e.atBatIndex,
        e.outs === undefined || e.outs === null ? '' : e.outs,
        e.pitchCount === undefined || e.pitchCount === null ? '' : e.pitchCount,
        batter,
        pitcher,
        e.category || '',
        e.wasPendingRuling ? 'true' : 'false',
        beforeCall,
        beforeWording,
        afterCall,
        afterWording,
        fmtScoreCsv(e.scoreBefore),
        fmtScoreCsv(e.scoreActual),
        feedUrl(e.gamePk, e.feedTimecode || ''),
      ];
      lines.push(row.map(csvCell).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  /** Official feed URL for a game — the per-row source link. */
  function feedUrl(gamePk, timecode) {
    if (gamePk === undefined || gamePk === null || gamePk === '') return '';
    var base = 'https://statsapi.mlb.com/api/v1.1/game/' + encodeURIComponent(gamePk) + '/feed/live';
    if (timecode) return base + '?timecode=' + encodeURIComponent(timecode);
    return base;
  }

  global.ScoringLog = {
    loadDate: loadDate,
    saveDate: saveDate,
    recordBatch: recordBatch,
    clearDate: clearDate,
    mergeLogs: mergeLogs,
    mergeRow: mergeRow,
    normalize: normalize,
    isScoringEntry: isScoringEntry,
    compareNewestFirst: compareNewestFirst,
    listSavedDates: listSavedDates,
    importJson: importJson,
    toCsv: toCsv,
    feedUrl: feedUrl,
    probeServer: probeServer,
    subscribe: subscribe,
    onStorageChange: onStorageChange,
    isServerAvailable: function () { return serverAvailable === true; },
    PREFIX: PREFIX,
    MAX_ROWS: MAX_ROWS,
    MAX_DATES: MAX_DATES,
  };
})(window);
