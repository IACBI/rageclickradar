// RageClickRadar dashboard — heatmap view (route #/heatmap?page=X).
//
// Shows the page itself in an iframe at the width it was captured at, with a
// heat layer on top. The iframe is sandboxed WITHOUT allow-scripts, so the page's
// own tracker never runs and viewing a heatmap cannot create signals.
//
// Changing a filter keeps the iframe and only repaints the heat, unless the new
// points were captured at another width. If the page cannot be embedded (HTTP
// error, framing refused, load timeout) the view falls back to wireframe.js.

import { getHeatmap, getHotspots } from './api.js';
import { dominantDims, heatField, rampTable } from './heat.js';
import { renderWireframe } from './wireframe.js';
import {
  SIGNALS,
  emptyGlyph,
  errorCard,
  h,
  loadingEl,
  motionAllowed,
  noticeCard,
  pageHash,
  plural,
  signalMark,
} from './ui.js';

// Form abandonment and corrections carry no click position, so they have
// nothing to plot and are not offered as filters.
const PLOTTED = SIGNALS.filter((s) => s.key === 'rage' || s.key === 'dead');
const UNPLOTTED = SIGNALS.filter((s) => !PLOTTED.includes(s));

const MOBILE_MAX = 600;
const BANDS = {
  all: { label: 'All widths' },
  mobile: { label: `Mobile, up to ${MOBILE_MAX}px`, vwMax: MOBILE_MAX },
  desktop: { label: `Desktop, over ${MOBILE_MAX}px`, vwMin: MOBILE_MAX + 1 },
};

const IFRAME_TIMEOUT_MS = 3000;
const NOTICE_REDACTED =
  'No live preview: identifiers in this path were stored as :id, so it does not point to a real page. Showing an outline instead.';
const NOTICE_NOT_EMBEDDABLE = 'No live preview: this page could not be embedded here. Showing an outline instead.';

/**
 * Whether `page` may be loaded into the preview frame. It comes from the URL
 * hash and from the open collector, so it is resolved the way the browser would
 * and must stay on this origin. That rejects schemes, //host, and spellings the
 * URL parser normalizes into //host, such as /\host.
 */
