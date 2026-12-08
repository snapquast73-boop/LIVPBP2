/* ============================================================================
 * api.js — MLB StatsAPI client.
 *
 * Every endpoint used here was verified against the live public API
 * (statsapi.mlb.com) on 2026-11-20; the request/response shapes and the source
 * links are recorded in docs/verification-report.md.
 *
 * The API is keyless and sends CORS headers, so a static GitHub Pages site can
 * call it directly from the browser. See docs/api-compliance.md for the terms
 * this client is written to respect.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var BASE_V1 = 'https://statsapi.mlb.com/api/v1';
  var BASE_V11 = 'https://statsapi.mlb.com/api/v1.1';
  var SPORT_ID = 1;
  var DEFAULT_TIMEOUT_MS = 15000;
  var DEFAULT_QUIET_MS = 60000;

  // Set when the API answers HTTP 429. While a quiet period is in effect no
  // request is issued at all, so a host that asked us to slow down never sees
  // a retry storm from this page.
  var quietUntil = 0;
  var memo = new Map();
  var lastRttMs = null;

  function now() {
    return Date.now();
  }

  function lastRequestRttMs() {
    return lastRttMs;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function quietRemainingMs() {
    return Math.max(0, quietUntil - now());
  }

  /**
   * fetch + parse JSON with a hard timeout, one retry, and 429 backoff.
   * Optional `cacheKey`/`ttl` memoize a response in memory for `ttl` ms
   * (used for the game-status registry and player season stats).
   */
  async function request(url, options) {
    var opts = options || {};
    var timeout = opts.timeout || DEFAULT_TIMEOUT_MS;
    var retries = opts.retries === undefined ? 1 : opts.retries;
    var cacheKey = opts.cacheKey || null;
    var ttl = opts.ttl || 0;

    if (cacheKey && ttl) {
      var hit = memo.get(cacheKey);
      if (hit && now() - hit.at < ttl) return hit.value;
    }
    if (quietRemainingMs() > 0) {
      throw new Error('StatsAPI quiet period after HTTP 429 (' +
        Math.ceil(quietRemainingMs() / 1000) + 's left)');
    }

    var attempt = 0;
    var lastError = null;
    while (attempt <= retries) {
      attempt += 1;
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, timeout) : null;
      try {
        var reqStart = now();
        var res = await fetch(url, {
          mode: 'cors',
          cache: 'no-store',
          signal: controller ? controller.signal : undefined,
        });

        if (res.status === 429) {
          var retryAfter = Number(res.headers.get('Retry-After'));
          var waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(Math.max(retryAfter * 1000, 1000), 300000)
            : DEFAULT_QUIET_MS;
          quietUntil = now() + waitMs;
          throw new Error('StatsAPI rate limited (HTTP 429); quiet for ' +
            Math.round(waitMs / 1000) + 's');
        }
        if (!res.ok) {
          throw new Error('StatsAPI ' + res.status + ' for ' + url);
        }

        var value = await res.json();
        lastRttMs = Math.max(0, now() - reqStart);
        if (cacheKey) memo.set(cacheKey, { at: now(), value: value });
        return value;
      } catch (err) {
        lastError = err;
        if (quietRemainingMs() > 0) break;
        if (attempt > retries) break;
        await sleep(350 * attempt);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastError || new Error('StatsAPI request failed for ' + url);
  }

  function getSchedule(dateStr, options) {
    var opts = options || {};
    var params = ['sportId=' + SPORT_ID, 'date=' + encodeURIComponent(dateStr)];
    if (opts.hydrate) params.push('hydrate=' + encodeURIComponent(opts.hydrate));
    if (opts.fields) params.push('fields=' + encodeURIComponent(opts.fields));
    return request(BASE_V1 + '/schedule?' + params.join('&'), opts);
  }

  /**
   * Lean "is anything under review?" sweep for a whole slate.
   * Verified `fields` projection — no hydrations, status only.
   */
  function getScheduleStatus(dateStr) {
    return request(BASE_V1 + '/schedule?sportId=' + SPORT_ID +
      '&date=' + encodeURIComponent(dateStr) +
      '&fields=' + encodeURIComponent(
        'dates,games,gamePk,status,abstractGameState,codedGameState,detailedState,' +
        'statusCode,reason,startTimeTBD,abstractGameCode,teams,away,home,team,id,abbreviation,' +
        // scoreboard.js reads g.flags.inReview from this sweep; without these
        // leaf names the projection strips `flags` and that check is dead.
        'flags,inReview'
      ), { retries: 0, timeout: 10000 });
  }

  function getGameLive(gamePk, options) {
    var opts = options || {};
    var qs = opts.fields ? '?fields=' + encodeURIComponent(opts.fields) : '';
    return request(BASE_V11 + '/game/' + encodeURIComponent(gamePk) + '/feed/live' + qs, opts);
  }

  /**
   * Incremental RFC 6902 JSON Patch stream for a game feed from `startTimecode`
   * ("YYYYMMDD_HHMMSS" UTC, taken from `feed.metaData.timeStamp`).
   * Verified live on 2026-12-07 against games 824027 and 823088.
   */
  function getGameDiffPatch(gamePk, startTimecode, options) {
    var opts = options || {};
    var params = ['startTimecode=' + encodeURIComponent(startTimecode)];
    if (opts.endTimecode) params.push('endTimecode=' + encodeURIComponent(opts.endTimecode));
    var reqOpts = Object.assign({ retries: 0, timeout: 10000 }, opts);
    return request(BASE_V11 + '/game/' + encodeURIComponent(gamePk) +
      '/feed/live/diffPatch?' + params.join('&'), reqOpts);
  }

  /** Official list of historical UTC timecodes ("YYYYMMDD_HHMMSS") for a game. */
  function getGameTimestamps(gamePk, options) {
    return request(BASE_V11 + '/game/' + encodeURIComponent(gamePk) +
      '/feed/live/timestamps', options || {});
  }

  /** Historical snapshot of a game feed at an exact official UTC timecode. */
  function getGameLiveAtTimecode(gamePk, timecode, options) {
    var opts = options || {};
    var params = ['timecode=' + encodeURIComponent(timecode)];
    if (opts.fields) params.push('fields=' + encodeURIComponent(opts.fields));
    return request(BASE_V11 + '/game/' + encodeURIComponent(gamePk) +
      '/feed/live?' + params.join('&'), opts);
  }

  /* --------------------------------------------------- RFC 6902 diffPatch */

  function cloneJson(val) {
    return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
  }

  function decodePointer(pointer) {
    if (pointer === '') return [];
    if (typeof pointer !== 'string' || pointer.charAt(0) !== '/') {
      throw new Error('Invalid JSON Pointer: ' + pointer);
    }
    return pointer.slice(1).split('/').map(function (seg) {
      var decoded = seg.replace(/~1/g, '/').replace(/~0/g, '~');
      if (decoded === '__proto__' || decoded === 'constructor' || decoded === 'prototype') {
        throw new Error('Unsafe JSON Pointer segment: ' + decoded);
      }
      return decoded;
    });
  }

  function parseArrayIndex(token, length, allowEnd) {
    if (allowEnd && token === '-') return length;
    if (!/^(0|[1-9]\d*)$/.test(token)) {
      throw new Error('Invalid array index: ' + token);
    }
    var idx = Number(token);
    var limit = allowEnd ? length : length - 1;
    if (idx < 0 || idx > limit) {
      throw new Error('Array index out of bounds: ' + idx);
    }
    return idx;
  }

  function getByPointer(doc, pointer) {
    var parts = decodePointer(pointer);
    var cur = doc;
    for (var i = 0; i < parts.length; i += 1) {
      if (cur === null || typeof cur !== 'object') {
        throw new Error('Pointer target missing at ' + pointer);
      }
      var seg = parts[i];
      if (Array.isArray(cur)) {
        cur = cur[parseArrayIndex(seg, cur.length, false)];
      } else {
        if (!Object.prototype.hasOwnProperty.call(cur, seg)) {
          throw new Error('Object key missing at ' + pointer);
        }
        cur = cur[seg];
      }
    }
    return cur;
  }

  function resolveParent(doc, pointer) {
    var parts = decodePointer(pointer);
    if (!parts.length) return { parent: null, key: '' };
    var cur = doc;
    for (var i = 0; i < parts.length - 1; i += 1) {
      var seg = parts[i];
      if (cur === null || typeof cur !== 'object') {
        throw new Error('Parent path missing at ' + pointer);
      }
      if (Array.isArray(cur)) {
        cur = cur[parseArrayIndex(seg, cur.length, false)];
      } else {
        if (!Object.prototype.hasOwnProperty.call(cur, seg)) {
          throw new Error('Parent key missing at ' + pointer);
        }
        cur = cur[seg];
      }
    }
    return { parent: cur, key: parts[parts.length - 1] };
  }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    var aArr = Array.isArray(a);
    if (aArr !== Array.isArray(b)) return false;
    if (aArr) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i += 1) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    var aKeys = Object.keys(a);
    var bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (var k = 0; k < aKeys.length; k += 1) {
      var key = aKeys[k];
      if (!Object.prototype.hasOwnProperty.call(b, key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }

  function applyOneOp(doc, op) {
    if (!op || typeof op !== 'object') throw new Error('Malformed patch op');
    var kind = op.op;
    var path = op.path;
    if (kind === 'add') {
      if (path === '') return cloneJson(op.value);
      var targetAdd = resolveParent(doc, path);
      if (Array.isArray(targetAdd.parent)) {
        var addIdx = parseArrayIndex(targetAdd.key, targetAdd.parent.length, true);
        targetAdd.parent.splice(addIdx, 0, cloneJson(op.value));
      } else if (targetAdd.parent && typeof targetAdd.parent === 'object') {
        targetAdd.parent[targetAdd.key] = cloneJson(op.value);
      } else {
        throw new Error('Cannot add to non-container at ' + path);
      }
      return doc;
    }
    if (kind === 'replace') {
      if (path === '') return cloneJson(op.value);
      var targetRep = resolveParent(doc, path);
      if (Array.isArray(targetRep.parent)) {
        var repIdx = parseArrayIndex(targetRep.key, targetRep.parent.length, false);
        targetRep.parent[repIdx] = cloneJson(op.value);
      } else if (targetRep.parent && typeof targetRep.parent === 'object') {
        // StatsAPI occasionally emits `replace` for a key not yet materialized;
        // accept setting it on an existing object container so live patches stay clean.
        targetRep.parent[targetRep.key] = cloneJson(op.value);
      } else {
        throw new Error('Cannot replace on non-container at ' + path);
      }
      return doc;
    }
    if (kind === 'remove') {
      var targetRem = resolveParent(doc, path);
      if (Array.isArray(targetRem.parent)) {
        var remIdx = parseArrayIndex(targetRem.key, targetRem.parent.length, false);
        targetRem.parent.splice(remIdx, 1);
      } else if (targetRem.parent && typeof targetRem.parent === 'object') {
        delete targetRem.parent[targetRem.key];
      } else {
        throw new Error('Cannot remove from non-container at ' + path);
      }
      return doc;
    }
    if (kind === 'copy') {
      var copied = cloneJson(getByPointer(doc, op.from));
      return applyOneOp(doc, { op: 'add', path: path, value: copied });
    }
    if (kind === 'move') {
      var moved = cloneJson(getByPointer(doc, op.from));
      var afterRemove = applyOneOp(doc, { op: 'remove', path: op.from });
      return applyOneOp(afterRemove, { op: 'add', path: path, value: moved });
    }
    if (kind === 'test') {
      var actual = getByPointer(doc, path);
      if (!deepEqual(actual, op.value)) {
        throw new Error('Patch test failed at ' + path);
      }
      return doc;
    }
    throw new Error('Unsupported patch op: ' + kind);
  }

  /**
   * Atomically apply a StatsAPI `/feed/live/diffPatch` response to `baseFeed`.
   * Returns `{ feed, opsApplied, fullReplace }`. Never mutates `baseFeed`.
   * Throws on malformed or unapplicable patch so callers can fall back to full `getGameLive`.
   */
  function applyDiffPatch(baseFeed, patchPayload) {
    // StatsAPI returns a full feed object when `startTimecode` is not patchable.
    if (patchPayload && !Array.isArray(patchPayload) && typeof patchPayload === 'object' &&
        patchPayload.gameData && patchPayload.liveData) {
      return { feed: cloneJson(patchPayload), opsApplied: 0, fullReplace: true };
    }
    if (!Array.isArray(patchPayload)) {
      throw new Error('Unexpected diffPatch payload shape');
    }
    var ops = [];
    for (var i = 0; i < patchPayload.length; i += 1) {
      var item = patchPayload[i];
      if (item && Array.isArray(item.diff)) {
        for (var j = 0; j < item.diff.length; j += 1) ops.push(item.diff[j]);
      } else if (item && typeof item.op === 'string') {
        ops.push(item);
      } else if (item && item.gameData && item.liveData) {
        return { feed: cloneJson(item), opsApplied: 0, fullReplace: true };
      }
    }
    if (!ops.length) {
      return { feed: baseFeed, opsApplied: 0, fullReplace: false };
    }
    var doc = cloneJson(baseFeed);
    for (var k = 0; k < ops.length; k += 1) {
      doc = applyOneOp(doc, ops[k]);
    }
    return { feed: doc, opsApplied: ops.length, fullReplace: false };
  }

  function getPlayByPlay(gamePk, options) {
    var opts = options || {};
    var qs = opts.fields ? '?fields=' + encodeURIComponent(opts.fields) : '';
    return request(BASE_V1 + '/game/' + encodeURIComponent(gamePk) + '/playByPlay' + qs, opts);
  }

  function getBoxscore(gamePk, options) {
    return request(BASE_V1 + '/game/' + encodeURIComponent(gamePk) + '/boxscore', options || {});
  }

  function getLinescore(gamePk, options) {
    return request(BASE_V1 + '/game/' + encodeURIComponent(gamePk) + '/linescore', options || {});
  }

  /** Official game-status registry: source of every review statusCode + reason. */
  function getGameStatusRegistry() {
    return request(BASE_V1 + '/gameStatus', {
      cacheKey: 'gameStatus',
      ttl: 24 * 60 * 60 * 1000,
      timeout: 20000,
    });
  }

  /** Official event-type registry (used to confirm ABS / scoring-pending codes). */
  function getEventTypes() {
    return request(BASE_V1 + '/eventTypes', {
      cacheKey: 'eventTypes',
      ttl: 24 * 60 * 60 * 1000,
      timeout: 20000,
    });
  }

  function getPlayerStats(playerId, group, season, stats, sitCodes) {
    var params = [
      'stats=' + encodeURIComponent(stats || 'season'),
      'group=' + encodeURIComponent(group || 'hitting'),
      'season=' + encodeURIComponent(season),
    ];
    if (sitCodes) params.push('sitCodes=' + encodeURIComponent(sitCodes));
    params.push('fields=' + encodeURIComponent(
      'stats,type,displayName,group,splits,season,stat,split,code,description,' +
      // `team,id` is required so multi-team players (e.g. 622608 Antonio Senzatela,
      // verified live 2026-12-07) preserve club vs MLB-total rows in season & statSplits.
      'team,id,' +
      'avg,atBats,hits,homeRuns,rbi,baseOnBalls,strikeOuts,plateAppearances,obp,slg,ops,' +
      'gamesPlayed,date,isHome,hitsPerNine,inningsPitched,era,game,gamePk'
    ));
    var url = BASE_V1 + '/people/' + encodeURIComponent(playerId) + '/stats?' + params.join('&');
    return request(url, {
      cacheKey: 'stats:' + playerId + ':' + (group || 'hitting') + ':' + season + ':' + (stats || 'season') + ':' + (sitCodes || ''),
      ttl: 10 * 60 * 1000,
      timeout: 15000,
    });
  }

  function getVsPlayer(batterId, pitcherId, season) {
    var url = BASE_V1 + '/people/' + encodeURIComponent(batterId) +
      '/stats?stats=vsPlayer&group=hitting&opposingPlayerId=' + encodeURIComponent(pitcherId) +
      '&season=' + encodeURIComponent(season) +
      '&fields=' + encodeURIComponent('stats,type,displayName,splits,season,stat,avg,atBats,hits,homeRuns,strikeOuts');
    return request(url, {
      cacheKey: 'vs:' + batterId + ':' + pitcherId + ':' + season,
      ttl: 30 * 60 * 1000,
      timeout: 15000,
    });
  }

  /** Season of a game date (the API scopes archived games to their own season). */
  function seasonOf(dateStr) {
    var year = Number(String(dateStr || '').slice(0, 4));
    return Number.isFinite(year) && year > 1900 ? year : new Date().getFullYear();
  }

  global.MLBAPI = {
    BASE_V1: BASE_V1,
    BASE_V11: BASE_V11,
    SPORT_ID: SPORT_ID,
    request: request,
    getSchedule: getSchedule,
    getScheduleStatus: getScheduleStatus,
    getGameLive: getGameLive,
    getGameDiffPatch: getGameDiffPatch,
    getGameTimestamps: getGameTimestamps,
    getGameLiveAtTimecode: getGameLiveAtTimecode,
    applyDiffPatch: applyDiffPatch,
    getPlayByPlay: getPlayByPlay,
    getBoxscore: getBoxscore,
    getLinescore: getLinescore,
    getGameStatusRegistry: getGameStatusRegistry,
    getEventTypes: getEventTypes,
    getPlayerStats: getPlayerStats,
    getVsPlayer: getVsPlayer,
    seasonOf: seasonOf,
    quietRemainingMs: quietRemainingMs,
    lastRequestRttMs: lastRequestRttMs,
  };
})(window);
