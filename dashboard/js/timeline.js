// RageClickRadar dashboard — session list and per-session timeline views.
//
//   #/sessions[?page=/path]   renderSessions: recent sessions, newest first,
//                             optionally filtered to sessions touching one page
//   #/session?id=s_abc        renderSession: one timeline lane per page visited
//
// A lane is an inline <svg> with a time axis and one row per signal type. It is
// drawn at the real pixel width of its container and redrawn on resize, so text
// and markers keep their size on narrow screens instead of shrinking with it.

import { getSessions, getSession } from './api.js';
import {
  SIGNALS,
  SIGNAL_BY_KEY,
  emptyGlyph,
  fmtDuration,
  h,
  noticeCard,
  pageHash,
  plural,
  rowNavigates,
  sessionHash,
  signalChips,
  svg,
  timeEl,
} from './ui.js';

function deviceLabel(vw, vh) {
  const kind = typeof vw === 'number' && vw <= 600 ? 'Mobile' : 'Desktop';
  return typeof vw === 'number' && typeof vh === 'number' ? `${kind} ${vw}×${vh}` : kind;
}

// --- Sessions list view ---------------------------------------------------

function emptySessions(filterPage) {
  return h(
    'div',
    { class: 'empty-card' },
    emptyGlyph(),
    h('h2', {}, filterPage ? 'No sessions on this page' : 'No sessions yet'),
    h(
      'p',
      {},
      filterPage
        ? 'No recorded session has a signal on this page.'
        : 'Sessions show up here as soon as the tracker sends its first signal.',
    ),
  );
}

function filterBar(filterPage) {
  return h(
    'p',
    { class: 'filter-bar' },
    'Only sessions on ',
    h('code', {}, filterPage),
    h('a', { href: '#/sessions' }, 'Show all sessions'),
  );
}

function sessionsTable(sessions) {
  const body = h('tbody', {});
  for (const s of sessions) {
    const row = h(
      'tr',
      {},
      h('td', { class: 'cell-page' }, h('a', { href: sessionHash(s.id) }, s.id)),
      h('td', { class: 'cell-when', 'data-label': 'Last seen' }, timeEl(s.lastSeen)),
      h('td', { class: 'cell-device', 'data-label': 'Device' }, deviceLabel(s.vw, s.vh)),
      h(
        'td',
        { class: 'cell-paths' },
        h(
          'span',
          { class: 'paths' },
          ...s.pages.map((p) => h('code', { title: p }, p)),
          s.pageCount > s.pages.length &&
            h('span', { class: 'muted' }, `and ${(s.pageCount - s.pages.length).toLocaleString('en')} more`),
        ),
      ),
      h('td', { class: 'num', 'data-label': 'Signals' }, s.events.toLocaleString('en')),
      h('td', { class: 'cell-signals' }, signalChips(s.counts)),
    );
    rowNavigates(row, sessionHash(s.id));
    body.append(row);
  }

  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'data-table sessions-table' },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, 'Session'),
          h('th', { scope: 'col' }, 'Last seen'),
          h('th', { scope: 'col' }, 'Device'),
          h('th', { scope: 'col' }, 'Pages'),
          h('th', { scope: 'col', class: 'num' }, 'Signals'),
          h('th', { scope: 'col' }, 'Breakdown'),
        ),
      ),
      body,
    ),
  );
}

/** Session list (route #/sessions[?page=X]). */
export async function renderSessions(ctx, params) {
  const filterPage = params.page || null;
  const sessions = await getSessions(filterPage ? { page: filterPage } : undefined);
  ctx.paint(
    h(
      'div',
      { class: 'view-header' },
      h('h1', {}, 'Sessions'),
      h('p', { class: 'view-sub' }, 'Newest first. Open one to see what went wrong and when.'),
    ),
    filterPage && filterBar(filterPage),
    Array.isArray(sessions) && sessions.length ? sessionsTable(sessions) : emptySessions(filterPage),
  );
}

// --- Timeline geometry (pure) ----------------------------------------------

/**
 * Evenly spaced axis ticks for 0..maxMs, at most `maxTicks` intervals. The step
 * doubles past the table, so the tick count stays bounded for any input.
 * @returns {{axisMax: number, ticks: number[]}}
 */
export function axisTicks(maxMs, maxTicks = 6) {
  const axisMax = Number.isFinite(maxMs) && maxMs > 0 ? maxMs : 1000;
  const steps = [500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000];
  let step = steps.find((s) => axisMax / s <= maxTicks) || steps[steps.length - 1];
  while (axisMax / step > maxTicks) step *= 2;
  const ticks = [];
  for (let i = 0; i * step <= axisMax; i++) ticks.push(i * step);
  // The axis ends on the last event. Label that end, and drop a regular tick
  // that would sit so close to it that the two labels collide.
  if (ticks[ticks.length - 1] < axisMax) {
    if (ticks.length > 1 && axisMax - ticks[ticks.length - 1] < step * 0.45) ticks.pop();
    ticks.push(axisMax);
  }
  return { axisMax, ticks };
}

