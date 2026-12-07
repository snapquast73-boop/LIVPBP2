/* ============================================================================
 * scoring-log.js — separate, persistent log for Official Scoring pending
 * rulings and Official Scoring Changes.
 *
 * This is intentionally separate from the alert feed (FeedLog):
 *   - its own localStorage prefix (`livpbp_scoring_log_`), so a scoring-log
 *     write can never corrupt or reorder the alert feed, and vice versa;
 *   - its own envelope ({ v: 1, date, savedAt, entries }), newest 30 dates
 *     kept, 500 most-recent rows per date;
 *   - entries are sorted by official event time (about.endTime/startTime),
 *     newest first, with the same stable tie-breakers as the feed;
 *   - every row carries the official game feed URL for manual review.
 *
 * The Replay Feed dual-writes scoring entries here (inside try/catch, so a
 * scoring-log failure never breaks the alert scan) and renders them in the
 * dedicated "Official Scoring — Pending & Changes" section. The log survives
 * a page refresh because it lives in localStorage; on GitHub Pages there is
 * no server layer (server.mjs does not run there), and this module fails open
 * the same way FeedLog does.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var PREFIX = 'livpbp_scoring_log_';
  var MAX_DATES = 30;
  var MAX_ROWS = 500;

  function isScoringEntry(row) {
    return row && (row.category === 'os_pending' || row.category === 'scoring_change');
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

  function emptyLog(dateStr) {
    return { v: 1, date: dateStr, savedAt: Date.now(), entries: [] };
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
    return {
      v: 1,
      date: dateStr,
      savedAt: typeof payload.savedAt === 'number' ? payload.savedAt : Date.now(),
      entries: deduped.slice(0, MAX_ROWS),
    };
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

  /** Merge two scoring envelopes idempotently (by entry id, newest wins). */
  function mergeLogs(a, b) {
    var base = normalize(a || {}, (a && a.date) || (b && b.date) || '');
    var incoming = normalize(b || {}, base.date);
    var byId = {};
    base.entries.concat(incoming.entries).forEach(function (row) {
      var prev = byId[row.id];
      if (!prev || String(entryTime(row)) >= String(entryTime(prev))) byId[row.id] = row;
    });
    var merged = emptyLog(base.date);
    merged.entries = Object.keys(byId).map(function (k) { return byId[k]; });
    merged.entries.sort(compareNewestFirst);
    merged.entries = merged.entries.slice(0, MAX_ROWS);
    merged.savedAt = Date.now();
    return merged;
  }

  function loadDate(dateStr) {
    return readLocal(dateStr) || emptyLog(dateStr);
  }

  function saveDate(dateStr, log) {
    var envelope = normalize(log, dateStr);
    envelope.savedAt = Date.now();
    writeLocal(envelope);
    return envelope;
  }

  /** Official feed URL for a game — the per-row source link. */
  function feedUrl(gamePk) {
    if (gamePk === undefined || gamePk === null || gamePk === '') return '';
    return 'https://statsapi.mlb.com/api/v1.1/game/' + encodeURIComponent(gamePk) + '/feed/live';
  }

  global.ScoringLog = {
    loadDate: loadDate,
    saveDate: saveDate,
    mergeLogs: mergeLogs,
    normalize: normalize,
    isScoringEntry: isScoringEntry,
    compareNewestFirst: compareNewestFirst,
    feedUrl: feedUrl,
    PREFIX: PREFIX,
    MAX_ROWS: MAX_ROWS,
    MAX_DATES: MAX_DATES,
  };
})(window);
