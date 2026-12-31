// RageClickRadar — read/aggregation API (queries + handlers).
// All SQL lives here as prepared, fully-parameterized statements. The query
// functions are pure ((db, params) -> plain data) so the unit tests can drive
// them directly without an HTTP layer; the *Handler wrappers below adapt them
// to the (req, res, ctx) contract used by http.js.
//
// Scoring rule: every event ROW contributes SCORE_WEIGHTS[type] once (one row
// == one detected signal occurrence). The `count` column is signal magnitude
// (e.g. clicks in a rage burst), surfaced as `n`/`totalMagnitude` but never
// multiplied into the confusion score.

import { CONFIG } from '../shared/config.js';

const WEIGHTS = CONFIG.SCORE_WEIGHTS;
const TYPES = Object.freeze(['rage', 'dead', 'formaband', 'correction']);
const VALID_TYPES = new Set(TYPES);
const MAX_SESSIONS_LIMIT = 200;
const DEFAULT_SESSIONS_LIMIT = 50;
// Hard result caps that bound response size and query cost on busy pages.
// Rows are ordered before the cap, so each keeps the top-N under its ordering.
const PAGES_LIMIT = 200;
const HOTSPOTS_LIMIT = 200;
const HEATMAP_POINTS_LIMIT = 20000;
const SESSION_EVENTS_LIMIT = 5000;
// Paths listed per row of the session list; `pageCount` has the real number.
const SESSION_PAGES_LIMIT = 10;

/**
 * Error carrying an HTTP status for invalid input (400) or missing resources
 * (404). Handlers translate it into a JSON { error } response.
 */
export class QueryError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'QueryError';
    this.status = status;
  }
}

// --- Param helpers --------------------------------------------------------

// Require a non-empty string page param.
function requirePage(params) {
  const page = params && params.page;
  if (typeof page !== 'string' || page.length === 0) {
    throw new QueryError('page is required');
  }
  return page;
}

// Optional signal type, validated against the known set.
function optionalType(params) {
  const type = params && params.type;
  if (type === undefined || type === null || type === '') return null;
  if (typeof type !== 'string' || !VALID_TYPES.has(type)) {
    throw new QueryError('invalid type');
  }
  return type;
}

// Optional integer param. Accepts numbers or numeric strings; absent -> null;
// present-but-not-an-integer -> 400.
function optionalInt(params, key) {
  const raw = params ? params[key] : undefined;
  if (raw === undefined || raw === null || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(n)) {
    throw new QueryError(`invalid ${key}`);
  }
  return n;
}

// Build a zeroed per-type counts object.
function zeroCounts() {
  return { rage: 0, dead: 0, formaband: 0, correction: 0 };
}

// Per-type row counts for one GROUP BY group, as SQL select columns. COALESCE
// keeps an empty group at 0 rather than NULL. Returns the SQL plus its arguments
// in placeholder order.
function countsSql() {
  const counts = TYPES.map(
    (t) => `COALESCE(SUM(CASE WHEN type = ? THEN 1 ELSE 0 END), 0) AS ${t}`,
  ).join(', ');
  return { sql: counts, args: [...TYPES] };
}

// Per-type counts and weighted score for one GROUP BY group. Each event row
// contributes its type's weight once (the score rule above). Types and weights
// come from constants, but still go in as bound parameters.
function scoreAndCountsSql() {
  const arms = TYPES.map(() => 'WHEN ? THEN ?').join(' ');
  const score = `SUM(CASE type ${arms} ELSE 0 END) AS score`;
  const counts = countsSql();
  return {
    sql: `${score}, ${counts.sql}`,
    args: [...TYPES.flatMap((t) => [t, WEIGHTS[t] || 0]), ...counts.args],
  };
}

// Copy the per-type columns from a row into a counts object, keeping its key order.
function countsFromRow(row) {
  const counts = zeroCounts();
  for (const t of TYPES) counts[t] = row[t];
  return counts;
}

// --- Queries --------------------------------------------------------------

/**
 * Per-page confusion summary, ranked by weighted score descending. With
 * `page`, only that page's entry (or an empty list when it has no signals).
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{page?:string}} [params]
 * @returns {Array<{page:string, score:number, counts:object, sessions:number, lastSeen:number}>}
 */
export function getPages(db, params) {
  const page = (params && params.page) || null;
  // Ties on score fall back to page ascending, which is the order the
  // pre-SQL implementation produced, so the cap keeps the same pages.
  const agg = scoreAndCountsSql();
  const rows = db
    .prepare(
      'SELECT page, COUNT(DISTINCT session_id) AS sessions, MAX(received_at) AS lastSeen, ' +
        `${agg.sql} ` +
        `FROM events ${page ? 'WHERE page = ? ' : ''}` +
        'GROUP BY page ORDER BY score DESC, page ASC LIMIT ?',
    )
    .all(...agg.args, ...(page ? [page] : []), PAGES_LIMIT);

  return rows.map((r) => ({
    page: r.page,
    score: r.score,
    counts: countsFromRow(r),
    sessions: r.sessions,
    lastSeen: r.lastSeen,
  }));
}