// Marker radius grows a little with magnitude, then stops.
function markerRadius(n) {
  return 4.5 + Math.min(Math.max(Number(n) || 1, 1), 8) * 0.45;
}

// --- Session detail: timeline lanes ---------------------------------------

// One line on what the event's magnitude means for its type.
function describe(ev) {
  const m = ev.meta && typeof ev.meta === 'object' ? ev.meta : {};
  const n = Number(ev.n) || 1;
  if (ev.type === 'formaband') {
    const dwell = Number.isFinite(m.dwell) ? ` over ${fmtDuration(m.dwell)}` : '';
    return `${plural(n, 'field')} touched${dwell}`;
  }
  if (ev.type === 'correction') {
    return Number.isFinite(m.i) ? `${plural(n, 'deletion')}, ${plural(m.i, 'insertion')}` : plural(n, 'deletion');
  }
  return ev.type === 'rage' ? `${plural(n, 'click')} in a burst` : plural(n, 'click');
}

function shapeEl(sig, cx, cy, r) {
  const cls = `sig--${sig.key} tl-shape`;
  if (!sig.points) return svg('circle', { class: cls, cx, cy, r });
  const pts = sig.points.map(([x, y]) => `${(cx + x * r).toFixed(1)},${(cy + y * r).toFixed(1)}`);
  return svg('polygon', { class: cls, points: pts.join(' ') });
}

const LANE = { gutter: 96, padR: 22, padT: 6, row: 30, axisGap: 6, axisH: 22 };

function drawLane(events, width, tooltip, animate) {
  const left = LANE.gutter;
  const right = Math.max(left + 60, width - LANE.padR);
  const rowsBottom = LANE.padT + SIGNALS.length * LANE.row;
  const axisY = rowsBottom + LANE.axisGap;
  const height = axisY + LANE.axisH;

  const maxTs = events.reduce((m, e) => Math.max(m, Number(e.ts) || 0), 0);
  const { axisMax, ticks } = axisTicks(maxTs, right - left < 420 ? 3 : 6);
  const xFor = (ts) => left + (Math.max(0, Number(ts) || 0) / axisMax) * (right - left);

  const root = svg('svg', {
    class: `lane-svg${animate ? ' is-entering' : ''}`,
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'group',
    'aria-label': 'Signals over time',
  });

  for (const t of ticks) {
    const x = xFor(t).toFixed(1);
    root.append(
      svg('line', { class: 'lane-grid', x1: x, x2: x, y1: LANE.padT, y2: axisY }),
      svg('text', { class: 'lane-tick', x, y: height - 5, 'text-anchor': 'middle' }, fmtDuration(t)),
    );
  }

  SIGNALS.forEach((sig, i) => {
    const cy = LANE.padT + i * LANE.row + LANE.row / 2;
    root.append(
      svg('line', { class: 'lane-row', x1: left, x2: right, y1: cy, y2: cy }),
      shapeEl(sig, 6, cy, 4.5),
      svg('text', { class: 'lane-label', x: 18, y: cy + 4.5 }, sig.label),
    );

    // Markers sit on the row line; only ones that would overlap step off it.
    let prevX = -Infinity;
    let side = 1;
    const row = [];
    for (const ev of events) {
      if (ev.type !== sig.key) continue;
      const x = xFor(ev.ts);
      const r = markerRadius(ev.n);
      const crowded = x - prevX < r * 2;
      side = crowded ? -side : 1;
      const y = cy + (crowded ? side * 6 : 0);
      prevX = x;
      const marker = svg(
        'g',
        {
          class: 'tl-marker',
          tabindex: row.length ? '-1' : '0',
          role: 'img',
          'aria-label': `${sig.title} at ${fmtDuration(ev.ts)}, ${ev.selector || 'no selector'}, ${describe(ev)}`,
          style: { '--t': (Math.max(0, ev.ts) / axisMax || 0).toFixed(3) },
        },
        svg('circle', { class: 'tl-hit', cx: x.toFixed(1), cy: y, r: 13 }),
        shapeEl(sig, x, y, r),
      );
      tooltip.attach(marker, sig, ev);
      row.push(marker);
      root.append(marker);
    }
    arrowKeys(row);
  });
  return root;
}

