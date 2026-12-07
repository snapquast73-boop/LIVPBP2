/* ============================================================================
 * feed-log.js — persistence for every tracked Replay-Feed entry.
 *
 * Two layers, both optional and both fail-open:
 *   1. localStorage (always available on GitHub Pages, survives refresh and
 *      later visits; newest seven dates kept, 500 most-recent rows per date).
 *   2. The optional Node persistence server in server.mjs
 *      (POST/GET /api/feed-log + GET /api/feed-log/stream). On static hosting
 *      these requests simply fail and are ignored.
 *
 * The stored envelope matches the server's contract:
 *   { v: 1, date, savedAt, entries, order, snapshots, irregularities,
 *     grace, settled }
 * Anything malformed is dropped with a console warning rather than guessed.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var PREFIX = 'livpbp_feed_log_';
  var MAX_DATES = 7;
  var MAX_ROWS = 500;
  var SAVE_COALESCE_MS = 1000;

  /**
   * Stable feed ordering: newest event first; ties broken by game, then
   * at-bat, then id, so rows with equal timestamps never shuffle between
   * polls. Mirrors Reviews.compareEntries (this module must not depend on
   * load order, so the comparator is duplicated, not shared).
   */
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

  function emptyLog(dateStr) {
    return {
      v: 1,
      date: dateStr,
      savedAt: Date.now(),
      entries: [],
      order: [],
      snapshots: {},
      irregularities: {},
      grace: {},
      settled: [],
    };
  }

  function entryTime(row) {
    return (row && (row.eventTimestamp || row.timestamp)) || '';
  }

  function compareEntriesNewestFirst(a, b) {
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

  /**
   * Merge two rows for the same id: the newest event state wins, but the
   * "was the Before-review score observed live?" flag is sticky (once true,
   * always true), the first-seen time is the earliest, and the event time is
   * the earliest — so a later poll can never move a row up or down the feed.
   */
  function mergeRow(prev, next) {
    var winner = String(entryTime(next)) >= String(entryTime(prev)) ? next : prev;
    var loser = winner === next ? prev : next;
    var merged = Object.assign({}, winner);
    if (prev.scoreBeforeObserved === true || next.scoreBeforeObserved === true) {
      merged.scoreBeforeObserved = true;
    }
    var seenA = Number(prev.firstSeenAt);
    var seenB = Number(next.firstSeenAt);
    if (Number.isFinite(seenA) && Number.isFinite(seenB)) {
      merged.firstSeenAt = Math.min(seenA, seenB);
    } else if (Number.isFinite(seenA) || Number.isFinite(seenB)) {
      merged.firstSeenAt = Number.isFinite(seenA) ? seenA : seenB;
    }
    var tA = entryTime(prev);
    var tB = entryTime(next);
    if (tA && tB && tA !== tB) {
      var earliest = String(tA) < String(tB) ? tA : tB;
      merged.eventTimestamp = earliest;
      merged.timestamp = earliest;
    } else if (tA || tB) {
      merged.eventTimestamp = tA || tB;
      merged.timestamp = tA || tB;
    }
    void loser;
    return merged;
  }

  function normalize(payload, dateStr) {
    if (!payload || typeof payload !== 'object') return emptyLog(dateStr);
    var entries = Array.isArray(payload.entries) ? payload.entries.filter(function (row) {
      return row && typeof row === 'object' && typeof row.id === 'string';
    }) : [];
    var seen = {};
    var deduped = [];
    entries.forEach(function (row) {
      if (seen[row.id]) return;
      seen[row.id] = true;
      deduped.push(row);
    });
    deduped.sort(compareEntriesNewestFirst);
    return {
      v: 1,
      date: dateStr,
      savedAt: typeof payload.savedAt === 'number' ? payload.savedAt : Date.now(),
      entries: deduped.slice(0, MAX_ROWS),
      order: Array.isArray(payload.order) ? payload.order : [],
      snapshots: (payload.snapshots && typeof payload.snapshots === 'object') ? payload.snapshots : {},
      irregularities: (payload.irregularities && typeof payload.irregularities === 'object')
        ? payload.irregularities : {},
      grace: (payload.grace && typeof payload.grace === 'object') ? payload.grace : {},
      settled: Array.isArray(payload.settled) ? payload.settled : [],
    };
  }

  function readLocal(dateStr) {
    try {
      var raw = localStorage.getItem(PREFIX + dateStr);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.entries)) {
        console.warn('FeedLog: malformed log for', dateStr, '— dropped');
        return null;
      }
      return normalize(parsed, dateStr);
    } catch (err) {
      console.warn('FeedLog: failed to parse log for', dateStr, err);
      return null;
    }
  }

  function writeLocal(log) {
    try {
      localStorage.setItem(PREFIX + log.date, JSON.stringify(normalize(log, log.date)));
      pruneOldDates();
      return true;
    } catch (err) {
      console.warn('FeedLog: failed to save log for', log.date, err);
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
      console.warn('FeedLog: prune failed', err);
    }
  }

  /** Merge two envelopes idempotently (by entry id, newest event state wins). */
  function mergeLogs(a, b) {
    var base = normalize(a || {}, (a && a.date) || (b && b.date) || '');
    var incoming = normalize(b || {}, base.date);
    var byId = {};
    base.entries.concat(incoming.entries).forEach(function (row) {
      var prev = byId[row.id];
      if (!prev) {
        byId[row.id] = row;
      } else {
        byId[row.id] = mergeRow(prev, row);
      }
    });
    var merged = emptyLog(base.date);
    merged.entries = Object.keys(byId).map(function (k) { return byId[k]; });
    merged.entries.sort(compareEntriesNewestFirst);
    merged.entries = merged.entries.slice(0, MAX_ROWS);
    merged.order = base.order.concat(incoming.order.filter(function (k) {
      return base.order.indexOf(k) === -1;
    }));
    merged.snapshots = Object.assign({}, incoming.snapshots, base.snapshots);
    merged.irregularities = Object.assign({}, incoming.irregularities, base.irregularities);
    merged.grace = Object.assign({}, incoming.grace, base.grace);
    merged.settled = base.settled.concat(incoming.settled.filter(function (k) {
      return base.settled.indexOf(k) === -1;
    }));
    merged.savedAt = Date.now();
    return merged;
  }

  /* ---------------------------------------------------------- server bridge */

  // Same-origin persistence endpoints. On GitHub Pages (static hosting) these
  // 404/throw and are ignored; the localStorage layer keeps working.
  var serverAvailable = null; // null = unknown, true/false after first probe
  var saveTimer = null;
  var pendingLog = null;
  var stream = null;
  var streamDate = null;
  var listeners = [];

  function endpoint(pathname) {
    return pathname;
  }

  function probeServer(dateStr) {
    if (serverAvailable !== null) return Promise.resolve(serverAvailable);
    return fetch(endpoint('/api/feed-log?date=' + encodeURIComponent(dateStr)), {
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

  function pushToServer(log) {
    pendingLog = log;
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = null;
      var payload = pendingLog;
      pendingLog = null;
      if (!payload || serverAvailable !== true) return;
      fetch(endpoint('/api/feed-log'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      }).catch(function () { /* static hosting: ignore */ });
    }, SAVE_COALESCE_MS);
  }

  /**
   * Subscribe to the server's live push. `onUpdate(log)` receives the merged
   * envelope. Returns an unsubscribe function; a no-op on static hosting.
   */
  function subscribe(dateStr, onUpdate) {
    listeners.push(onUpdate);
    if (typeof EventSource === 'undefined') return function () {};
    if (stream && streamDate === dateStr) return function () {};
    if (serverAvailable !== true) return function () {};
    if (stream) { try { stream.close(); } catch (err) { /* ignore */ } }
    streamDate = dateStr;
    try {
      stream = new EventSource(endpoint('/api/feed-log/stream?date=' + encodeURIComponent(dateStr)));
      stream.addEventListener('feed-log', function (ev) {
        try {
          var log = normalize(JSON.parse(ev.data), dateStr);
          listeners.forEach(function (fn) { fn(log); });
        } catch (err) {
          console.warn('FeedLog: bad stream frame dropped', err);
        }
      });
      stream.addEventListener('error', function () {
        // EventSource reconnects on its own (server sends retry: 3000).
      });
    } catch (err) {
      console.warn('FeedLog: EventSource unavailable', err);
    }
    return function () {
      if (stream) { try { stream.close(); } catch (err) { /* ignore */ } }
      stream = null;
      streamDate = null;
    };
  }

  /* ---------------------------------------------------------------- public */

  /**
   * Load a date's log. Local first (fast, always available), then the server
   * (asynchronous merge, when one is running).
   */
  function loadDate(dateStr, onMerged) {
    var local = readLocal(dateStr) || emptyLog(dateStr);
    probeServer(dateStr).then(function (remote) {
      if (!remote) {
        if (typeof onMerged === 'function') onMerged(local);
        return;
      }
      var merged = mergeLogs(local, remote);
      writeLocal(merged);
      if (typeof onMerged === 'function') onMerged(merged);
    });
    return local;
  }

  function saveDate(dateStr, log) {
    var envelope = normalize(log, dateStr);
    envelope.savedAt = Date.now();
    writeLocal(envelope);
    pushToServer(envelope);
    return envelope;
  }

  global.FeedLog = {
    loadDate: loadDate,
    saveDate: saveDate,
    mergeLogs: mergeLogs,
    mergeRow: mergeRow,
    normalize: normalize,
    compareEntriesNewestFirst: compareEntriesNewestFirst,
    entryTime: entryTime,
    subscribe: subscribe,
    probeServer: probeServer,
    isServerAvailable: function () { return serverAvailable === true; },
    PREFIX: PREFIX,
    MAX_ROWS: MAX_ROWS,
    MAX_DATES: MAX_DATES,
  };
})(window);
