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
    var peA = (a && typeof a.playEventIndex === 'number') ? a.playEventIndex : (a && typeof a.pitchNumber === 'number' ? a.pitchNumber : -1);
    var peB = (b && typeof b.playEventIndex === 'number') ? b.playEventIndex : (b && typeof b.pitchNumber === 'number' ? b.pitchNumber : -1);
    if (peB !== peA) return peB - peA;
    return String((b && b.id) || '').localeCompare(String((a && a.id) || ''));
  }

  function earliestTimestamp(tA, tB) {
    if (!tA) return tB || '';
    if (!tB) return tA || '';
    if (tA === tB) return tA;
    var msA = Date.parse(tA);
    var msB = Date.parse(tB);
    if (Number.isFinite(msA) && Number.isFinite(msB)) {
      return msA <= msB ? tA : tB;
    }
    return String(tA) <= String(tB) ? tA : tB;
  }

  function pickWinner(prev, next) {
    // A resolved entry (inProgress === false) always supersedes a stale in-progress
    // copy for the same review ID even if event timestamps match or drift slightly.
    if (prev.inProgress === true && next.inProgress === false) return next;
    if (prev.inProgress === false && next.inProgress === true) return prev;
    var msPrev = Date.parse(entryTime(prev));
    var msNext = Date.parse(entryTime(next));
    if (Number.isFinite(msPrev) && Number.isFinite(msNext)) {
      return msNext >= msPrev ? next : prev;
    }
    return String(entryTime(next)) >= String(entryTime(prev)) ? next : prev;
  }

  function snapshotFromEntry(row) {
    if (!row) return null;
    if (!row.description && !row.outcome && !row.scoreActual) return null;
    return {
      score: row.scoreActual ? { away: row.scoreActual.away, home: row.scoreActual.home } : null,
      outs: row.outs === undefined ? null : row.outs,
      balls: row.balls === undefined ? null : row.balls,
      strikes: row.strikes === undefined ? null : row.strikes,
      pitchCount: row.pitchCount === undefined ? null : row.pitchCount,
      pitcherPitchCount: row.pitcherPitchCount === undefined ? null : row.pitcherPitchCount,
      batter: (row.batter && typeof row.batter === 'object') ? (row.batter.name || '') : (row.batter || ''),
      pitcher: (row.pitcher && typeof row.pitcher === 'object') ? (row.pitcher.name || '') : (row.pitcher || ''),
      event: (row.to && row.to.event) || (row.from && row.from.event) || '',
      eventType: (row.to && row.to.eventType) || row.eventType || '',
      description: row.description || '',
      outcome: row.outcome || '',
      timestamp: entryTime(row),
      feedTimecode: row.feedTimecode || '',
    };
  }

  function appendHistory(prev, next) {
    var list = [];
    var seen = {};
    function pushStep(step) {
      if (!step || typeof step !== 'object') return;
      var sig = [step.outcome || '', step.eventType || '', step.description || '',
        step.score ? (step.score.away + '-' + step.score.home) : ''].join('|');
      if (seen[sig]) return;
      seen[sig] = true;
      list.push(step);
    }
    (Array.isArray(prev.history) ? prev.history : []).forEach(pushStep);
    (Array.isArray(next.history) ? next.history : []).forEach(pushStep);
    if (prev.beforeState) pushStep(prev.beforeState);
    if (next.beforeState) pushStep(next.beforeState);
    var pSnap = snapshotFromEntry(prev);
    var nSnap = snapshotFromEntry(next);
    if (pSnap && nSnap && (pSnap.outcome !== nSnap.outcome || pSnap.description !== nSnap.description ||
        pSnap.eventType !== nSnap.eventType)) {
      pushStep(pSnap);
      pushStep(nSnap);
    }
    return list.length > 1 ? list.slice(-10) : (Array.isArray(prev.history) && prev.history.length ? prev.history : undefined);
  }

  /**
   * Merge two rows for the same id: the resolved / newest event state wins,
   * while the "was the Before-review score observed live?" flag is sticky,
   * the initial live-captured `beforeState` is preserved verbatim (never
   * overwritten by a post-ruling poll), multi-step transitions append to
   * `history[]`, and the event timestamp stays anchored to the earliest
   * official value — so a later poll can never move a row up or down the feed.
   */
  function mergeRow(prev, next) {
    var winner = pickWinner(prev, next);
    var loser = winner === next ? prev : next;
    var merged = Object.assign({}, loser, winner);
    if (prev.scoreBeforeObserved === true || next.scoreBeforeObserved === true) {
      merged.scoreBeforeObserved = true;
    }
    // Preserve earliest live-captured pre-ruling official wording & state.
    if (prev.beforeState) {
      merged.beforeState = prev.beforeState;
    } else if (next.beforeState) {
      merged.beforeState = next.beforeState;
    } else if (prev.inProgress === true && next.inProgress === false) {
      merged.beforeState = snapshotFromEntry(prev);
    } else if (next.inProgress === true && prev.inProgress === false) {
      merged.beforeState = snapshotFromEntry(next);
    }
    // For multi-step scoring changes (e.g. double -> error -> single), anchor original `from`.
    if (prev.category === 'scoring_change' && next.category === 'scoring_change' && prev.from) {
      merged.from = prev.from;
      if (prev.wasPendingRuling) merged.wasPendingRuling = true;
    }
    if (winner.afterState) {
      merged.afterState = winner.afterState;
    } else if (merged.inProgress === false && loser.afterState) {
      merged.afterState = loser.afterState;
    }
    var hist = appendHistory(prev, next);
    if (hist) merged.history = hist;

    var seenA = Number(prev.firstSeenAt);
    var seenB = Number(next.firstSeenAt);
    if (Number.isFinite(seenA) && Number.isFinite(seenB)) {
      merged.firstSeenAt = Math.min(seenA, seenB);
    } else if (Number.isFinite(seenA) || Number.isFinite(seenB)) {
      merged.firstSeenAt = Number.isFinite(seenA) ? seenA : seenB;
    }
    var earliest = earliestTimestamp(entryTime(prev), entryTime(next));
    if (earliest) {
      merged.eventTimestamp = earliest;
      merged.timestamp = earliest;
    }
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
    var mergedSnaps = Object.assign({}, base.snapshots);
    Object.keys(incoming.snapshots || {}).forEach(function (gpk) {
      var prevS = mergedSnaps[gpk];
      var nextS = incoming.snapshots[gpk];
      if (prevS && typeof prevS === 'object' && nextS && typeof nextS === 'object') {
        var plays = (prevS.plays || nextS.plays)
          ? Object.assign({}, prevS.plays || {}, nextS.plays || {})
          : undefined;
        mergedSnaps[gpk] = Object.assign({}, prevS, nextS, plays !== undefined ? { plays: plays } : {});
      } else if (nextS !== undefined) {
        mergedSnaps[gpk] = nextS;
      }
    });
    merged.snapshots = mergedSnaps;
    merged.irregularities = Object.assign({}, base.irregularities, incoming.irregularities);
    merged.grace = Object.assign({}, base.grace, incoming.grace);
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
    // Only short-circuit when the server was already confirmed unavailable
    // (static GitHub Pages hosting). When available, always fetch the requested date.
    if (serverAvailable === false) return Promise.resolve(null);
    return fetch(endpoint('/api/feed-log?date=' + encodeURIComponent(dateStr)), {
      headers: { Accept: 'application/json' },
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (payload) {
      var valid = !!(payload && payload.v === 1);
      if (serverAvailable === null) serverAvailable = valid;
      return valid ? payload : null;
    }).catch(function () {
      if (serverAvailable === null) serverAvailable = false;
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

  /**
   * Re-sort only when the canonical order actually changed.
   *
   * The feeds re-render on a 3–5 s poll. Rewriting a list while someone is
   * reading (or scrolling) it is what made the feed look like it was jumping
   * around, even after the sort key itself was fixed. The renderer keeps the
   * DOM untouched unless the ORDER of rows changed — a poll that adds nothing
   * new is now invisible.
   *
   * `prevIds` is the id sequence currently painted; returns true when the
   * caller must repaint.
   */
  function orderChanged(prevIds, rows) {
    if (!Array.isArray(prevIds) || prevIds.length !== rows.length) return true;
    for (var i = 0; i < rows.length; i += 1) {
      if (prevIds[i] !== String((rows[i] && rows[i].id) || '')) return true;
    }
    return false;
  }

  global.FeedLog = {
    loadDate: loadDate,
    saveDate: saveDate,
    mergeLogs: mergeLogs,
    mergeRow: mergeRow,
    normalize: normalize,
    compareEntriesNewestFirst: compareEntriesNewestFirst,
    orderChanged: orderChanged,
    entryTime: entryTime,
    subscribe: subscribe,
    probeServer: probeServer,
    isServerAvailable: function () { return serverAvailable === true; },
    PREFIX: PREFIX,
    MAX_ROWS: MAX_ROWS,
    MAX_DATES: MAX_DATES,
  };
})(window);