// One tab stop per row, with the arrow keys moving along it. A busy session can
// hold thousands of markers, far too many to tab through.
function arrowKeys(row) {
  row.forEach((marker, i) => {
    marker.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: row.length - 1 }[e.key];
      if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (row[to]) row[to].focus();
    });
    marker.addEventListener('focus', () => {
      for (const m of row) m.setAttribute('tabindex', m === marker ? '0' : '-1');
    });
  });
}

// One tooltip shared by every lane, positioned inside the lanes container.
function createTooltip(container) {
  const tip = h('div', { class: 'tl-tooltip', 'aria-hidden': 'true' });
  const hide = () => tip.classList.remove('is-visible');

  function show(marker, sig, ev) {
    tip.replaceChildren(
      h('b', { class: `sig--${sig.key}` }, h('span', { class: 'sig-mark' }), sig.title),
      h('code', {}, ev.selector || 'no selector'),
      h('span', {}, describe(ev)),
      h('span', {}, `${fmtDuration(ev.ts)} after the page opened`),
    );
    const box = container.getBoundingClientRect();
    const m = marker.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    const center = m.left - box.left + m.width / 2;
    const x = Math.max(half, Math.min(center, box.width - half));
    tip.style.setProperty('--x', `${Math.round(x)}px`);
    tip.style.setProperty('--y', `${Math.round(m.top - box.top)}px`);
    tip.classList.add('is-visible');
  }

  return {
    el: tip,
    hide,
    attach(marker, sig, ev) {
      const open = () => show(marker, sig, ev);
      marker.addEventListener('pointerenter', open);
      marker.addEventListener('pointerleave', hide);
      marker.addEventListener('focus', open);
      marker.addEventListener('blur', hide);
      marker.addEventListener('click', open); // touch
    },
  };
}

// Events grouped per page, in the order the pages were visited.
function groupByPage(events, pages) {
  const groups = new Map(pages.map((p) => [p, []]));
  for (const ev of events) {
    if (!SIGNAL_BY_KEY[ev.type]) continue;
    groups.get(ev.page).push(ev);
  }
  return groups;
}

/** Single session (route #/session?id=X). */
export async function renderSession(ctx, params) {
  if (!params.id) {
    ctx.paint(noticeCard('No session selected', null, h('a', { href: '#/sessions' }, 'Go to sessions')));
    return;
  }

  const session = await getSession(params.id);
  const events = Array.isArray(session.events) ? session.events : [];
  const groups = groupByPage(events, session.pages);

  const lanes = h('div', { class: 'lanes' });
  const tooltip = createTooltip(lanes);
  const plots = [];
  for (const [page, evs] of groups) {
    const plot = h('div', { class: 'lane-plot' });
    plots.push({ plot, evs, width: 0 });
    lanes.append(
      h(
        'section',
        { class: 'lane' },
        h(
          'header',
          { class: 'lane-head' },
          h('h2', {}, h('a', { href: pageHash(page) }, page)),
          h('span', { class: 'muted' }, plural(evs.length, 'signal')),
        ),
        plot,
      ),
    );
  }
  if (!groups.size) lanes.append(h('p', { class: 'empty-note' }, 'This session has no signals.'));
  lanes.append(tooltip.el);

  const painted = ctx.paint(
    h(
      'div',
      { class: 'view-header' },
      h('a', { class: 'back-link', href: '#/sessions' }, 'All sessions'),
      h('h1', { class: 'mono-title' }, session.id),
      h(
        'ul',
        { class: 'facts' },
        h('li', {}, deviceLabel(session.vw, session.vh)),
        h('li', {}, plural(session.total, 'signal')),
        h('li', {}, plural(groups.size, 'page')),
        h('li', {}, 'Started ', timeEl(session.startedAt)),
      ),
    ),
    session.total > events.length &&
      h('p', { class: 'banner' }, `Showing ${events.length.toLocaleString('en')} of ${plural(session.total, 'signal')}.`),
    lanes,
  );
  if (!painted) return;

  const draw = () => {
    for (const p of plots) {
      const width = Math.floor(p.plot.clientWidth);
      if (!width || width === p.width) continue;
      const first = p.width === 0;
      p.width = width;
      tooltip.hide();
      // Markers are drawn in the same order every time, so an index is enough to
      // give keyboard focus back after a resize.
      const focused = [...p.plot.querySelectorAll('.tl-marker')].indexOf(document.activeElement);
      p.plot.replaceChildren(drawLane(p.evs, width, tooltip, first));
      if (focused >= 0) p.plot.querySelectorAll('.tl-marker')[focused].focus({ preventScroll: true });
    }
  };
  draw();
  const observer = new ResizeObserver(draw);
  for (const p of plots) observer.observe(p.plot);
  ctx.signal.addEventListener('abort', () => observer.disconnect());
}
