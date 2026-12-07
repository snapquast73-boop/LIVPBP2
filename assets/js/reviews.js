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
    if (r.isOverturned === false) return 'Call on field stands';
    return r.inProgress === false ? 'Resolved' : 'Unknown';
  }

  /**
   * The official clock for an event, in milliseconds.
   *
   * Ordering must follow when the event happened, never when this page asked
   * for it (a poll after a rain delay would otherwise reshuffle the whole
   * feed). `about.endTime` / `about.startTime` are the play's own official
   * timestamps; a pitch event carries the same pair on the event itself when
   * the payload includes it. `gameDate` is only a last resort.
   *
   * Returns NaN when the payload carries no clock at all — callers must treat
   * that as "time not observed" instead of inventing one.
   */
  function eventTimeMs(about, event, gameData) {
    var candidates = [
      about && about.endTime,
      event && event.endTime,
      event && event.startTime,
      about && about.startTime,
      gameData && gameData.datetime && gameData.datetime.dateTime,
      gameData && gameData.gameDate,
    ];
    var best = NaN;
    candidates.forEach(function (iso) {
      if (!iso) return;
      var t = Date.parse(iso);
      if (Number.isFinite(t) && (!Number.isFinite(best) || t > best)) best = t;
    });
    return best;
  }

  /** ISO form of a millisecond clock; '' when the clock was not observed. */
  function toIso(ms) {
    return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
  }

  /**
   * How exact the event clock is:
   *   'second' — the play or pitch carried its own start/end time
   *   'date'   — only the game date was available (shown as a date, not a time)
   *   'none'   — no clock at all (rendered as "time not observed")
   */
  function timestampPrecision(about, event, gameData, scope) {
    var own = (scope === 'event' && event && (event.endTime || event.startTime)) ||
      (about && (about.endTime || about.startTime));
    if (own && Number.isFinite(Date.parse(own))) return 'second';
    if (gameData && (gameData.datetime && gameData.datetime.dateTime || gameData.gameDate)) {
      return 'date';
    }
    return 'none';
  }

  /**
   * The bloat-free subset of `reviewDetails` worth keeping on a row. The raw
   * object is never copied onto an entry, so operator-only fields cannot leak
   * into the trackers as "Official payload: …" text.
   */
  function reviewDetailsSubset(rd) {
    var r = rd || {};
    return {
      reviewType: r.reviewType || '',
      isOverturned: r.isOverturned === undefined ? null : r.isOverturned,
      inProgress: r.inProgress === undefined ? null : r.inProgress,
    };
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

        // Event clock: the play's own official time (never the poll time).
        // A pitch-scoped row is stamped with its own pitch event when the
        // payload carries one, otherwise with the play it belongs to.
        var pitchEvent = null;
        if (d.playIndex !== null && d.playIndex !== undefined) {
          pitchEvent = (play.playEvents || [])[d.playIndex] || null;
        }
        var eventMs = d.scope === 'event'
          ? eventTimeMs(about, pitchEvent, gameData)
          : eventTimeMs(about, null, gameData);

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
          batter: {
            id: (play.matchup && play.matchup.batter && play.matchup.batter.id) || null,
            name: (play.matchup && play.matchup.batter && play.matchup.batter.fullName) || '',
          },
          pitcher: {
            id: (play.matchup && play.matchup.pitcher && play.matchup.pitcher.id) || null,
            name: (play.matchup && play.matchup.pitcher && play.matchup.pitcher.fullName) || '',
          },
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
          challengerSide: challenger.side,
          challengerAbbr: challenger.abbr,
          challengerRole: challenger.role,
          counterLine: counterLine(counters, challenger.side,
            challenger.side === 'away' ? awayAbbr : homeAbbr,
            cls.category === 'abs' ? 'abs' : 'mgr'),
          countersSummary: countersSummary(counters, awayAbbr, homeAbbr),
          counters: counters,
          gameStatus: (gameData.status && gameData.status.detailedState) || '',
          // `timestamp` is the event's official clock and is the ONLY sort key
          // the feeds use. `observedAt` records when this browser saw the row and
          // is never shown; `timestampPrecision` says whether the clock came from
          // the play itself or only from its date.
          timestamp: toIso(eventMs),
          timestampPrecision: timestampPrecision(about, pitchEvent, gameData, d.scope),
          observedAt: new Date().toISOString(),
          // Named `reviewSummary`, not `review`: a top-level `review` key is the
          // discriminator for the server's retired nested { gamePk, review }
          // entry shape, and a flat row carrying it would be merged as one.
          reviewSummary: reviewDetailsSubset(rd),
        };

        if (pitchEvent) {
          var ev = pitchEvent;
          if (ev) {
            if (ev.count) entry.countAfter = { balls: ev.count.balls, strikes: ev.count.strikes };
            if (typeof ev.pitchNumber === 'number') {
              entry.pitchCountBefore = Math.max(0, ev.pitchNumber - 1);
              entry.pitchNumber = ev.pitchNumber;
            }
          }
        }
        items.push(entry);
      });
    });

    return items;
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
    var out = [];
    plays.forEach(function (play, playIdx) {
      var about = play.about || {};
      var result = play.result || {};
      var events = Array.isArray(play.playEvents) ? play.playEvents : [];
      events.forEach(function (ev, evIdx) {
        var type = ev && ev.details ? ev.details.eventType : null;
        if (!type || !OS_PENDING_TYPES[type]) return;
        var eventMs = eventTimeMs(about, ev, gameData);
        out.push({
          id: String(gamePk) + ':' + about.atBatIndex + ':os:' + evIdx,
          gamePk: gamePk,
          awayAbbr: awayAbbr,
          homeAbbr: homeAbbr,
          inning: about.inning,
          halfInning: about.halfInning,
          atBatIndex: about.atBatIndex,
          category: 'os_pending',
          label: OS_PENDING_TYPES[type],
          reason: (ev.details && ev.details.description) || result.description ||
            'Official Scorer Ruling Pending',
          outcome: 'Pending',
          inProgress: true,
          isOverturned: false,
          runsAtRisk: 0,
          scoringRunners: [],
          scoreBefore: scoreBeforePlay(playIdx > 0 ? plays[playIdx - 1] : null),
          scoreActual: scoreFromResult(play),
          possibleAfter: null,
          batter: {
            id: (play.matchup && play.matchup.batter && play.matchup.batter.id) || null,
            name: (play.matchup && play.matchup.batter && play.matchup.batter.fullName) || '',
          },
          pitcher: {
            id: (play.matchup && play.matchup.pitcher && play.matchup.pitcher.id) || null,
            name: (play.matchup && play.matchup.pitcher && play.matchup.pitcher.fullName) || '',
          },
          timestamp: toIso(eventMs),
          timestampPrecision: timestampPrecision(about, ev, gameData, 'event'),
          observedAt: new Date().toISOString(),
        });
      });
    });
    return out;
  }

  /* ------------------------------------------------------- scoring changes */

  /**
   * Snapshot every completed play's official classification, so a later
   * reclassification (hit <-> error <-> fielder's choice, out <-> hit, ...) can
   * be detected by diffing consecutive observations. The payload itself carries
   * no scoring-change marker.
   */
  function snapshotPlays(feed) {
    var plays = (feed && feed.liveData && feed.liveData.plays &&
      feed.liveData.plays.allPlays) || [];
    var gameData = (feed && feed.gameData) || {};
    var snap = {
      gamePk: (gameData.game && gameData.game.pk) || null,
      awayAbbr: teamAbbr(gameData, 'away'),
      homeAbbr: teamAbbr(gameData, 'home'),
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
      snap.plays[key] = {
        eventType: result.eventType || '',
        event: result.event || '',
        isOut: result.isOut === true,
        outs: (play.count && typeof play.count.outs === 'number') ? play.count.outs : null,
        description: result.description || '',
        rbi: typeof result.rbi === 'number' ? result.rbi : null,
        awayScore: typeof result.awayScore === 'number' ? result.awayScore : null,
        homeScore: typeof result.homeScore === 'number' ? result.homeScore : null,
        errors: errorRunners,
        inning: about.inning,
        halfInning: about.halfInning,
        batter: (play.matchup && play.matchup.batter && play.matchup.batter.fullName) || '',
        // The play's own official clock, so a detected change is stamped with
        // when the play happened, not when the diff was noticed.
        endTime: (about && about.endTime) || '',
        startTime: (about && about.startTime) || '',
        timeMs: eventTimeMs(about, null, gameData),
      };
    });
    return snap;
  }

  /** Small deterministic string hash (djb2) — ids for content-defined rows. */
  function hashOf(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i += 1) {
      h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    }
    return h.toString(36);
  }

  var OUT_EVENTS = {
    groundout: true, flyout: true, lineout: true, popout: true, strikeout: true,
    forceout: true, grounded_into_dp: true, sac_fly: true, sac_bunt: true,
    field_out: true, double_play: true, triple_play: true, fielders_choice_out: true,
  };

  /**
   * Diff two snapshots. Returns { changes: [], irregularities: [] }.
   * A change needs an observable reclassification; a description/RBI/score edit
   * without one is an irregularity that is surfaced, never silently applied.
   */
  function diffSnapshots(prev, next) {
    var changes = [];
    var irregularities = [];
    if (!prev || !next) return { changes: changes, irregularities: irregularities };

    Object.keys(next.plays).forEach(function (key) {
      var before = prev.plays[key];
      var after = next.plays[key];
      if (!before) return;
      var reclassified = before.eventType !== after.eventType ||
        (before.isOut !== after.isOut) ||
        (before.outs !== null && after.outs !== null && before.outs !== after.outs) ||
        (before.errors !== after.errors);
      var changedMs = Number.isFinite(after.timeMs) ? after.timeMs : Date.parse(after.endTime);
      if (reclassified) {
        // The scoring change itself has no published clock; the event that was
        // reclassified does. `observedAt` records when the diff was seen.
        //
        // The id names the transition, not the poll: re-observing the same
        // hit->error change after a reload or a second tab produces the same id,
        // so it is merged (and never re-alerted) instead of appearing again.
        changes.push({
          id: String(next.gamePk) + ':' + key + ':chg:' +
            (before.eventType || '?') + '_' + (before.isOut ? 1 : 0) + '-' +
            (after.eventType || '?') + '_' + (after.isOut ? 1 : 0),
          gamePk: next.gamePk,
          awayAbbr: next.awayAbbr,
          homeAbbr: next.homeAbbr,
          inning: after.inning,
          halfInning: after.halfInning,
          atBatIndex: Number(key),
          batter: after.batter,
          category: 'scoring_change',
          label: 'Official Scoring Change',
          from: { event: before.event, eventType: before.eventType, isOut: before.isOut },
          to: { event: after.event, eventType: after.eventType, isOut: after.isOut },
          description: after.description,
          scoreActual: { away: after.awayScore, home: after.homeScore },
          scoreBefore: { away: before.awayScore, home: before.homeScore },
          timestamp: toIso(changedMs),
          timestampPrecision: Number.isFinite(changedMs) ? 'second' : 'date',
          observedAt: new Date().toISOString(),
        });
        return;
      }
      // An edit to the description / RBI / score with no change to the
      // classification is still an official-scorer edit (a charge rewritten
      // without changing hit<->error, e.g. an RBI credited later). It is
      // published as a scoring change, but its id hashes the edit itself so the
      // same edit observed again (next poll, next tab, after a reload) maps to
      // the same row and is merged rather than re-alerted. Two different edits
      // of one play are two rows, which is what actually happened.
      var softEdit = before.description !== after.description ||
        (before.rbi !== after.rbi) ||
        (before.awayScore !== after.awayScore) || (before.homeScore !== after.homeScore);
      if (softEdit) {
        changes.push({
          id: String(next.gamePk) + ':' + key + ':edit:' + hashOf([
            before.description, after.description, before.rbi, after.rbi,
            before.awayScore, after.awayScore, before.homeScore, after.homeScore,
          ].join('|')),
          gamePk: next.gamePk,
          awayAbbr: next.awayAbbr,
          homeAbbr: next.homeAbbr,
          inning: after.inning,
          halfInning: after.halfInning,
          atBatIndex: Number(key),
          batter: after.batter,
          category: 'scoring_change',
          label: 'Official Scoring Edit',
          fieldChanged: before.description !== after.description ? 'description'
            : (before.rbi !== after.rbi ? 'RBI' : 'score'),
          from: { event: before.event, eventType: before.eventType, isOut: before.isOut, description: before.description },
          to: { event: after.event, eventType: after.eventType, isOut: after.isOut, description: after.description },
          description: after.description,
          scoreBefore: { away: before.awayScore, home: before.homeScore },
          scoreActual: { away: after.awayScore, home: after.homeScore },
          timestamp: toIso(changedMs),
          timestampPrecision: Number.isFinite(changedMs) ? 'second' : 'date',
          observedAt: new Date().toISOString(),
        });
        return;
      }
    });

    Object.keys(prev.plays).forEach(function (key) {
      if (next.plays[key]) return;
      irregularities.push({
        id: String(next.gamePk) + ':' + key + ':gone',
        gamePk: next.gamePk,
        awayAbbr: next.awayAbbr,
        homeAbbr: next.homeAbbr,
        atBatIndex: Number(key),
        category: 'irregularity',
        label: 'Play disappeared from payload',
        detail: 'Play ' + key + ' was present in the previous poll and is absent now.',
        timestamp: new Date().toISOString(),
      });
    });

    return { changes: changes, irregularities: irregularities };
  }

  /**
   * Compare two counter snapshots. A used-counter moving backwards is an
   * irregularity: it is flagged, never corrected.
   */
  function diffCounters(prev, next) {
    var out = [];
    if (!prev || !next || !prev.available || !next.available) return out;
    ['mgr', 'abs'].forEach(function (kind) {
      ['away', 'home'].forEach(function (side) {
        var a = prev[kind] && prev[kind][side];
        var b = next[kind] && next[kind][side];
        if (!a || !b) return;
        var aUsed = typeof a.used === 'number' ? a.used : a.usedSuccessful;
        var bUsed = typeof b.used === 'number' ? b.used : b.usedSuccessful;
        if (typeof aUsed === 'number' && typeof bUsed === 'number' && bUsed < aUsed) {
          out.push({
            category: 'irregularity',
            label: 'Challenge counter moved backwards',
            detail: kind.toUpperCase() + ' ' + side + ' used counter went from ' + aUsed +
              ' to ' + bUsed + ' between polls. Reported as-is.',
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
    extractPendingRulings: extractPendingRulings,
    snapshotPlays: snapshotPlays,
    diffSnapshots: diffSnapshots,
    diffCounters: diffCounters,
    OUT_EVENTS: OUT_EVENTS,
    OS_PENDING_TYPES: OS_PENDING_TYPES,
  };
})(window);
