/* ============================================================================
 * scoring-log.js — dedicated, persistent log for the Official Scorer.
 *
 * Kept deliberately SEPARATE from the Replay Feed alert system:
 *   - it has its own localStorage namespace (`livpbp_scoring_log_`), so it
 *     shares nothing with the feed log, its snapshots or the alert sound;
 *   - it is written from the same live MLB StatsAPI poll, but the write path
 *     is one-way (rows flow into the log) and a failure here can never block,
 *     reorder or silence the alert feed;
 *   - it never plays a sound and never raises a notification.
 *
 * What it records, timestamped to the second, straight from the official feed:
 *   kind "pending" — an at-bat whose official scorer ruling is still pending
 *                    (os_ruling_pending_primary / os_ruling_pending_prior
 *                    event types; the play's outcome is not final until the
 *                    scorer rules);
 *   kind "change"  — an at-bat/play whose official classification changed
 *                    between two observations (hit <-> error <-> FC, …);
 *                    detected by diffing consecutive snapshots in reviews.js.
 *
 * Persistence: one log per date in localStorage (newest seven dates kept, up
 * to 1000 rows per date), so a website refresh restores the full pending /
 * changes history before the first poll runs. Anything malformed is dropped
 * with a console warning rather than guessed. Entries carry the EVENT time in
 * `timestamp` (used for ordering, newest first) and the time the browser
 * logged them in `loggedAt` (kept for audit, never used for ordering).
 * ==========================================================================*/
(function (global) {
  'use strict';

  var PREFIX = 'livpbp_scoring_log_';
  var MAX_DATES = 7;
  var MAX_ROWS = 1000;

  function compareEntries(a, b) {
    var ta = String((a && a.timestamp) || '');
    var tb = String((b && b.timestamp) || '');
    if (ta !== tb) return tb.localeCompare(ta);
    var ga = String((a && a.gamePk) || '');
    var gb = String((b && b.gamePk) || '');
    if (ga !== gb) return ga.localeCompare(gb);
    var ia = a && typeof a.atBatIndex === 'number' ? a.atBatIndex : null;
    var ib = b && typeof b.atBatIndex === 'number' ? b.atBatIndex : null;
    if (ia !== ib) {
      if (ia === null) return 1;
      if (ib === null) return -1;
      return ib - ia;
    }
    return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
  }

  /** Whitelist of fields kept per entry — bounds storage and payload risk. */
  function slim(row, kind) {
    return {
      id: row.id,
      kind: kind,
      category: row.category,
      gamePk: row.gamePk,
      awayAbbr: row.awayAbbr || '',
      homeAbbr: row.homeAbbr || '',
      inning: row.inning,
      halfInning: row.halfInning,
      atBatIndex: typeof row.atBatIndex === 'number' ? row.atBatIndex : null,
      label: row.label || '',
      description: row.description || row.reason || '',
      from: row.from ? { event: row.from.event || '', eventType: row.from.eventType || '',
        isOut: row.from.isOut } : null,
      to: row.to ? { event: row.to.event || '', eventType: row.to.eventType || '',
        isOut: row.to.isOut } : null,
      batter: (row.batter && typeof row.batter === 'object')
        ? (row.batter.name || '') : (row.batter || ''),
      pitcher: (row.pitcher && typeof row.pitcher === 'object')
        ? (row.pitcher.name || '') : (row.pitcher || ''),
      scoreBefore: row.scoreBefore || null,
      scoreActual: row.scoreActual || null,
      note: row.note || '',
      timestamp: row.timestamp || '',
      loggedAt: row.loggedAt || new Date().toISOString(),
    };
  }

  function normalize(payload, dateStr) {
    if (!payload || typeof payload !== 'object') return emptyLog(dateStr);
    var entries = Array.isArray(payload.entries) ? payload.entries.filter(function (row) {
      return row && typeof row === 'object' && typeof row.id === 'string' &&
        (row.kind === 'pending' || row.kind === 'change');
    }) : [];
    var seen = {};
    var deduped = [];
    entries.forEach(function (row) {
      if (seen[row.id]) return;
      seen[row.id] = true;
      deduped.push(row);
    });
    deduped.sort(compareEntries);
    return {
      v: 1,
      date: dateStr,
      savedAt: typeof payload.savedAt === 'number' ? payload.savedAt : Date.now(),
      entries: deduped.slice(0, MAX_ROWS),
    };
  }

  function emptyLog(dateStr) {
    return { v: 1, date: dateStr, savedAt: Date.now(), entries: [] };
  }

  function readLocal(dateStr) {
    try {
      var raw = localStorage.getItem(PREFIX + dateStr);
      if (!raw) return emptyLog(dateStr);
      return normalize(JSON.parse(raw), dateStr);
    } catch (err) {
      console.warn('ScoringLog: malformed log for', dateStr, '— dropped', err);
      return emptyLog(dateStr);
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
      keys.sort();
      while (keys.length > MAX_DATES) {
        localStorage.removeItem(keys.shift());
      }
    } catch (err) { /* localStorage unavailable — nothing to prune */ }
  }

  function load(dateStr) {
    return readLocal(dateStr);
  }

  /** Merge new pending/change rows into the persistent log. Returns the log. */
  function record(dateStr, rows) {
    var log = readLocal(dateStr);
    var byId = {};
    log.entries.forEach(function (row) { byId[row.id] = row; });
    (rows || []).forEach(function (row) {
      if (!row || !row.id) return;
      var kind = row.category === 'os_pending' ? 'pending'
        : (row.category === 'scoring_change' ? 'change' : null);
      if (!kind) return;
      // First observation wins for the event fields; loggedAt refreshes.
      if (!byId[row.id]) byId[row.id] = slim(row, kind);
    });
    log.entries = Object.keys(byId).map(function (k) { return byId[k]; });
    log.entries.sort(compareEntries);
    if (log.entries.length > MAX_ROWS) log.entries = log.entries.slice(0, MAX_ROWS);
    log.savedAt = Date.now();
    writeLocal(log);
    return log;
  }

  global.ScoringLog = {
    load: load,
    record: record,
    compareEntries: compareEntries,
    MAX_ROWS: MAX_ROWS,
  };
})(typeof window !== 'undefined' ? window : this);