export function isEmbeddablePath(page, origin) {
  const s = String(page || '');
  if (!s.startsWith('/')) return false;
  try {
    return new URL(s, origin).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

// Redacted paths store identifiers as ':id' (see server/collect.js), so a path
// like /users/:id names no real route and cannot be loaded into the preview frame.
export function isRedactedPath(page) {
  return String(page || '').split('/').includes(':id');
}

let ramp;
function paintHeat(canvas, points, width, height) {
  const field = heatField(points, width, height);
  canvas.width = field.w;
  canvas.height = field.h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(field.w, field.h);
  // One 32-bit write per pixel; both views share the machine's byte order.
  ramp ||= new Uint32Array(rampTable().buffer);
  const pixels = new Uint32Array(img.data.buffer);
  for (let i = 0; i < field.data.length; i++) {
    const v = field.data[i];
    if (v === 0) continue;
    // The square root keeps quiet areas visible next to a very hot spot.
    pixels[i] = ramp[Math.round(Math.sqrt(v) * 255)];
  }
  ctx.putImageData(img, 0, 0);
  if (motionAllowed()) canvas.animate({ opacity: [0, 1] }, { duration: 280, easing: 'ease-out' });
}

/**
 * The live preview: iframe plus heat canvas, scaled to fit its container.
 * Resolves to null when the page cannot be embedded. Aborting `signal` tears the
 * stage down, also while it is still loading.
 */
function createStage(host, page, dims, signal) {
  const iframe = h('iframe', {
    src: page,
    sandbox: 'allow-same-origin',
    scrolling: 'no',
    inert: true, // a picture of the page: keep its links out of the tab order
    title: `Preview of ${page}`,
  });
  const canvas = h('canvas', { role: 'img' });
  const note = h('p', { class: 'hm-note', hidden: true }, 'No clicks for this filter.');
  const stage = h('div', { class: 'hm-stage' }, iframe, canvas);
  const fit = h('div', { class: 'hm-fit' }, stage);
  const scroll = h('div', { class: 'hm-scroll', tabindex: '0', role: 'region', 'aria-label': 'Heatmap' }, fit);
  const frame = h('div', { class: 'hm-frame is-loading' }, scroll, note);
  host.replaceChildren(loadingEl('Loading page preview…'), frame);

  let height = dims.docH;
  function layout() {
    const scale = Math.min(1, Math.max(120, scroll.clientWidth) / dims.docW);
    stage.style.width = `${dims.docW}px`;
    stage.style.height = `${height}px`;
    stage.style.transform = `scale(${scale})`;
    fit.style.width = `${dims.docW * scale}px`;
    fit.style.height = `${height * scale}px`;
  }
  layout();
  const observer = new ResizeObserver(layout);
  observer.observe(scroll);

  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), IFRAME_TIMEOUT_MS);
    signal.addEventListener('abort', () => {
      observer.disconnect();
      finish(false);
    });
    let settled = false;

    function finish(ok) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok) {
        observer.disconnect();
        resolve(null);
        return;
      }
      layout();
      frame.classList.remove('is-loading');
      host.replaceChildren(frame);
      resolve({
        docW: dims.docW,
        paint(points, label) {
          note.hidden = points.length > 0;
          canvas.setAttribute('aria-label', label);
          paintHeat(canvas, points, dims.docW, height);
        },
      });
    }

    // An error page still fires `load` in an iframe, so check the status too.
    const probe = fetch(page, { headers: { accept: 'text/html' }, signal }).then(
      (res) => res.ok && /text\/html/i.test(res.headers.get('content-type') || ''),
      () => false,
    );
    probe.then((ok) => ok || finish(false));

    iframe.addEventListener('load', async () => {
      let doc = null;
      try {
        doc = iframe.contentDocument;
      } catch {
        // cross-origin after a redirect
      }
      if (!doc || !doc.body || !(await probe)) {
        finish(false);
        return;
      }
      // The document may be taller now than when the points were captured.
      height = Math.min(30000, Math.max(dims.docH, doc.documentElement.scrollHeight));
      finish(true);
    });
  });
}

