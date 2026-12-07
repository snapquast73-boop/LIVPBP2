#!/usr/bin/env node
/* ============================================================================
 * server.mjs — HTTP server for MLB Live PBP with persistent feed logging.
 *
 * Serves static web assets and provides a shared persistence backend for
 * reviews, challenges, official-scorer pending rulings, and scoring changes.
 *
 * Persisted state lives in data/feed-log-<YYYY-MM-DD>.json so that any
 * client/browser visiting the website immediately receives all tracked
 * entries, scoring changes, and baselines across browsers and sessions.
 * ==========================================================================*/

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_DIR = __dirname;
const DATA_DIR = path.join(REPO_DIR, 'data');
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 8000;
const HOST = '0.0.0.0';

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function sendJSON(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJSON(res, statusCode, { error: message });
}

function getLogFilePath(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  return path.join(DATA_DIR, `feed-log-${dateStr}.json`);
}

function readLogFromDisk(dateStr) {
  const filePath = getLogFilePath(dateStr);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.warn(`[server] failed to read feed log for ${dateStr}:`, err);
    return null;
  }
}

/**
 * Merge an incoming feed log into an existing disk log idempotently.
 * Preserves all distinct rows, baselines, history chains, and irregularities.
 */
function mergeFeedLogPayloads(existing, incoming, dateStr) {
  const now = Date.now();
  if (!existing || typeof existing !== 'object' || existing.v !== 1) {
    return {
      v: 1,
      date: dateStr,
      savedAt: now,
      entries: Array.isArray(incoming.entries) ? incoming.entries : [],
      order: Array.isArray(incoming.order) ? incoming.order : [],
      snapshots: (incoming.snapshots && typeof incoming.snapshots === 'object') ? incoming.snapshots : {},
      irregularities: (incoming.irregularities && typeof incoming.irregularities === 'object') ? incoming.irregularities : {},
      grace: (incoming.grace && typeof incoming.grace === 'object') ? incoming.grace : {},
      settled: Array.isArray(incoming.settled) ? incoming.settled : [],
    };
  }

  // Merge entries by key: supports both flat client entries ({ id, ... })
  // from assets/js/feed-log.js and legacy nested entries ({ gamePk, review: { id } }).
  const entryMap = new Map();
  const orderList = [];

  function makeKey(entry) {
    if (!entry || typeof entry !== 'object') return null;
    if (typeof entry.id === 'string' && entry.id) return entry.id;
    if (entry.review && typeof entry.review === 'object') {
      return `${entry.gamePk}:${entry.review.id || entry.review.atBatIndex || ''}`;
    }
    return null;
  }

  (Array.isArray(existing.entries) ? existing.entries : []).forEach((e) => {
    const k = makeKey(e);
    if (!k) return;
    entryMap.set(k, e);
    if (!orderList.includes(k)) orderList.push(k);
  });

  (Array.isArray(incoming.entries) ? incoming.entries : []).forEach((e) => {
    const k = makeKey(e);
    if (!k) return;
    const prev = entryMap.get(k);
    if (!prev) {
      entryMap.set(k, e);
      if (!orderList.includes(k)) orderList.push(k);
    } else if (typeof e.id === 'string' && !e.review && !prev.review) {
      // Flat FeedLog entry shape: resolved supersedes inProgress; otherwise
      // choose by OBSERVATION time (observedAt) rather than shared official event
      // clock, falling back to timestamp for legacy rows. Always preserve sticky
      // live observation flag, initial live `beforeState`, earliest eventTime, and id.
      const prevTime = String(prev.eventTimestamp || prev.timestamp || '');
      const nextTime = String(e.eventTimestamp || e.timestamp || '');
      const prevMs = Date.parse(prevTime);
      const nextMs = Date.parse(nextTime);
      const prevSeen = Date.parse(prev.observedAt || '');
      const nextSeen = Date.parse(e.observedAt || '');
      let winner;
      if (prev.inProgress === true && e.inProgress === false) {
        winner = e;
      } else if (prev.inProgress === false && e.inProgress === true) {
        winner = prev;
      } else if (Number.isFinite(prevSeen) && Number.isFinite(nextSeen)) {
        winner = nextSeen >= prevSeen ? e : prev;
      } else if (Number.isFinite(nextSeen)) {
        winner = e;
      } else if (Number.isFinite(prevSeen)) {
        winner = e;
      } else if (Number.isFinite(prevMs) && Number.isFinite(nextMs)) {
        winner = nextMs >= prevMs ? e : prev;
      } else {
        winner = nextTime >= prevTime ? e : prev;
      }
      const loser = winner === e ? prev : e;
      const mergedFlat = { ...loser, ...winner, id: k };
      if (prev.scoreBeforeObserved === true || e.scoreBeforeObserved === true) {
        mergedFlat.scoreBeforeObserved = true;
      }
      if (prev.beforeState) mergedFlat.beforeState = prev.beforeState;
      else if (e.beforeState) mergedFlat.beforeState = e.beforeState;
      if (prevTime && nextTime && prevTime !== nextTime) {
        const earliest = (Number.isFinite(prevMs) && Number.isFinite(nextMs))
          ? (prevMs <= nextMs ? prevTime : nextTime)
          : (prevTime <= nextTime ? prevTime : nextTime);
        mergedFlat.eventTimestamp = earliest;
        mergedFlat.timestamp = earliest;
      }
      entryMap.set(k, mergedFlat);
    } else if (!prev.review) {
      // A retired nested { gamePk, review } entry arriving over an existing FLAT
      // row for the same key. The flat row is the modern, complete shape, so the
      // legacy entry must annotate it — never replace it, and never let its absent
      // `id` overwrite the row's identity (that used to blank `id`, and the client
      // silently dropped the row on its next read).
      entryMap.set(k, {
        ...prev,
        id: k,
        firstSeen: Math.min(prev.firstSeen || e.firstSeen || now, e.firstSeen || now),
        lastSeen: Math.max(prev.lastSeen || 0, e.lastSeen || 0, now),
        matchupLabel: prev.matchupLabel || e.matchupLabel || null,
      });
    } else {
      // Legacy nested { gamePk, review } over legacy: prefer most complete / latest seen
      const mergedEntry = {
        id: k,
        gamePk: e.gamePk || prev.gamePk,
        review: { ...(prev.review || {}), ...(e.review || {}) },
        firstSeen: Math.min(prev.firstSeen || e.firstSeen || now, e.firstSeen || prev.firstSeen || now),
        lastSeen: Math.max(prev.lastSeen || 0, e.lastSeen || 0, now),
        matchupLabel: e.matchupLabel || prev.matchupLabel || null,
      };
      // For scoring change: preserve longer history if present
      if (prev.review && prev.review.history && (!e.review || !e.review.history || e.review.history.length < prev.review.history.length)) {
        mergedEntry.review.history = prev.review.history;
      }
      entryMap.set(k, mergedEntry);
    }
  });

  // Merge snapshots (per gamePk -> snapshot object; merge nested plays map if present)
  const mergedSnapshots = { ...(existing.snapshots || {}) };
  if (incoming.snapshots && typeof incoming.snapshots === 'object') {
    Object.keys(incoming.snapshots).forEach((gamePk) => {
      const prevSnap = mergedSnapshots[gamePk];
      const nextSnap = incoming.snapshots[gamePk];
      if (prevSnap && typeof prevSnap === 'object' && nextSnap && typeof nextSnap === 'object') {
        const mergedPlays = (prevSnap.plays || nextSnap.plays)
          ? { ...(prevSnap.plays || {}), ...(nextSnap.plays || {}) }
          : undefined;
        mergedSnapshots[gamePk] = {
          ...prevSnap,
          ...nextSnap,
          ...(mergedPlays !== undefined ? { plays: mergedPlays } : {}),
        };
      } else {
        mergedSnapshots[gamePk] = nextSnap;
      }
    });
  }

  // Merge irregularities: supports both keyed irregularity objects from feed-log.js
  // ({ [id]: { id, category: 'irregularity', ... } }) and legacy per-gamePk string arrays.
  const mergedIrregularities = { ...(existing.irregularities || {}) };
  if (incoming.irregularities && typeof incoming.irregularities === 'object') {
    Object.keys(incoming.irregularities).forEach((key) => {
      const prevVal = mergedIrregularities[key];
      const nextVal = incoming.irregularities[key];
      if (Array.isArray(prevVal) || Array.isArray(nextVal)) {
        const prevNotes = Array.isArray(prevVal) ? prevVal : [];
        const newNotes = Array.isArray(nextVal) ? nextVal : [];
        const combined = [...prevNotes];
        newNotes.forEach((n) => {
          if (typeof n === 'string' && !combined.includes(n)) combined.push(n);
        });
        mergedIrregularities[key] = combined.slice(-30);
      } else if (nextVal && typeof nextVal === 'object') {
        mergedIrregularities[key] = (prevVal && typeof prevVal === 'object')
          ? { ...prevVal, ...nextVal }
          : nextVal;
      }
    });
  }

  // Merge grace
  const mergedGrace = { ...(existing.grace || {}), ...(incoming.grace || {}) };

  // Merge settled
  const settledSet = new Set([
    ...(Array.isArray(existing.settled) ? existing.settled : []),
    ...(Array.isArray(incoming.settled) ? incoming.settled : []),
  ]);

  return {
    v: 1,
    date: dateStr,
    savedAt: now,
    entries: orderList.map((k) => entryMap.get(k)).filter(Boolean),
    order: orderList,
    snapshots: mergedSnapshots,
    irregularities: mergedIrregularities,
    grace: mergedGrace,
    settled: [...settledSet],
  };
}

