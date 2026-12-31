// RageClickRadar dashboard — pages ranking and per-page detail views.

import { getPages, getHotspots } from './api.js';
import {
  SIGNALS,
  emptyGlyph,
  fmtScore,
  h,
  heatmapHash,
  maxScore,
  noticeCard,
  pageHash,
  plural,
  rowNavigates,
  scoreMeter,
  sessionsHash,
  signalChips,
  signalMark,
  timeEl,
} from './ui.js';

const SNIPPET = '<script src="/radar.js" defer></script>';

// --- Empty state ----------------------------------------------------------

function copyBlock(code) {
  const btn = h('button', { class: 'copy-btn', type: 'button' }, 'Copy');
  let timer;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      btn.textContent = 'Copied';
    } catch {
      btn.textContent = 'Copy failed';
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      btn.textContent = 'Copy';
    }, 1600);
  });
  return h('div', { class: 'copy-block' }, h('code', {}, code), btn);
}

function emptyState() {
  return h(
    'div',
    { class: 'empty-card' },
    emptyGlyph(),
    h('h2', {}, 'No signals yet'),
    h('p', {}, 'The collector is running but has not received anything. Start with either of these.'),
    h(
      'div',
      { class: 'empty-options' },
      h(
        'section',
        {},
        h('h3', {}, 'Install the tracker'),
        h('p', {}, 'Add this line before the closing body tag of your site.'),
        copyBlock(SNIPPET),
      ),
      h(
        'section',
        {},
        h('h3', {}, 'Try it with sample data'),
        h('p', {}, 'Fill the dashboard with synthetic sessions from the demo site.'),
        copyBlock('npm run seed'),
      ),
    ),
  );
}

// --- Pages ranking view ---------------------------------------------------

// The API lists at most this many pages (PAGES_LIMIT in server/queries.js).
const PAGES_LISTED_MAX = 200;

// All signals on the listed pages, split by type.
function overview(pages) {
  const where =
    pages.length < PAGES_LISTED_MAX ? plural(pages.length, 'page') : `the ${pages.length} highest-scoring pages`;
  const totals = SIGNALS.map((sig) => ({
    ...sig,
    n: pages.reduce((sum, p) => sum + (p.counts[sig.key] || 0), 0),
  }));
  const total = totals.reduce((sum, t) => sum + t.n, 0);
  return h(
    'section',
    { class: 'overview', 'aria-label': 'Signals by type' },
    h(
      'p',
      { class: 'overview-total' },
      h('b', {}, total.toLocaleString('en')),
      ` signal${total === 1 ? '' : 's'} on ${where}`,
    ),
    h(
      'div',
      { class: 'split-bar', 'aria-hidden': 'true' },
      ...totals
        .filter((t) => t.n > 0)
        .map((t) => h('span', { class: `sig--${t.key}`, title: `${t.title}: ${t.n}`, style: { 'flex-grow': String(t.n) } })),
    ),
    h(
      'ul',
      { class: 'split-legend' },
      ...totals.map((t) =>
        h('li', {}, signalMark(t.key), h('span', {}, t.title), h('b', {}, t.n.toLocaleString('en'))),
      ),
    ),
  );
}

function pagesTable(pages) {
  const max = maxScore(pages);
  const body = h('tbody', {});
  for (const p of pages) {
    const row = h(
      'tr',
      {},
      h('td', { class: 'cell-page' }, h('a', { href: pageHash(p.page) }, p.page)),
      h('td', { class: 'cell-score' }, scoreMeter(p.score, max)),
      h('td', { class: 'cell-signals' }, signalChips(p.counts)),
      h('td', { class: 'num', 'data-label': 'Sessions' }, p.sessions.toLocaleString('en')),
      h('td', { class: 'cell-when', 'data-label': 'Last seen' }, timeEl(p.lastSeen)),
    );
    rowNavigates(row, pageHash(p.page));
    body.append(row);
  }

  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'data-table pages-table' },
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, 'Page'),
          h('th', { scope: 'col' }, 'Score'),
          h('th', { scope: 'col' }, 'Signals'),
          h('th', { scope: 'col', class: 'num' }, 'Sessions'),
          h('th', { scope: 'col' }, 'Last seen'),
        ),
      ),
      body,
    ),
  );
}

/** Pages ranking view (route #/pages). */
export async function renderPagesList(ctx) {
  const pages = await getPages();
  const header = h(
    'div',
    { class: 'view-header' },
    h('h1', {}, 'Pages by frustration'),
    h('p', { class: 'view-sub' }, 'The highest score is where people struggle most.'),
  );
  if (!Array.isArray(pages) || pages.length === 0) {
    ctx.paint(header, emptyState());
    return;
  }
  ctx.paint(header, overview(pages), pagesTable(pages));
}

// --- Page detail view -----------------------------------------------------

function stat(label, value, sigKey) {
  return h(
    'div',
    { class: `stat${value === '0' ? ' is-zero' : ''}` },
    h('dt', {}, sigKey && signalMark(sigKey), label),
    h('dd', {}, value),
  );
}

function hotspotsList(hotspots) {
  if (!hotspots.length) {
    return h('p', { class: 'empty-note' }, 'No element on this page has a signal yet.');
  }
  const max = maxScore(hotspots);
  return h(
    'ol',
    { class: 'hotspots' },
    ...hotspots.map((hs, i) =>
      h(
        'li',
        { class: 'hotspot' },
        h('span', { class: 'rank', 'aria-hidden': 'true' }, String(i + 1)),
        h('code', { class: 'hotspot-selector' }, hs.selector),
        signalChips(hs.counts),
        scoreMeter(hs.score, max),
        h(
          'span',
          { class: 'hotspot-mag', title: 'Clicks, touched fields and deletions behind these signals' },
          plural(hs.totalMagnitude, 'action'),
        ),
      ),
    ),
  );
}

/** Per-page detail view (route #/page?page=X). */
export async function renderPageDetail(ctx, params) {
  const { page } = params;
  if (!page) {
    ctx.paint(noticeCard('No page selected', null, h('a', { href: '#/pages' }, 'Go to pages')));
    return;
  }

  const [pages, res] = await Promise.all([getPages({ page }), getHotspots(page)]);
  const summary = (Array.isArray(pages) && pages[0]) || null;
  const counts = (summary && summary.counts) || (res && res.totals) || {};

  ctx.paint(
    h(
      'div',
      { class: 'view-header view-header--split' },
      h(
        'div',
        {},
        h('a', { class: 'back-link', href: '#/pages' }, 'All pages'),
        h('h1', { class: 'mono-title' }, page),
        summary && h('p', { class: 'view-sub' }, 'Last activity ', timeEl(summary.lastSeen)),
      ),
      h(
        'div',
        { class: 'view-actions' },
        h('a', { class: 'btn', href: sessionsHash(page) }, 'View sessions'),
        h('a', { class: 'btn btn--primary', href: heatmapHash(page) }, 'Open heatmap'),
      ),
    ),
    h(
      'dl',
      { class: 'stats' },
      summary && stat('Score', fmtScore(summary.score)),
      ...SIGNALS.map((sig) => stat(sig.title, (counts[sig.key] || 0).toLocaleString('en'), sig.key)),
      summary && stat('Sessions', summary.sessions.toLocaleString('en')),
    ),
    h(
      'section',
      { class: 'hotspots-section' },
      h('h2', {}, 'Confusion hotspots'),
      h('p', { class: 'view-sub' }, 'The elements behind the score, worst first.'),
      hotspotsList(res && Array.isArray(res.hotspots) ? res.hotspots : []),
    ),
  );
}