export default async function renderHeatmap(ctx, params) {
  const { page } = params;
  if (!page) {
    ctx.paint(noticeCard('No page selected', null, h('a', { href: '#/pages' }, 'Go to pages')));
    return;
  }

  const [everything, hot] = await Promise.all([getHeatmap({ page }), getHotspots(page)]);
  if (ctx.signal.aborted) return;
  const allPoints = Array.isArray(everything && everything.points) ? everything.points : [];
  const hotspots = Array.isArray(hot && hot.hotspots) ? hot.hotspots : [];
  const totals = (hot && hot.totals) || {};

  // Phone and desktop layouts put the same element in different places, so
  // when both were captured, start with the one that has more clicks.
  const mobile = allPoints.filter((p) => p.vw <= MOBILE_MAX).length;
  const mixed = mobile > 0 && mobile < allPoints.length;
  let band = !mixed ? 'all' : mobile > allPoints.length / 2 ? 'mobile' : 'desktop';
  let type = null; // null = every plotted type
  let stage = null;
  let embeddable = !isRedactedPath(page) && isEmbeddablePath(page, location.origin);
  let request = 0; // only the newest refresh may touch the view

  // --- Controls ---
  const typeInput = (key, label, mark) => {
    const input = h('input', { type: 'radio', name: 'hm-type', value: key || 'all' });
    input.checked = type === key;
    input.addEventListener('change', () => {
      type = key;
      refresh();
    });
    return h('label', { class: 'segment' }, input, h('span', {}, mark, label));
  };
  const bandSelect = h(
    'select',
    {},
    ...Object.entries(BANDS).map(([key, def]) => h('option', { value: key }, def.label)),
  );
  bandSelect.value = band;
  bandSelect.addEventListener('change', () => {
    band = bandSelect.value;
    refresh();
  });

  const main = h('div', { class: 'hm-main' });
  const caption = h('p', { class: 'hm-count', role: 'status' });
  const missing = UNPLOTTED.filter((s) => totals[s.key] > 0);

  const painted = ctx.paint(
    h(
      'div',
      { class: 'view-header' },
      h('a', { class: 'back-link', href: pageHash(page) }, 'Page detail'),
      h('h1', { class: 'mono-title' }, page),
      h('p', { class: 'view-sub' }, 'Where people clicked in frustration.'),
    ),
    h(
      'div',
      { class: 'hm-controls' },
      h(
        'fieldset',
        { class: 'segments' },
        h('legend', { class: 'visually-hidden' }, 'Signal type'),
        typeInput(null, 'All clicks'),
        ...PLOTTED.map((sig) => typeInput(sig.key, sig.title, signalMark(sig.key))),
      ),
      h('label', { class: 'hm-band' }, 'Screen width', bandSelect),
      h(
        'div',
        { class: 'hm-legend' },
        caption,
        h('span', { class: 'heat-scale' }, 'Fewer', h('i', { 'aria-hidden': 'true' }), 'More'),
      ),
    ),
    main,
    missing.length > 0 &&
      h(
        'p',
        { class: 'hm-missing' },
        `Not on the map, because they have no click position: ${missing
          .map((s) => `${s.title.toLowerCase()} (${totals[s.key]})`)
          .join(', ')}. `,
        h('a', { href: pageHash(page) }, 'See them in page detail'),
      ),
  );
  if (!painted) return;

  let disposeOutline = () => {};
  let stageLife = new AbortController();
  ctx.signal.addEventListener('abort', () => {
    disposeOutline();
    stageLife.abort();
  });

  function outline(points, notice) {
    stage = null;
    disposeOutline();
    disposeOutline = renderWireframe(main, { points, hotspots, ...dominantDims(points), notice });
  }

  function empty() {
    stage = null;
    disposeOutline();
    main.replaceChildren(
      h(
        'div',
        { class: 'empty-card' },
        emptyGlyph(),
        h('h2', {}, 'No clicks for this filter'),
        h('p', {}, 'Choose another signal type or screen width.'),
      ),
    );
  }

  async function refresh() {
    const mine = ++request;
    if (!stage) stageLife.abort(); // a preview still loading for older filters
    const current = () => mine === request && !ctx.signal.aborted;
    const { vwMin, vwMax } = BANDS[band];
    let points = allPoints;
    if (type || band !== 'all') {
      try {
        const res = await getHeatmap({ page, type, vwMin, vwMax });
        points = Array.isArray(res && res.points) ? res.points : [];
      } catch (err) {
        if (!current()) return;
        stage = null;
        caption.textContent = '';
        main.replaceChildren(errorCard(err, 'Could not load the heatmap'));
        return;
      }
      if (!current()) return;
    }

    const count = plural(points.length, 'plotted signal');
    caption.textContent = count;
    const dims = dominantDims(points);

    if (!points.length && !stage) {
      empty();
      return;
    }
    if (!embeddable) {
      outline(points, isRedactedPath(page) ? NOTICE_REDACTED : NOTICE_NOT_EMBEDDABLE);
      return;
    }
    if (!stage || (points.length && stage.docW !== dims.docW)) {
      stage = null;
      stageLife.abort();
      stageLife = new AbortController();
      const next = await createStage(main, page, dims, stageLife.signal);
      if (!current()) return;
      if (!next) {
        embeddable = false;
        outline(points, NOTICE_NOT_EMBEDDABLE);
        return;
      }
      stage = next;
    }
    stage.paint(points, `Heatmap of ${page}, ${count}`);
  }

  await refresh();
}