/* --------------------------------------------------------------- push (SSE)
 * Live tail of the shared feed log. Polling it (GET /api/feed-log) leaves a
 * window of up to the poll interval between "another browser/session wrote an
 * entry" and "this page sees it" — 15s in the shipped client. A Server-Sent
 * Events stream pushes each accepted write to every connected page
 * immediately, so the Replay Feed's rows and the scoreboard's scoring-change
 * chips appear as soon as ANY browser observed them, with no polling at all
 * (the client keeps its ordinary poll as a fallback when a stream cannot be
 * established — e.g. the static GitHub Pages deployment, where this endpoint
 * does not exist).
 */
const sseClients = new Set(); // { res, date }

function sseWrite(res, chunk) {
  try {
    return res.write(chunk);
  } catch (_) {
    return false;
  }
}

/** Push one merged log payload to every stream watching that date. */
function broadcastFeedLog(dateStr, payload) {
  if (!sseClients.size) return 0;
  let body;
  try {
    body = JSON.stringify(payload);
  } catch (err) {
    console.warn(`[server] could not serialize the feed log for push:`, err);
    return 0;
  }
  const frame = `event: feed-log\ndata: ${body}\n\n`;
  let sent = 0;
  sseClients.forEach((client) => {
    if (client.date !== dateStr) return;
    if (sseWrite(client.res, frame)) sent += 1;
  });
  return sent;
}