/**
 * Coordinate points for a page's heatmap. Only rows with both x and y present
 * are returned (form/correction rows without coordinates fall out naturally).
 * The cap keeps the newest points, so a busy page shows current behavior.
 * `vw` is the viewport width the click was made at; the vwMin/vwMax filters use it.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{page:string, type?:string, vwMin?:number, vwMax?:number}} params
 */
export function getHeatmap(db, params) {
  const page = requirePage(params);
  const type = optionalType(params);
  const vwMin = optionalInt(params, 'vwMin');
  const vwMax = optionalInt(params, 'vwMax');

  // Rows from before 0.3.0 have no width of their own (see db.js).
  const vw = 'COALESCE(e.vw, s.vw)';
  const clauses = ['e.page = ?', 'e.x IS NOT NULL', 'e.y IS NOT NULL'];
  const args = [page];
  if (type !== null) {
    clauses.push('e.type = ?');
    args.push(type);
  }
  if (vwMin !== null) {
    clauses.push(`${vw} >= ?`);
    args.push(vwMin);
  }
  if (vwMax !== null) {
    clauses.push(`${vw} <= ?`);
    args.push(vwMax);
  }

  const rows = db
    .prepare(
      'SELECT e.x AS x, e.y AS y, e.doc_w AS docW, e.doc_h AS docH, ' +
        `e.type AS type, e.count AS n, ${vw} AS vw ` +
        'FROM events e JOIN sessions s ON s.id = e.session_id ' +
        'WHERE ' +
        clauses.join(' AND ') +
        ' ORDER BY e.id DESC' +
        ` LIMIT ${HEATMAP_POINTS_LIMIT}`,
    )
    .all(...args);

  // Back to oldest-first, re-wrapped as plain objects (sqlite rows have a null
  // prototype).
  const points = rows.reverse().map((r) => ({
    x: r.x,
    y: r.y,
    docW: r.docW,
    docH: r.docH,
    type: r.type,
    n: r.n,
    vw: r.vw,
  }));

  return { page, points };
}

/**
 * Selector-level hotspots for a page, ranked by weighted score descending and
 * capped at HOTSPOTS_LIMIT. Rows with a NULL or empty selector are skipped.
 *
 * `totals` is an additive field: per-type row counts for the whole page, over
 * every selector including NULL and empty ones and not subject to the cap. Use
 * it for page-wide figures; summing `hotspots[].counts` undercounts.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{page:string}} params
 * @returns {{page:string, hotspots:Array, totals:{rage:number, dead:number, formaband:number, correction:number}}}
 */
export function getHotspots(db, params) {
  const page = requirePage(params);
  const agg = scoreAndCountsSql();

  // Ties on score fall back to selector ascending, matching the pre-SQL order.
  const rows = db
    .prepare(
      'SELECT selector, ' +
        `${agg.sql}, ` +
        'COALESCE(SUM(count), 0) AS totalMagnitude ' +
        "FROM events WHERE page = ? AND selector IS NOT NULL AND selector <> '' " +
        'GROUP BY selector ORDER BY score DESC, selector ASC LIMIT ?',
    )
    .all(...agg.args, page, HOTSPOTS_LIMIT);

  const hotspots = rows.map((r) => ({
    selector: r.selector,
    score: r.score,
    counts: countsFromRow(r),
    totalMagnitude: r.totalMagnitude,
  }));

  const totals = countsSql();
  const totalRow = db
    .prepare(`SELECT ${totals.sql} FROM events WHERE page = ?`)
    .get(...totals.args, page);
  return { page, hotspots, totals: countsFromRow(totalRow) };
}

/**
 * Session list, newest-first by last_seen. An optional page filter restricts
 * both which sessions appear (those with at least one event on the page) and
 * the per-session aggregates, which are computed over the matching events.
 * `pages` holds at most SESSION_PAGES_LIMIT paths; `pageCount` counts them all.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{page?:string, limit?:number}} params
 */
