/* ============================================================================
 * reviews.js — challenge / replay-review parser, official-scorer pending
 * rulings, scoring-change tracker, and the official challenge counters.
 *
 * Shapes used here were verified against the live StatsAPI on 2026-11-20:
 *   - review events            liveData.plays.allPlays[].reviewDetails
 *                              and .playEvents[].reviewDetails
 *   - per-team manager counters gameData.review.{away,home}.{used,remaining}
 *   - per-team ABS counters     gameData.absChallenges.{away,home}
 *                               .{usedSuccessful,usedFailed,remaining}
 *   - review status codes       GET /api/v1/gameStatus  (M* manager,
 *                              N* umpire, MJ/NJ player/umpire ABS "Pitch Result",
 *                              IH "Instant Replay")
 * See docs/verification-report.md for the request URLs and the raw evidence.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var STATUS_MAP = null; // code -> { detailedState, reason, abstractGameState }

  /** Build a lookup from the official /gameStatus registry. */
  function buildStatusMap(registry) {
    var map = {};
    (Array.isArray(registry) ? registry : []).forEach(function (row) {
      if (!row || !row.statusCode) return;
      map[row.statusCode] = {
        detailedState: row.detailedState || '',
        reason: row.reason || '',
        abstractGameState: row.abstractGameState || '',
      };
    });
    STATUS_MAP = map;
    return map;
  }

  function statusMap() {
    return STATUS_MAP;
  }

  function statusInfo(code) {
    if (!code) return null;
    return (STATUS_MAP && STATUS_MAP[code]) || null;
  }

  /**
   * Is this official statusCode a challenge/review state? Reads the registry's
   * own codes rather than matching the words "challenge"/"review", because the
   * official detailedState of a crew-chief review is "Instant Replay" (IH).
   */
  function isReviewStatus(code) {
    if (!code) return false;
    if (code === 'IH') return true;
    if (code === 'MJ' || code === 'NJ') return true;
    if (/^M[A-Z0-9]$/.test(code)) return true;
    if (/^N[A-Z0-9]$/.test(code)) return true;
    return false;
  }

  /**
   * Category of a status code, using the registry's own labels:
   *   MJ / NJ  -> ABS pitch challenge (Player / Umpire Challenge: Pitch Result)
   *   M*       -> Manager challenge
   *   N*       -> Umpire / crew-chief review
   *   IH       -> Instant replay
   */
  function categoryFromStatus(code) {
    if (code === 'MJ' || code === 'NJ') return { category: 'abs', label: 'ABS Challenge' };
    if (/^M[A-Z0-9]$/.test(code || '')) return { category: 'challenge', label: 'Manager Challenge' };
    if (/^N[A-Z0-9]$/.test(code || '')) {
      return { category: 'review', label: 'Umpire / Crew Chief Review' };
    }
    if (code === 'IH') return { category: 'review', label: 'Instant Replay Review' };
    return { category: 'review', label: 'Replay Review' };
  }

  /**
   * Classify a review from its reviewDetails. `reviewType` carries the same
   * codes as the game-status registry (MJ, MA, MF, NH, ...), so the registry is
   * the primary source; text matching is only a last resort.
   */
  function classifyReview(reviewDetails) {
    var rd = reviewDetails || {};
    var code = rd.reviewType || rd.reviewTypeCode || '';
    if (code) {
      var byCode = categoryFromStatus(code);
      // Boundary calls are umpire reviews whose registry reason is a home-run /
      // stadium-boundary check; surface them separately on the feed.
      var info = statusInfo(code);
      var reason = (rd.reason || (info && info.reason) || '').toLowerCase();
      var detailed = ((info && info.detailedState) || '').toLowerCase();
      var boundary = /home run|stadium boundary|fair\/foul/.test(reason) ||
        /home run|stadium boundary|fair\/foul/.test(detailed);
      if (boundary && byCode.category !== 'abs' && byCode.category !== 'challenge') {
        return { category: 'boundary', label: 'Boundary Call', code: code };
      }
      return { category: byCode.category, label: byCode.label, code: code };
    }
    return { category: 'review', label: 'Replay Review', code: '' };
  }

  function outcomeText(rd) {
    var r = rd || {};
    if (r.inProgress === true) return 'Under Review';
    if (r.isOverturned === true) return 'Overturned';
    if (r.isOverturned === false) return 'Call Stands / Confirmed';
    return r.inProgress === false ? 'Resolved' : 'Unknown';
  }

  /* --------------------------------------------------------------- counters */

  function counterSnapshot(feed) {
    var gd = (feed && feed.gameData) || {};
    var review = gd.review || {};
    var abs = gd.absChallenges || {};
    function teamSrc(obj, side) {
      var t = obj && obj[side];
      if (!t || typeof t !== 'object') return null;
      var out = {};
      if (typeof t.used === 'number') out.used = t.used;
      if (typeof t.remaining === 'number') out.remaining = t.remaining;
      if (typeof t.usedSuccessful === 'number') out.usedSuccessful = t.usedSuccessful;
      if (typeof t.usedFailed === 'number') out.usedFailed = t.usedFailed;
      if (typeof t.total === 'number') out.total = t.total;
      return Object.keys(out).length ? out : null;
    }
    var snap = {
      mgr: { away: teamSrc(review, 'away'), home: teamSrc(review, 'home') },
      abs: { away: teamSrc(abs, 'away'), home: teamSrc(abs, 'home') },
    };
    snap.available = !!(snap.mgr.away || snap.mgr.home || snap.abs.away || snap.abs.home);
    return snap;
  }

  /**
   * Human-readable counter line for one row, read as-is from the official
   * payload. Never counts feed events, never zero-fills a missing counter.
   */
  function counterLine(snapshot, side, abbr, kind) {
    if (!snapshot || !snapshot.available || !side) return '';
    var name = abbr || (side === 'away' ? 'Away' : 'Home');
    if (kind === 'abs') {
      var a = snapshot.abs && snapshot.abs[side];
      if (!a || typeof a.remaining !== 'number') return '';
      var bits = [];
      if (typeof a.usedSuccessful === 'number') bits.push(a.usedSuccessful + ' successful');
      if (typeof a.usedFailed === 'number') bits.push(a.usedFailed + ' failed');
      return name + ': ' + a.remaining + ' ABS challenge' + (a.remaining === 1 ? '' : 's') + ' left now' +
        (bits.length ? ' (' + bits.join(' · ') + ')' : '');
    }
    var m = snapshot.mgr && snapshot.mgr[side];
    if (!m || typeof m.remaining !== 'number') return '';
    return name + ': ' + m.remaining + ' manager challenge' + (m.remaining === 1 ? '' : 's') + ' left now' +
      (typeof m.used === 'number' ? ' (' + m.used + ' used)' : '');
  }

  function countersSummary(snapshot, awayAbbr, homeAbbr) {
    if (!snapshot || !snapshot.available) return '';
    function side(s, abbr) {
      var bits = [];
      var m = snapshot.mgr && snapshot.mgr[s];
      var a = snapshot.abs && snapshot.abs[s];
      if (m && typeof m.remaining === 'number') bits.push(m.remaining + ' MGR');
      if (a && typeof a.remaining === 'number') bits.push(a.remaining + ' ABS');
      return bits.length ? (abbr || (s === 'away' ? 'Away' : 'Home')) + ' ' + bits.join(' · ') : '';
    }
    var left = side('away', awayAbbr);
    var right = side('home', homeAbbr);
    if (!left && !right) return '';
    return 'Challenges left: ' + (left || '—') + ' — ' + (right || '—');
  }

  /* ------------------------------------------------------------ review rows */

  function teamAbbr(gameData, side) {
    var teams = (gameData && gameData.teams) || {};
    var t = teams[side] || {};
    return t.abbreviation || (side === 'away' ? 'AWY' : 'HOM');
  }

  /** Runs credited to the reviewed event itself (details.playIndex matches). */
  function scoringRunnersFor(play, playIndex) {
    var runners = Array.isArray(play && play.runners) ? play.runners : [];
    return runners.filter(function (r) {
      var d = (r && r.details) || {};
      if (d.isScoringEvent !== true) return false;
      if (playIndex === null || playIndex === undefined) return true;
      return d.playIndex === playIndex;
    }).map(function (r) {
      var d = r.details || {};
      return {
        name: (d.runner && d.runner.fullName) || '',
        playIndex: d.playIndex,
        rbi: d.rbi === true,
      };
    });
  }

  function scoreFromResult(play) {
    var res = (play && play.result) || {};
    return {
      away: typeof res.awayScore === 'number' ? res.awayScore : null,
      home: typeof res.homeScore === 'number' ? res.homeScore : null,
    };
  }

  function scoreBeforePlay(prevPlay) {
    if (!prevPlay) return { away: 0, home: 0 };
    var s = scoreFromResult(prevPlay);
    return { away: s.away === null ? 0 : s.away, home: s.home === null ? 0 : s.home };
  }

  /** Parse MLB StatsAPI `metaData.timeStamp` ("YYYYMMDD_HHMMSS" UTC) to ISO-8601. */
  function parseFeedTimecode(feed) {
    var tc = feed && feed.metaData && feed.metaData.timeStamp;
    if (!tc) return '';
    if (typeof global.UI !== 'undefined' && global.UI && typeof global.UI.parseTimecode === 'function') {
      return global.UI.parseTimecode(tc);
    }
    var m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})$/.exec(String(tc).trim());
    if (!m) return '';
    return m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + 'Z';
  }

  /** Game start date/time from live v1.1 `gameData.datetime` (fallback legacy `gameDate`). */
  function gameDateTimeOf(gameData) {
    var dt = (gameData && gameData.datetime) || {};
    return dt.dateTime || dt.officialDate || (gameData && gameData.gameDate) || '';
  }

  /** Official event time for a play: the play's own end/start time, never the poll time. */
  function eventTimeForPlay(play, gameData) {
    var about = (play && play.about) || {};
    return about.endTime || about.startTime || gameDateTimeOf(gameData);
  }

  /** Pitch count for a play: number of pitch events in the plate appearance. */
  function pitchCountForPlay(play) {
    var events = Array.isArray(play && play.playEvents) ? play.playEvents : [];
    return events.filter(function (e) { return e && e.isPitch === true; }).length;
  }

  /**
   * Game-total pitch count for a pitcher from `liveData.boxscore` when present
   * on the full `feed/live` payload. Returns null when omitted (never guessed).
   */
  function pitcherGamePitchCount(feed, pitcherId) {
    if (!pitcherId || !feed || !feed.liveData || !feed.liveData.boxscore || !feed.liveData.boxscore.teams) {
      return null;
    }
    var key = 'ID' + String(pitcherId);
    var teams = feed.liveData.boxscore.teams;
    var sides = ['away', 'home'];
    for (var i = 0; i < sides.length; i += 1) {
      var player = teams[sides[i]] && teams[sides[i]].players && teams[sides[i]].players[key];
      var p = player && player.stats && player.stats.pitching;
      if (p) {
        if (typeof p.numberOfPitches === 'number') return p.numberOfPitches;
        if (typeof p.pitchesThrown === 'number') return p.pitchesThrown;
      }
    }
    return null;
  }

  /** Find a playEvent by `ev.index` (falling back to positional index). */
  function findPlayEvent(play, playIndex) {
    if (playIndex === null || playIndex === undefined) return null;
    var events = Array.isArray(play && play.playEvents) ? play.playEvents : [];
    for (var i = 0; i < events.length; i += 1) {
      if (events[i] && events[i].index === playIndex) return events[i];
    }
    return events[playIndex] || null;
  }

  function challengerInfo(description, gameData, awayAbbr, homeAbbr) {
    var desc = String(description || '');
    var role = null;
    if (/manager challenge|challenged \(/i.test(desc)) role = 'manager';
    if (/pitch result/i.test(desc)) role = 'abs';

    // `reviewDetails.challengeTeamId` is present in official payloads, but its
    // semantics are undocumented and the sampled value does not independently
    // establish who challenged. Report a team only when the official play text
    // itself starts with that team's official name; otherwise leave it blank.
    var teams = (gameData && gameData.teams) || {};
    var found = null;
    ['away', 'home'].forEach(function (side) {
      var team = teams[side] || {};
      var names = [team.teamName, team.clubName, team.shortName, team.name].filter(Boolean);
      names.forEach(function (name) {
        if (!found && desc.toLowerCase().indexOf(String(name).toLowerCase()) === 0) {
          found = {
            side: side,
            abbr: side === 'away' ? awayAbbr : homeAbbr,
            role: role,
          };
        }
      });
    });
    return found || { side: null, abbr: '', role: role };
  }

  /**
   * Where StatsAPI actually puts review data (verified 2026-11-20):
   *   play.reviewDetails            — review of the whole play (manager challenge)
   *   play.playEvents[i].reviewDetails — review of one pitch (ABS "Pitch Result")
   * `playEvents[i].details.reviewDetails` is also read defensively in case the
   * payload ever moves it, and duplicates are collapsed.
   */
  function collectReviewDetails(play) {
    var found = [];
    var seen = {};
    function push(rd, scope, playIndex, source) {
      if (!rd || typeof rd !== 'object') return;
      var key = (rd.reviewType || '') + '|' + scope + '|' + playIndex + '|' +
        (rd.inProgress === true ? 'in' : 'done');
      if (seen[key]) return;
      seen[key] = true;
      found.push({ rd: rd, scope: scope, playIndex: playIndex, source: source });
    }
    if (play && play.reviewDetails) push(play.reviewDetails, 'play', null, 'play');
    var events = Array.isArray(play && play.playEvents) ? play.playEvents : [];
    events.forEach(function (ev) {
      if (!ev) return;
      // A pitch's position in the plate appearance is `playEvents[i].index`
      // (the value `runners[].details.playIndex` points at); `details` carries
      // no playIndex in the official payload (verified 2026-11-20 on
      // https://statsapi.mlb.com/api/v1.1/game/825078/feed/live). The old
      // lookup is kept only as a fallback.
      var idx = typeof ev.index === 'number' ? ev.index
        : (ev.details && typeof ev.details.playIndex === 'number' ? ev.details.playIndex : null);
      if (ev.reviewDetails) push(ev.reviewDetails, 'event', idx, 'event');
      if (ev.details && ev.details.reviewDetails) {
        push(ev.details.reviewDetails, 'event', idx, 'event.details');
      }
    });
    return found;
  }

  /**
   * Parse every review/challenge in one game feed.
   * `feed` is the /feed/live payload.
   */
  function extractGameReviews(feed) {
    if (!feed || !feed.liveData || !feed.liveData.plays) return [];
    var plays = feed.liveData.plays.allPlays || [];
    var gameData = feed.gameData || {};
    var awayAbbr = teamAbbr(gameData, 'away');
    var homeAbbr = teamAbbr(gameData, 'home');
    var gamePk = (gameData.game && gameData.game.pk) || (feed.gamePk || null);
    var counters = counterSnapshot(feed);
    var items = [];

    plays.forEach(function (play, playIdx) {
      var about = play.about || {};
      var result = play.result || {};
      var details = collectReviewDetails(play);
      if (!details.length) return;
      var prev = playIdx > 0 ? plays[playIdx - 1] : null;
      var before = scoreBeforePlay(prev);
      var after = scoreFromResult(play);
      var half = about.halfInning || '';
      var battingSide = String(half).toLowerCase() === 'top' ? 'away' : 'home';

      details.forEach(function (d) {
        var rd = d.rd;
        var cls = classifyReview(rd);
        // A whole-play review can put every run credited to the play at risk;
        // a pitch-level review can only do so when the payload tells us which
        // play index that pitch is (otherwise nothing is claimed).
        var scoring = d.scope === 'play'
          ? scoringRunnersFor(play, null)
          : (d.playIndex === null ? [] : scoringRunnersFor(play, d.playIndex));
        var inProgress = rd.inProgress === true;
        var overturn = rd.isOverturned === true;
        var reason = rd.reason || '';
        if (!reason) {
          var info = statusInfo(cls.code);
          reason = (info && info.reason) || '';
        }
        if (!reason) reason = result.description || '';

        var challenger = challengerInfo(result.description, gameData, awayAbbr, homeAbbr);

        // "Before review" = the call-on-field score when the reviewed event was
        // observed (score after the previous completed play). Runs already
        // credited to the reviewed event are included in `after`, so they are
        // the only runs an overturn could remove.
        // A conditional "possible after" score is only offered while the review
        // is unresolved, and only from runs the payload credits to the reviewed
        // event itself (never a prediction of the ruling or of runner placement).
        var possible = null;
        if (inProgress && scoring.length && after.away !== null && after.home !== null) {
          possible = { away: after.away, home: after.home };
          if (battingSide === 'away') possible.away = after.away - scoring.length;
          else possible.home = after.home - scoring.length;
          possible.away = Math.max(0, possible.away);
          possible.home = Math.max(0, possible.home);
        }

        var eventTime = eventTimeForPlay(play, gameData);
        var playCount = play.count || {};
        var batterId = (play.matchup && play.matchup.batter && play.matchup.batter.id) || null;
        var batterName = (play.matchup && play.matchup.batter && play.matchup.batter.fullName) || '';
        var pitcherId = (play.matchup && play.matchup.pitcher && play.matchup.pitcher.id) || null;
        var pitcherName = (play.matchup && play.matchup.pitcher && play.matchup.pitcher.fullName) || '';
        var paPitches = pitchCountForPlay(play);
        var gamePitches = pitcherGamePitchCount(feed, pitcherId);
        var feedTc = (feed.metaData && feed.metaData.timeStamp) || '';
        var feedTs = parseFeedTimecode(feed);
        var evObj = findPlayEvent(play, d.playIndex);
        var evTimestamp = (evObj && (evObj.endTime || evObj.startTime)) || '';
        var effectiveTime = evTimestamp || eventTime;
        var evOuts = (evObj && evObj.count && typeof evObj.count.outs === 'number')
          ? evObj.count.outs
          : (typeof playCount.outs === 'number' ? playCount.outs : null);
        var evBalls = (evObj && evObj.count && typeof evObj.count.balls === 'number')
          ? evObj.count.balls
          : (typeof playCount.balls === 'number' ? playCount.balls : null);
        var evStrikes = (evObj && evObj.count && typeof evObj.count.strikes === 'number')
          ? evObj.count.strikes
          : (typeof playCount.strikes === 'number' ? playCount.strikes : null);

        var snapshotState = {
          score: { away: after.away, home: after.home },
          scoreBeforePlay: { away: before.away, home: before.home },
          outs: evOuts,
          balls: evBalls,
          strikes: evStrikes,
          pitchCount: paPitches,
          pitcherPitchCount: gamePitches,
          pitchNumber: (evObj && typeof evObj.pitchNumber === 'number') ? evObj.pitchNumber : null,
          batter: batterName,
          pitcher: pitcherName,
          event: result.event || '',
          eventType: result.eventType || '',
          description: (d.scope === 'event' && evObj && evObj.details && evObj.details.description)
            ? (result.description || evObj.details.description)
            : (result.description || ''),
          pitchCall: (evObj && evObj.details && evObj.details.description) || '',
          outcome: outcomeText(rd),
          timestamp: effectiveTime,
          feedTimecode: feedTc,
        };

        var entry = {
          id: String(gamePk) + ':' + (about.atBatIndex === undefined ? playIdx : about.atBatIndex) +
            ':' + (d.scope === 'play' ? 'play' : 'pitch' + d.playIndex) + ':' + (cls.code || 'x'),
          gamePk: gamePk,
          awayAbbr: awayAbbr,
          homeAbbr: homeAbbr,
          awayId: (gameData.teams && gameData.teams.away && gameData.teams.away.id) || null,
          homeId: (gameData.teams && gameData.teams.home && gameData.teams.home.id) || null,
          inning: about.inning === undefined ? null : about.inning,
          halfInning: half,
          atBatIndex: about.atBatIndex === undefined ? playIdx : about.atBatIndex,
          playEventIndex: d.playIndex,
          batter: { id: batterId, name: batterName },
          pitcher: { id: pitcherId, name: pitcherName },
          reviewType: cls.code,
          reviewScope: d.scope,
          category: cls.category,
          label: cls.label,
          reason: reason,
          description: result.description || '',
          inProgress: inProgress,
          isOverturned: overturn,
          outcome: outcomeText(rd),
          battingSide: battingSide,
          runsAtRisk: inProgress ? scoring.length : 0,
          scoringRunners: scoring,
          scoreBefore: before,
          scoreActual: after,
          possibleAfter: possible,
          // Live-captured official state before & after review. `beforeState`
          // is only recorded while observed in progress (or attached from an
          // earlier live play snapshot via `attachLiveBeforeState`); never guessed.
          beforeState: inProgress ? snapshotState : null,
          afterState: inProgress ? null : snapshotState,
          // True only when the caller observed this review while it was still
          // in progress (i.e. the call-on-field score was seen live). The
          // parser defaults to false; the feed/game layer sets it true on
          // first live sighting and preserves it across later updates. The
          // tracker hides "Before review" when this is not true, so a page
          // opened after the ruling never shows an unobserved score.
          scoreBeforeObserved: false,
          challengerSide: challenger.side,
          challengerAbbr: challenger.abbr,
          challengerRole: challenger.role,
          counterLine: counterLine(counters, challenger.side,
            challenger.side === 'away' ? awayAbbr : homeAbbr,
            cls.category === 'abs' ? 'abs' : 'mgr'),
          countersSummary: countersSummary(counters, awayAbbr, homeAbbr),
          counters: counters,
          gameStatus: (gameData.status && gameData.status.detailedState) || '',
          // Full live state at the event, timestamped to the second from the
          // official payload (about.endTime/startTime or playEvents[i] time).
          outs: evOuts,
          balls: evBalls,
          strikes: evStrikes,
          pitchCount: paPitches,
          pitcherPitchCount: gamePitches,
          feedTimecode: feedTc,
          feedTimestamp: feedTs,
          timestamp: effectiveTime,
          eventTimestamp: effectiveTime,
        };

        if (evObj) {
          if (evObj.count) entry.countAfter = { balls: evObj.count.balls, strikes: evObj.count.strikes };
          if (typeof evObj.pitchNumber === 'number') {
            entry.pitchCountBefore = Math.max(0, evObj.pitchNumber - 1);
            entry.pitchNumber = evObj.pitchNumber;
          }
        }
        items.push(entry);
      });
    });

    return items;
  }

  /**
   * Attach immutable live pre-review official state from a prior play snapshot
   * if the review had not already captured `beforeState` while in progress.
   */
  function attachLiveBeforeState(entry, prevPlaySnap) {
    if (!entry || entry.beforeState || !prevPlaySnap) return entry;
    var hasOfficialBefore = Boolean(prevPlaySnap.description || prevPlaySnap.event ||
      prevPlaySnap.awayScore !== null || prevPlaySnap.homeScore !== null ||
      prevPlaySnap.outs !== null);
    if (!hasOfficialBefore) return entry;
    entry.beforeState = {
      score: { away: prevPlaySnap.awayScore, home: prevPlaySnap.homeScore },
      outs: prevPlaySnap.outs,
      balls: prevPlaySnap.balls,
      strikes: prevPlaySnap.strikes,
      pitchCount: prevPlaySnap.pitchCount,
      pitcherPitchCount: prevPlaySnap.pitcherPitchCount === undefined ? null : prevPlaySnap.pitcherPitchCount,
      batter: prevPlaySnap.batter || '',
      pitcher: prevPlaySnap.pitcher || '',
      event: prevPlaySnap.event || '',
      eventType: prevPlaySnap.eventType || '',
      description: prevPlaySnap.description || '',
      outcome: 'Call on field (prior poll)',
      timestamp: prevPlaySnap.timestamp || '',
      feedTimecode: prevPlaySnap.feedTimecode || '',
    };
    return entry;
  }

  /**
   * Early-detection fallback: if `gameData.status.statusCode` is an active
   * official review status (`M*`, `N*`, `IH`) *before* StatsAPI writes
   * `reviewDetails` to `allPlays`, surface an active `inProgress: true` row
   * from `currentPlay` + `linescore`. Once `reviewDetails` arrives, it is
   * superseded naturally so there are no duplicate active rows.
   */
  function extractActiveStatusReview(feed, existingReviews) {
    if (!feed || !feed.gameData || !feed.gameData.status) return null;
    var code = feed.gameData.status.statusCode;
    if (!code || !isReviewStatus(code)) return null;
    var hasActive = (existingReviews || []).some(function (r) { return r && r.inProgress === true; });
    if (hasActive) return null;
    var gameData = feed.gameData;
    var gamePk = (gameData.game && gameData.game.pk) || feed.gamePk || null;
    var awayAbbr = teamAbbr(gameData, 'away');
    var homeAbbr = teamAbbr(gameData, 'home');
    var ls = (feed.liveData && feed.liveData.linescore) || {};
    var cur = (feed.liveData && feed.liveData.plays && feed.liveData.plays.currentPlay) || {};
    var about = cur.about || {};
    var res = cur.result || {};
    var cnt = cur.count || {};
    var cls = categoryFromStatus(code);
    var info = statusInfo(code);
    var awayRuns = (ls.teams && ls.teams.away && typeof ls.teams.away.runs === 'number')
      ? ls.teams.away.runs : (typeof res.awayScore === 'number' ? res.awayScore : null);
    var homeRuns = (ls.teams && ls.teams.home && typeof ls.teams.home.runs === 'number')
      ? ls.teams.home.runs : (typeof res.homeScore === 'number' ? res.homeScore : null);
    var pitcherId = (cur.matchup && cur.matchup.pitcher && cur.matchup.pitcher.id) || null;
    var batterId = (cur.matchup && cur.matchup.batter && cur.matchup.batter.id) || null;
    var batterName = (cur.matchup && cur.matchup.batter && cur.matchup.batter.fullName) || '';
    var pitcherName = (cur.matchup && cur.matchup.pitcher && cur.matchup.pitcher.fullName) || '';
    var feedTc = (feed.metaData && feed.metaData.timeStamp) || '';
    var feedTs = parseFeedTimecode(feed);
    var evTime = about.endTime || about.startTime || feedTs || gameDateTimeOf(gameData);
    var abIdx = about.atBatIndex === undefined ? 'cur' : about.atBatIndex;
    var outs = typeof cnt.outs === 'number' ? cnt.outs : (typeof ls.outs === 'number' ? ls.outs : null);
    var balls = typeof cnt.balls === 'number' ? cnt.balls : (typeof ls.balls === 'number' ? ls.balls : null);
    var strikes = typeof cnt.strikes === 'number' ? cnt.strikes : (typeof ls.strikes === 'number' ? ls.strikes : null);
    var paPitches = pitchCountForPlay(cur);
    var gamePitches = pitcherGamePitchCount(feed, pitcherId);
    var inning = about.inning === undefined ? (ls.currentInning === undefined ? null : ls.currentInning) : about.inning;
    var half = about.halfInning || (ls.inningHalf ? String(ls.inningHalf).toLowerCase() : '');
    var scoreNow = { away: awayRuns, home: homeRuns };
    var counters = counterSnapshot(feed);
    return {
      id: String(gamePk) + ':' + abIdx + ':status:' + code,
      gamePk: gamePk,
      awayAbbr: awayAbbr,
      homeAbbr: homeAbbr,
      inning: inning,
      halfInning: half,
      atBatIndex: typeof about.atBatIndex === 'number' ? about.atBatIndex : -1,
      batter: { id: batterId, name: batterName },
      pitcher: { id: pitcherId, name: pitcherName },
      reviewType: code,
      reviewScope: 'status',
      category: cls.category,
      label: cls.label,
      reason: gameData.status.reason || (info && info.reason) || gameData.status.detailedState || cls.label,
      description: res.description || (gameData.status.detailedState || cls.label),
      inProgress: true,
      isOverturned: false,
      outcome: 'Under Review',
      runsAtRisk: 0,
      scoringRunners: [],
      scoreBefore: scoreNow,
      scoreActual: scoreNow,
      possibleAfter: null,
      scoreBeforeObserved: true,
      beforeState: {
        score: scoreNow,
        outs: outs,
        balls: balls,
        strikes: strikes,
        pitchCount: paPitches,
        pitcherPitchCount: gamePitches,
        batter: batterName,
        pitcher: pitcherName,
        event: res.event || '',
        eventType: res.eventType || '',
        description: res.description || '',
        outcome: 'Under Review (game status)',
        timestamp: evTime,
        feedTimecode: feedTc,
      },
      afterState: null,
      countersSummary: countersSummary(counters, awayAbbr, homeAbbr),
      counters: counters,
      gameStatus: gameData.status.detailedState || '',
      outs: outs,
      balls: balls,
      strikes: strikes,
      pitchCount: paPitches,
      pitcherPitchCount: gamePitches,
      feedTimecode: feedTc,
      feedTimestamp: feedTs,
      timestamp: evTime,
      eventTimestamp: evTime,
      note: 'Detected immediately from official game status before play reviewDetails populated.',
    };
  }

  /* ------------------------------------------- official scorer pending ruling */

  var OS_PENDING_TYPES = {
    os_ruling_pending_primary: 'Official Scorer Ruling Pending',
    os_ruling_pending_prior: 'Official Scorer Ruling Pending',
  };

  function extractPendingRulings(feed) {
    if (!feed || !feed.liveData || !feed.liveData.plays) return [];
    var plays = feed.liveData.plays.allPlays || [];
    var gameData = feed.gameData || {};
    var awayAbbr = teamAbbr(gameData, 'away');
    var homeAbbr = teamAbbr(gameData, 'home');
    var gamePk = (gameData.game && gameData.game.pk) || null;
    var feedTc = (feed.metaData && feed.metaData.timeStamp) || '';
    var feedTs = parseFeedTimecode(feed);
    var out = [];

    function pushPending(play, playIdx, idSuffix, type, reasonText, evTime, evCount) {
      var about = play.about || {};
      var result = play.result || {};
      var osCount = evCount || play.count || {};
      var batterId = (play.matchup && play.matchup.batter && play.matchup.batter.id) || null;
      var batterName = (play.matchup && play.matchup.batter && play.matchup.batter.fullName) || '';
      var pitcherId = (play.matchup && play.matchup.pitcher && play.matchup.pitcher.id) || null;
      var pitcherName = (play.matchup && play.matchup.pitcher && play.matchup.pitcher.fullName) || '';
      var before = scoreBeforePlay(playIdx > 0 ? plays[playIdx - 1] : null);
      var after = scoreFromResult(play);
      var outs = typeof osCount.outs === 'number' ? osCount.outs : null;
      var balls = typeof osCount.balls === 'number' ? osCount.balls : null;
      var strikes = typeof osCount.strikes === 'number' ? osCount.strikes : null;
      var paPitches = pitchCountForPlay(play);
      var gamePitches = pitcherGamePitchCount(feed, pitcherId);
      var abIdx = about.atBatIndex === undefined ? playIdx : about.atBatIndex;
      var officialDesc = result.description || reasonText || 'Official Scorer Ruling Pending';
      out.push({
        id: String(gamePk) + ':' + abIdx + ':os:' + idSuffix,
        gamePk: gamePk,
        awayAbbr: awayAbbr,
        homeAbbr: homeAbbr,
        inning: about.inning,
        halfInning: about.halfInning,
        atBatIndex: abIdx,
        category: 'os_pending',
        eventType: type,
        label: OS_PENDING_TYPES[type],
        reason: reasonText || officialDesc,
        description: officialDesc,
        outcome: 'Pending',
        inProgress: true,
        isOverturned: false,
        runsAtRisk: 0,
        scoringRunners: [],
        scoreBefore: before,
        scoreActual: after,
        possibleAfter: null,
        scoreBeforeObserved: false,
        beforeState: {
          score: after,
          outs: outs,
          balls: balls,
          strikes: strikes,
          pitchCount: paPitches,
          pitcherPitchCount: gamePitches,
          batter: batterName,
          pitcher: pitcherName,
          event: result.event || OS_PENDING_TYPES[type],
          eventType: type,
          description: officialDesc,
          outcome: 'Pending',
          timestamp: evTime,
          feedTimecode: feedTc,
        },
        afterState: null,
        batter: { id: batterId, name: batterName },
        pitcher: { id: pitcherId, name: pitcherName },
        outs: outs,
        balls: balls,
        strikes: strikes,
        pitchCount: paPitches,
        pitcherPitchCount: gamePitches,
        feedTimecode: feedTc,
        feedTimestamp: feedTs,
        timestamp: evTime,
        eventTimestamp: evTime,
        note: 'A pending official-scorer ruling decides how the play is charged; ' +
          'it never removes a run from the score.',
      });
    }

    plays.forEach(function (play, playIdx) {
      var result = play.result || {};
      var events = Array.isArray(play.playEvents) ? play.playEvents : [];
      var foundOnEvent = false;
      events.forEach(function (ev, evIdx) {
        var type = ev && ev.details ? ev.details.eventType : null;
        if (!type || !OS_PENDING_TYPES[type]) return;
        foundOnEvent = true;
        var evTime = ev.endTime || ev.startTime || eventTimeForPlay(play, gameData);
        var reasonText = (ev.details && ev.details.description) || result.description ||
          'Official Scorer Ruling Pending';
        pushPending(play, playIdx, String(evIdx), type, reasonText, evTime, ev.count || play.count);
      });
      // `os_ruling_pending_primary` has `plateAppearance: true` in GET /api/v1/eventTypes,
      // so it may appear on `play.result.eventType` without a separate playEvent entry.
      if (!foundOnEvent && result.eventType && OS_PENDING_TYPES[result.eventType]) {
        pushPending(
          play,
          playIdx,
          'play',
          result.eventType,
          result.description || result.event || 'Official Scorer Ruling Pending',
          eventTimeForPlay(play, gameData),
          play.count
        );
      }
    });
    return out;
  }

  /* ------------------------------------------------------- scoring changes */

  /**
   * Snapshot every play's official classification, so a later reclassification
   * (hit <-> error <-> fielder's choice, out <-> hit, pending -> final, ...)
   * can be detected by diffing consecutive observations. The payload itself
   * carries no scoring-change marker.
   */
  function snapshotPlays(feed) {
    var plays = (feed && feed.liveData && feed.liveData.plays &&
      feed.liveData.plays.allPlays) || [];
    var gameData = (feed && feed.gameData) || {};
    var feedTc = (feed && feed.metaData && feed.metaData.timeStamp) || '';
    var feedTs = parseFeedTimecode(feed);
    var snap = {
      gamePk: (gameData.game && gameData.game.pk) || null,
      awayAbbr: teamAbbr(gameData, 'away'),
      homeAbbr: teamAbbr(gameData, 'home'),
      feedTimecode: feedTc,
      feedTimestamp: feedTs,
      plays: {},
    };
    plays.forEach(function (play, idx) {
      var about = play.about || {};
      var result = play.result || {};
      var key = String(about.atBatIndex === undefined ? idx : about.atBatIndex);
      var errorRunners = (Array.isArray(play.runners) ? play.runners : []).filter(function (r) {
        var mr = (r && r.details && r.details.movementReason) || '';
        return /error/i.test(mr);
      }).length;
      var events = Array.isArray(play.playEvents) ? play.playEvents : [];
      var eventPendingType = '';
      for (var i = 0; i < events.length; i += 1) {
        var t = events[i] && events[i].details && events[i].details.eventType;
        if (t && OS_PENDING_TYPES[t]) { eventPendingType = t; break; }
      }
      var isPending = Boolean(OS_PENDING_TYPES[result.eventType] || eventPendingType);
      var snapCount = play.count || {};
      var pitcherId = (play.matchup && play.matchup.pitcher && play.matchup.pitcher.id) || null;
      snap.plays[key] = {
        eventType: result.eventType || '',
        event: result.event || '',
        isOut: result.isOut === true,
        isComplete: typeof about.isComplete === 'boolean' ? about.isComplete : null,
        isPendingRuling: isPending,
        pendingType: OS_PENDING_TYPES[result.eventType] ? result.eventType : eventPendingType,
        outs: typeof snapCount.outs === 'number' ? snapCount.outs : null,
        balls: typeof snapCount.balls === 'number' ? snapCount.balls : null,
        strikes: typeof snapCount.strikes === 'number' ? snapCount.strikes : null,
        pitchCount: pitchCountForPlay(play),
        pitcherPitchCount: pitcherGamePitchCount(feed, pitcherId),
        description: result.description || '',
        rbi: typeof result.rbi === 'number' ? result.rbi : null,
        awayScore: typeof result.awayScore === 'number' ? result.awayScore : null,
        homeScore: typeof result.homeScore === 'number' ? result.homeScore : null,
        errors: errorRunners,
        inning: about.inning,
        halfInning: about.halfInning,
        batter: (play.matchup && play.matchup.batter && play.matchup.batter.fullName) || '',
        batterId: (play.matchup && play.matchup.batter && play.matchup.batter.id) || null,
        pitcher: (play.matchup && play.matchup.pitcher && play.matchup.pitcher.fullName) || '',
        pitcherId: pitcherId,
        feedTimecode: feedTc,
        timestamp: about.endTime || about.startTime || gameDateTimeOf(gameData),
      };
    });
    return snap;
  }

  // Verified official out event codes from GET /api/v1/eventTypes (checked 2026-12-07).
  var OUT_EVENTS = {
    field_out: true,
    force_out: true,
    grounded_into_double_play: true,
    strikeout: true,
    strikeout_double_play: true,
    strikeout_triple_play: true,
    double_play: true,
    triple_play: true,
    fielders_choice_out: true,
    sac_fly: true,
    sac_fly_double_play: true,
    sac_bunt: true,
    sac_bunt_double_play: true,
    other_out: true,
  };

  /**
   * Diff two snapshots. Returns { changes: [], irregularities: [] }.
   * A change needs an observable reclassification; a description/RBI/score edit
   * without one is an irregularity that is surfaced, never silently applied.
   * Normal in-progress plate appearances finishing for the first time (no prior
   * eventType and not marked `os_ruling_pending_*`) are skipped so live polling
   * never emits false scoring changes on ordinary at-bats.
   */
  function diffSnapshots(prev, next) {
    var changes = [];
    var irregularities = [];
    if (!prev || !next) return { changes: changes, irregularities: irregularities };
    var detectedAt = new Date().toISOString();

    Object.keys(next.plays).forEach(function (key) {
      var before = prev.plays[key];
      var after = next.plays[key];
      if (!before) return;

      // Ignore normal in-progress PA progression before any ruling was recorded.
      if (!before.eventType && !before.isPendingRuling) return;
      if (before.isComplete === false && after.isComplete === false && !before.eventType && !after.eventType) {
        return;
      }

      var pendingResolved = Boolean(
        before.isPendingRuling &&
        after.eventType &&
        !OS_PENDING_TYPES[after.eventType] &&
        !after.isPendingRuling
      );

      var reclassified = pendingResolved ||
        before.eventType !== after.eventType ||
        (before.isOut !== after.isOut) ||
        (before.outs !== null && after.outs !== null && before.outs !== after.outs) ||
        (before.errors !== after.errors);

      if (reclassified) {
        // Event time is the play's own official time (about.endTime/startTime),
        // or the official feed timecode if play time is absent — never poll time.
        var changeTime = after.timestamp || before.timestamp || next.feedTimestamp || '';
        var fromState = {
          event: before.event || (before.isPendingRuling ? 'Official Scorer Ruling Pending' : ''),
          eventType: before.eventType || before.pendingType || '',
          isOut: before.isOut,
          outs: before.outs,
          balls: before.balls,
          strikes: before.strikes,
          pitchCount: before.pitchCount,
          pitcherPitchCount: before.pitcherPitchCount === undefined ? null : before.pitcherPitchCount,
          rbi: before.rbi,
          errors: before.errors,
          score: { away: before.awayScore, home: before.homeScore },
          batter: before.batter || '',
          pitcher: before.pitcher || '',
          description: before.description || '',
          timestamp: before.timestamp || '',
          feedTimecode: before.feedTimecode || prev.feedTimecode || '',
        };
        var toState = {
          event: after.event || '',
          eventType: after.eventType || '',
          isOut: after.isOut,
          outs: after.outs,
          balls: after.balls,
          strikes: after.strikes,
          pitchCount: after.pitchCount,
          pitcherPitchCount: after.pitcherPitchCount === undefined ? null : after.pitcherPitchCount,
          rbi: after.rbi,
          errors: after.errors,
          score: { away: after.awayScore, home: after.homeScore },
          batter: after.batter || '',
          pitcher: after.pitcher || '',
          description: after.description || '',
          timestamp: after.timestamp || '',
          feedTimecode: after.feedTimecode || next.feedTimecode || '',
        };
        changes.push({
          id: String(next.gamePk) + ':' + key + ':score',
          gamePk: next.gamePk,
          awayAbbr: next.awayAbbr,
          homeAbbr: next.homeAbbr,
          inning: after.inning,
          halfInning: after.halfInning,
          atBatIndex: Number(key),
          batter: after.batter,
          batterId: after.batterId || null,
          pitcher: after.pitcher || '',
          pitcherId: after.pitcherId || null,
          outs: after.outs,
          balls: after.balls,
          strikes: after.strikes,
          pitchCount: after.pitchCount,
          pitcherPitchCount: after.pitcherPitchCount === undefined ? null : after.pitcherPitchCount,
          category: 'scoring_change',
          wasPendingRuling: pendingResolved,
          label: pendingResolved ? 'Official Scorer Ruling Posted' : 'Official Scoring Change',
          outcome: pendingResolved ? 'Ruling Posted' : 'Reclassified',
          from: fromState,
          to: toState,
          beforeState: fromState,
          afterState: toState,
          description: after.description,
          scoreBefore: { away: before.awayScore, home: before.homeScore },
          scoreBeforeObserved: true,
          scoreActual: { away: after.awayScore, home: after.homeScore },
          feedTimecode: next.feedTimecode || '',
          feedTimestamp: next.feedTimestamp || '',
          detectedAt: detectedAt,
          timestamp: changeTime,
          eventTimestamp: changeTime,
          note: pendingResolved
            ? 'Pending official-scorer ruling resolved between consecutive StatsAPI polls.'
            : 'Observed by diffing consecutive StatsAPI polls; the payload carries no scoring-change marker.',
        });
        return;
      }
      var softEdit = before.description !== after.description ||
        (before.rbi !== after.rbi) ||
        (before.awayScore !== after.awayScore) || (before.homeScore !== after.homeScore);
      if (softEdit) {
        var editTime = after.timestamp || before.timestamp || next.feedTimestamp || '';
        irregularities.push({
          id: String(next.gamePk) + ':' + key + ':edit',
          gamePk: next.gamePk,
          awayAbbr: next.awayAbbr,
          homeAbbr: next.homeAbbr,
          atBatIndex: Number(key),
          category: 'irregularity',
          label: 'Payload edit without reclassification',
          detail: 'Description/RBI/score changed with no change to the official ' +
            'classification (' + (before.eventType || '?') + '). Not corrected or hidden.',
          feedTimecode: next.feedTimecode || '',
          feedTimestamp: next.feedTimestamp || '',
          detectedAt: detectedAt,
          timestamp: editTime,
          eventTimestamp: editTime,
        });
      }
    });

    Object.keys(prev.plays).forEach(function (key) {
      if (next.plays[key]) return;
      var goneTime = (prev.plays[key] && prev.plays[key].timestamp) || next.feedTimestamp || '';
      irregularities.push({
        id: String(next.gamePk) + ':' + key + ':gone',
        gamePk: next.gamePk,
        awayAbbr: next.awayAbbr,
        homeAbbr: next.homeAbbr,
        atBatIndex: Number(key),
        category: 'irregularity',
        label: 'Play disappeared from payload',
        detail: 'Play ' + key + ' was present in the previous poll and is absent now.',
        feedTimecode: next.feedTimecode || '',
        feedTimestamp: next.feedTimestamp || '',
        detectedAt: detectedAt,
        timestamp: goneTime,
        eventTimestamp: goneTime,
      });
    });

    return { changes: changes, irregularities: irregularities };
  }

  /**
   * Compare two counter snapshots. A used-counter moving backwards is an
   * irregularity: it is flagged, never corrected.
   */
  function diffCounters(prev, next, meta) {
    var out = [];
    if (!prev || !next || !prev.available || !next.available) return out;
    var info = meta || {};
    var prefix = info.gamePk !== undefined && info.gamePk !== null ? String(info.gamePk) + ':' : '';
    var ts = info.feedTimestamp || '';
    var detectedAt = new Date().toISOString();
    ['mgr', 'abs'].forEach(function (kind) {
      ['away', 'home'].forEach(function (side) {
        var a = prev[kind] && prev[kind][side];
        var b = next[kind] && next[kind][side];
        if (!a || !b) return;
        var aUsed = typeof a.used === 'number' ? a.used : a.usedSuccessful;
        var bUsed = typeof b.used === 'number' ? b.used : b.usedSuccessful;
        if (typeof aUsed === 'number' && typeof bUsed === 'number' && bUsed < aUsed) {
          out.push({
            id: prefix + 'counter:' + kind + ':' + side + ':' + aUsed + 'to' + bUsed,
            gamePk: info.gamePk !== undefined ? info.gamePk : null,
            awayAbbr: info.awayAbbr || '',
            homeAbbr: info.homeAbbr || '',
            category: 'irregularity',
            label: 'Challenge counter moved backwards',
            detail: kind.toUpperCase() + ' ' + side + ' used counter went from ' + aUsed +
              ' to ' + bUsed + ' between polls. Reported as-is.',
            timestamp: ts,
            eventTimestamp: ts,
            detectedAt: detectedAt,
          });
        }
      });
    });
    return out;
  }

  global.Reviews = {
    buildStatusMap: buildStatusMap,
    statusMap: statusMap,
    statusInfo: statusInfo,
    isReviewStatus: isReviewStatus,
    categoryFromStatus: categoryFromStatus,
    classifyReview: classifyReview,
    outcomeText: outcomeText,
    counterSnapshot: counterSnapshot,
    counterLine: counterLine,
    countersSummary: countersSummary,
    extractGameReviews: extractGameReviews,
    extractActiveStatusReview: extractActiveStatusReview,
    attachLiveBeforeState: attachLiveBeforeState,
    extractPendingRulings: extractPendingRulings,
    snapshotPlays: snapshotPlays,
    diffSnapshots: diffSnapshots,
    diffCounters: diffCounters,
    eventTimeForPlay: eventTimeForPlay,
    pitchCountForPlay: pitchCountForPlay,
    pitcherGamePitchCount: pitcherGamePitchCount,
    parseFeedTimecode: parseFeedTimecode,
    OUT_EVENTS: OUT_EVENTS,
    OS_PENDING_TYPES: OS_PENDING_TYPES,
  };
})(window);