function writeLogToDisk(dateStr, payload) {
  const filePath = getLogFilePath(dateStr);
  if (!filePath) return false;
  try {
    const existing = readLogFromDisk(dateStr);
    const merged = mergeFeedLogPayloads(existing, payload, dateStr);
    const serialized = JSON.stringify(merged, null, 2);
    // Write atomically via temporary file
    const tempPath = `${filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tempPath, serialized, 'utf8');
    fs.renameSync(tempPath, filePath);

    // Update index
    const indexPath = path.join(DATA_DIR, 'feed-log-index.json');
    let index = {};
    if (fs.existsSync(indexPath)) {
      try { index = JSON.parse(fs.readFileSync(indexPath, 'utf8')) || {}; } catch (_) {}
    }
    index[dateStr] = merged.savedAt;
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
    return merged;
  } catch (err) {
    console.error(`[server] failed to write feed log for ${dateStr}:`, err);
    return false;
  }
}

/* --------------------------------------------- isolated scoring log storage
 * Kept completely separate from feed-log-*.json and sseClients so scoring-log
 * writes/clears/streams can never affect live alert feed persistence or pushes.
 */
const scoringSseClients = new Set(); // { res, date }

function getScoringLogFilePath(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  return path.join(DATA_DIR, `scoring-log-${dateStr}.json`);
}

function readScoringLogFromDisk(dateStr) {
  const filePath = getScoringLogFilePath(dateStr);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.warn(`[server] corrupt scoring log for ${dateStr}, ignoring:`, err.message);
    return null;
  }
}

function isScoringRow(row) {
  return Boolean(
    row && typeof row === 'object' && typeof row.id === 'string' && row.id &&
    (row.category === 'os_pending' || row.category === 'scoring_change')
  );
}

function mergeScoringLogPayloads(existing, incoming, dateStr) {
  const now = Date.now();
  const prevEntries = (existing && Array.isArray(existing.entries)) ? existing.entries.filter(isScoringRow) : [];
  const nextEntries = (incoming && Array.isArray(incoming.entries)) ? incoming.entries.filter(isScoringRow) : [];
  const clearedSet = new Set([
    ...((existing && Array.isArray(existing.clearedIds)) ? existing.clearedIds : []),
    ...((incoming && Array.isArray(incoming.clearedIds)) ? incoming.clearedIds : []),
  ].filter((id) => typeof id === 'string' && id));

  const byId = new Map();
  prevEntries.concat(nextEntries).forEach((row) => {
    const prev = byId.get(row.id);
    if (!prev) {
      byId.set(row.id, row);
      return;
    }
    const prevTime = String(prev.eventTimestamp || prev.timestamp || '');
    const nextTime = String(row.eventTimestamp || row.timestamp || '');
    const prevMs = Date.parse(prevTime);
    const nextMs = Date.parse(nextTime);
    let winner = (Number.isFinite(prevMs) && Number.isFinite(nextMs))
      ? (nextMs >= prevMs ? row : prev)
      : (nextTime >= prevTime ? row : prev);
    if (prev.category === 'os_pending' && row.category === 'scoring_change') winner = row;
    if (prev.inProgress === true && row.inProgress === false) winner = row;
    const loser = winner === row ? prev : row;
    const merged = { ...loser, ...winner };
    if (prev.beforeState) merged.beforeState = prev.beforeState;
    if (prev.category === 'scoring_change' && row.category === 'scoring_change' && prev.from) {
      merged.from = prev.from;
    }
    if (prev.wasPendingRuling || row.wasPendingRuling) merged.wasPendingRuling = true;
    if (prevTime && nextTime && prevTime !== nextTime) {
      const earliest = (Number.isFinite(prevMs) && Number.isFinite(nextMs))
        ? (prevMs <= nextMs ? prevTime : nextTime)
        : (prevTime <= nextTime ? prevTime : nextTime);
      merged.eventTimestamp = earliest;
      merged.timestamp = earliest;
    }
    byId.set(row.id, merged);
  });

  const entries = [...byId.values()].sort((a, b) => {
    const ta = Date.parse(a.eventTimestamp || a.timestamp || '');
    const tb = Date.parse(b.eventTimestamp || b.timestamp || '');
    if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) return tb - ta;
    return String(b.id).localeCompare(String(a.id));
  }).slice(0, 500);

  return {
    v: 1,
    date: dateStr,
    savedAt: now,
    entries,
    clearedIds: [...clearedSet].slice(-500),
  };
}

function broadcastScoringLog(dateStr, payload) {
  if (!scoringSseClients.size) return 0;
  let body;
  try {
    body = JSON.stringify(payload);
  } catch (_) {
    return 0;
  }
  const frame = `event: scoring-log\ndata: ${body}\n\n`;
  let sent = 0;
  scoringSseClients.forEach((client) => {
    if (client.date !== dateStr) return;
    if (sseWrite(client.res, frame)) sent += 1;
  });
  return sent;
}

function writeScoringLogToDisk(dateStr, payload) {
  const filePath = getScoringLogFilePath(dateStr);
  if (!filePath) return false;
  try {
    const existing = readScoringLogFromDisk(dateStr);
    const merged = mergeScoringLogPayloads(existing, payload, dateStr);
    const tempPath = `${filePath}.tmp.${Date.now()}`;
    fs.writeFileSync(tempPath, JSON.stringify(merged, null, 2), 'utf8');
    fs.renameSync(tempPath, filePath);

    const indexPath = path.join(DATA_DIR, 'scoring-log-index.json');
    let index = {};
    if (fs.existsSync(indexPath)) {
      try { index = JSON.parse(fs.readFileSync(indexPath, 'utf8')) || {}; } catch (_) {}
    }
    index[dateStr] = merged.savedAt;
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 2), 'utf8');
    return merged;
  } catch (err) {
    console.error(`[server] failed to write scoring log for ${dateStr}:`, err);
    return false;
  }
}

const server = http.createServer((req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  // --- API Endpoints ---

  // Health check
  if (pathname === '/api/health') {
    sendJSON(res, 200, { status: 'ok', uptime: process.uptime() });
    return;
  }

  // GET /api/feed-log/stream?date=YYYY-MM-DD — Server-Sent Events tail of the log.
  if (pathname === '/api/feed-log/stream' && req.method === 'GET') {
    const dateStr = reqUrl.searchParams.get('date');
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      sendError(res, 400, 'date query parameter in YYYY-MM-DD format is required');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Proxies (and some dev servers) buffer responses by default; these two
      // headers ask them not to, so frames are flushed as they are written.
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    // Ask the browser's EventSource to reconnect after 3s, and tell the client
    // the date this stream is for (so a late/duplicate frame is ignorable).
    sseWrite(res, `retry: 3000\nevent: connected\ndata: {"date":"${dateStr}"}\n\n`);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    const client = { res, date: dateStr };
    sseClients.add(client);
    // Heartbeat: keeps intermediaries from timing the connection out and lets
    // a dead peer be noticed without waiting for a write.
    const heartbeat = setInterval(() => { sseWrite(res, ': hb\n\n'); }, 20000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      sseClients.delete(client);
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('close', cleanup);
    // An initial snapshot, so a page that connects while another browser is
    // active adopts the current log immediately (the client merges it
    // idempotently, exactly like its ordinary GET).
    const current = readLogFromDisk(dateStr);
    if (current) sseWrite(res, `event: feed-log\ndata: ${JSON.stringify(current)}\n\n`);
    return;
  }

  // GET /api/feed-log?date=YYYY-MM-DD or /api/log?date=YYYY-MM-DD
  if ((pathname === '/api/feed-log' || pathname === '/api/log') && req.method === 'GET') {
    const dateStr = reqUrl.searchParams.get('date');
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      sendError(res, 400, 'date query parameter in YYYY-MM-DD format is required');
      return;
    }
    const log = readLogFromDisk(dateStr);
    if (log) {
      sendJSON(res, 200, log);
    } else {
      // Return empty valid structure if not yet created on disk
      sendJSON(res, 200, {
        v: 1,
        date: dateStr,
        savedAt: Date.now(),
        entries: [],
        order: [],
        snapshots: {},
        irregularities: {},
        grace: {},
        settled: [],
      });
    }
    return;
  }

  // POST /api/feed-log or /api/log
  if ((pathname === '/api/feed-log' || pathname === '/api/log') && req.method === 'POST') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) { // 50MB protection
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        if (!payload || typeof payload !== 'object' || payload.v !== 1 || !payload.date || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
          sendError(res, 400, 'Invalid payload: must be object with v: 1 and valid date (YYYY-MM-DD)');
          return;
        }
        const saved = writeLogToDisk(payload.date, payload);
        if (saved) {
          // Push the merged log to every open page for this date BEFORE the
          // POST response: the write is already durable, so another session's
          // page can show the new entry while this one is still being
          // acknowledged. (The posting page also receives it; its merge is
          // idempotent and produces no re-render.)
          const pushed = broadcastFeedLog(payload.date, saved);
          sendJSON(res, 200, {
            ok: true,
            date: payload.date,
            savedAt: saved.savedAt,
            entriesCount: saved.entries.length,
            pushed,
          });
        } else {
          sendError(res, 500, 'Failed to save feed log to disk');
        }
      } catch (err) {
        sendError(res, 400, `JSON parse error: ${err.message}`);
      }
    });
    return;
  }

  // --- Isolated Official Scoring Log API Endpoints ---

  if (pathname === '/api/scoring-log/stream' && req.method === 'GET') {
    const dateStr = reqUrl.searchParams.get('date');
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      sendError(res, 400, 'date query parameter in YYYY-MM-DD format is required');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    sseWrite(res, `retry: 3000\nevent: connected\ndata: {"date":"${dateStr}"}\n\n`);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    const client = { res, date: dateStr };
    scoringSseClients.add(client);
    const heartbeat = setInterval(() => { sseWrite(res, ': hb\n\n'); }, 20000);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      scoringSseClients.delete(client);
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('error', cleanup);
    const current = readScoringLogFromDisk(dateStr);
    if (current) {
      try {
        sseWrite(res, `event: scoring-log\ndata: ${JSON.stringify(current)}\n\n`);
      } catch (_) { /* ignore */ }
    }
    return;
  }

  if (pathname === '/api/scoring-log/dates' && req.method === 'GET') {
    try {
      const files = fs.readdirSync(DATA_DIR)
        .filter((f) => /^scoring-log-\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .map((f) => f.slice('scoring-log-'.length, -'.json'.length))
        .sort()
        .reverse();
      sendJSON(res, 200, { dates: files });
    } catch (err) {
      sendError(res, 500, `Failed to list scoring log dates: ${err.message}`);
    }
    return;
  }

  if (pathname === '/api/scoring-log' && req.method === 'GET') {
    const dateStr = reqUrl.searchParams.get('date');
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      sendError(res, 400, 'date query parameter in YYYY-MM-DD format is required');
      return;
    }
    const existing = readScoringLogFromDisk(dateStr);
    sendJSON(res, 200, existing || { v: 1, date: dateStr, savedAt: 0, entries: [], clearedIds: [] });
    return;
  }

  if (pathname === '/api/scoring-log' && req.method === 'POST') {
    let body = '';
    let aborted = false;
    const maxBytes = 10 * 1024 * 1024;
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        aborted = true;
        sendError(res, 413, 'Payload too large');
        req.destroy();
      }
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const payload = JSON.parse(body);
        const dateStr = payload && payload.date;
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          sendError(res, 400, 'payload.date in YYYY-MM-DD format is required');
          return;
        }
        const saved = writeScoringLogToDisk(dateStr, payload);
        if (saved) {
          broadcastScoringLog(dateStr, saved);
          sendJSON(res, 200, { ok: true, date: dateStr, entriesCount: saved.entries.length, savedAt: saved.savedAt });
        } else {
          sendError(res, 500, 'Failed to save scoring log to disk');
        }
      } catch (err) {
        sendError(res, 400, `JSON parse error: ${err.message}`);
      }
    });
    return;
  }

  // --- Static File Serving ---
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendError(res, 405, 'Method not allowed');
    return;
  }

  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(pathname);
  } catch (_) {
    sendError(res, 400, 'Bad Request: malformed URL encoding');
    return;
  }

  let safePath = path.normalize(decodedPathname).replace(/^(\.\.[\/\\])+/, '');
  if (safePath === '/' || safePath === '') safePath = '/index.html';
  if (safePath === '/reviews') safePath = '/reviews.html';
  if (safePath === '/game') safePath = '/game.html';
  if (safePath === '/scoring') safePath = '/scoring.html';
  if (safePath === '/flagged') safePath = '/flagged.html';

  const filePath = path.resolve(REPO_DIR, '.' + (safePath.startsWith('/') || safePath.startsWith('\\') ? safePath : '/' + safePath));

  // Security check: ensure path is strictly within REPO_DIR (prevent sibling-prefix bypass)
  if (filePath !== REPO_DIR && !filePath.startsWith(REPO_DIR + path.sep)) {
    sendError(res, 403, 'Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      // 404 fallback: if asking for an html page, check 404.html
      const notFoundPath = path.join(REPO_DIR, '404.html');
      if (fs.existsSync(notFoundPath)) {
        res.writeHead(404, {
          'Content-Type': 'text/html; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        fs.createReadStream(notFoundPath).pipe(res);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
      }
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[MLB Live PBP Server] listening on http://${HOST}:${PORT}`);
  console.log(`[MLB Live PBP Server] Serving ${REPO_DIR}`);
  console.log(`[MLB Live PBP Server] Feed log persistence directory: ${DATA_DIR}`);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