export function getSessions(db, params) {
  const pageRaw = params ? params.page : undefined;
  let page = null;
  if (pageRaw !== undefined && pageRaw !== null && pageRaw !== '') {
    if (typeof pageRaw !== 'string') throw new QueryError('invalid page');
    page = pageRaw;
  }

  let limit = optionalInt(params, 'limit');
  if (limit === null) limit = DEFAULT_SESSIONS_LIMIT;
  if (limit < 1) throw new QueryError('invalid limit');
  if (limit > MAX_SESSIONS_LIMIT) limit = MAX_SESSIONS_LIMIT;

  const sessionRows = page
    ? db
        .prepare(
          'SELECT s.id, s.started_at AS startedAt, s.last_seen AS lastSeen, s.vw, s.vh ' +
            'FROM sessions s ' +
            'WHERE EXISTS (SELECT 1 FROM events e WHERE e.session_id = s.id AND e.page = ?) ' +
            'ORDER BY s.last_seen DESC LIMIT ?',
        )
        .all(page, limit)
    : db
        .prepare(
          'SELECT id, started_at AS startedAt, last_seen AS lastSeen, vw, vh ' +
            'FROM sessions ORDER BY last_seen DESC LIMIT ?',
        )
        .all(limit);

  if (sessionRows.length === 0) return [];

  // Aggregated in SQL: the collector is open, so one session can hold any number
  // of events and paths, and neither may be loaded here in full.
  const pageFilter = page ? ' AND page = ?' : '';
  const pageArgs = page ? [page] : [];
  const counts = countsSql();
  const totals = db.prepare(
    `SELECT COUNT(*) AS events, COUNT(DISTINCT page) AS pageCount, ${counts.sql} ` +
      `FROM events WHERE session_id = ?${pageFilter}`,
  );
  const paths = db.prepare(
    `SELECT DISTINCT page FROM events WHERE session_id = ?${pageFilter} LIMIT ?`,
  );

  return sessionRows.map((s) => {
    const row = totals.get(...counts.args, s.id, ...pageArgs);
    return {
      id: s.id,
      startedAt: s.startedAt,
      lastSeen: s.lastSeen,
      vw: s.vw,
      vh: s.vh,
      events: row.events,
      pages: paths
        .all(s.id, ...pageArgs, SESSION_PAGES_LIMIT)
        .map((r) => r.page)
        .sort(),
      pageCount: row.pageCount,
      counts: countsFromRow(row),
    };
  });
}

/**
 * Full detail for one session, with its events ordered by ts ascending and
 * capped at SESSION_EVENTS_LIMIT; `total` counts them all. `pages` lists the
 * paths in the order they were visited, which ts cannot tell: it restarts at
 * zero on every page load.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} id
 */
export function getSessionDetail(db, id) {
  if (typeof id !== 'string' || id.length === 0) {
    throw new QueryError('id is required');
  }
  const session = db
    .prepare('SELECT id, vw, vh, started_at AS startedAt FROM sessions WHERE id = ?')
    .get(id);
  if (!session) {
    throw new QueryError('session not found', 404);
  }

  const rows = db
    .prepare(
      'SELECT id, page, type, ts, x, y, selector, count AS n, meta ' +
        'FROM events WHERE session_id = ? ORDER BY ts ASC' +
        ` LIMIT ${SESSION_EVENTS_LIMIT}`,
    )
    .all(id);

  const { total } = db
    .prepare('SELECT COUNT(*) AS total FROM events WHERE session_id = ?')
    .get(id);
  const firstId = new Map();
  for (const r of rows) firstId.set(r.page, Math.min(r.id, firstId.get(r.page) ?? Infinity));
  const pages = [...firstId.keys()].sort((a, b) => firstId.get(a) - firstId.get(b));

  const events = rows.map((r) => {
    let meta = null;
    if (r.meta !== null && r.meta !== undefined) {
      // meta is JSON text; fall back to the raw string if an old row was truncated.
      try {
        meta = JSON.parse(r.meta);
      } catch {
        meta = r.meta;
      }
    }
    return {
      page: r.page,
      type: r.type,
      ts: r.ts,
      x: r.x,
      y: r.y,
      selector: r.selector,
      n: r.n,
      meta,
    };
  });

  return {
    id: session.id,
    vw: session.vw,
    vh: session.vh,
    startedAt: session.startedAt,
    total,
    pages,
    events,
  };
}

// --- HTTP handlers --------------------------------------------------------

function sendJson(res, status, obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
  });
  res.end(payload);
}

// Parse the request URL's query string into a plain object of strings.
function queryParams(req) {
  const url = new URL(req.url, 'http://localhost');
  const out = {};
  for (const [k, v] of url.searchParams) out[k] = v;
  return out;
}

// Wrap a pure query function into an (req, res, ctx) handler. QueryError ->
// its status; anything else bubbles to http.js's 500 catch.
function handlerFor(extract) {
  return (req, res, ctx) => {
    let result;
    try {
      result = extract(ctx.db, req);
    } catch (err) {
      if (err instanceof QueryError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      throw err;
    }
    sendJson(res, 200, result);
  };
}

export const pagesHandler = handlerFor((db, req) => getPages(db, queryParams(req)));
export const heatmapHandler = handlerFor((db, req) => getHeatmap(db, queryParams(req)));
export const hotspotsHandler = handlerFor((db, req) => getHotspots(db, queryParams(req)));
export const sessionsHandler = handlerFor((db, req) => getSessions(db, queryParams(req)));
// Exact-path router: session detail is addressed as /api/session?id=...
export const sessionDetailHandler = handlerFor((db, req) =>
  getSessionDetail(db, queryParams(req).id),
);

/**
 * Register every read endpoint on the router.
 * @param {(method:string, routePath:string, handler:Function)=>void} registerRoute
 */
export function registerReadRoutes(registerRoute) {
  registerRoute('GET', '/api/pages', pagesHandler);
  registerRoute('GET', '/api/heatmap', heatmapHandler);
  registerRoute('GET', '/api/hotspots', hotspotsHandler);
  registerRoute('GET', '/api/sessions', sessionsHandler);
  registerRoute('GET', '/api/session', sessionDetailHandler);
}
