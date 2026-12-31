// RageClickRadar dashboard — heat field math. Pure functions, no DOM, so the
// scaling and normalization rules are covered by unit tests.

// Upper bound for the drawing buffer. Heat is soft, so a smaller buffer scaled
// up by CSS looks the same and keeps the per-pixel work bounded for any page.
const MAX_FIELD_AREA = 1_000_000;

// Upper bound for kernel pixels drawn, about 4000 per point at full scale. Past
// it (5000 points) the buffer shrinks, which keeps a repaint under ~150 ms even
// when 20,000 points share one screen.
const MAX_KERNEL_WORK = 20_000_000;
const KERNEL_AREA = 4000;

// Document sizes arrive from the open collector, so they are clamped before
// they size an iframe or a canvas.
const DOC_W = { min: 320, max: 3840 };
const DOC_H = { min: 320, max: 30000 };

// Intensity that counts as fully hot on a quiet page. Without a floor, a single
// stray click would be painted as hot as a real cluster.
const MIN_PEAK = 4;

const clamp = (v, { min, max }) => Math.min(max, Math.max(min, Math.round(v)));

/**
 * Size to render the page at: the most common captured width among the points,
 * and the tallest document seen at that width.
 * @param {Array<{docW?: number, docH?: number}>} points
 * @returns {{docW: number, docH: number}}
 */
export function dominantDims(points) {
  const byWidth = new Map();
  for (const p of points) {
    if (!(p.docW > 0)) continue;
    const e = byWidth.get(p.docW) || { count: 0, docH: 0 };
    e.count += 1;
    e.docH = Math.max(e.docH, p.docH || 0);
    byWidth.set(p.docW, e);
  }
  let docW = 1280;
  let best = { count: 0, docH: 0 };
  for (const [w, e] of byWidth) {
    if (e.count > best.count) {
      best = e;
      docW = w;
    }
  }
  return {
    docW: clamp(docW, DOC_W),
    docH: clamp(best.docH || docW * 1.25, DOC_H),
  };
}

/**
 * Where a captured point lands on a document rendered at width x height.
 *
 * A point captured at the rendered width keeps its exact pixel position: a page
 * that got longer since then usually grew below the click, so stretching y would
 * push the point off its element. Points from other widths went through a
 * different layout, so proportional placement is the best available guess.
 */
export function placePoint(p, width, height) {
  if (!p.docW || p.docW === width) return { x: p.x, y: p.y };
  return { x: (p.x / p.docW) * width, y: (p.y / (p.docH || height)) * height };
}

/** Buffer size for a width x height document, within the two limits above. */
export function fieldSize(width, height, count = 0) {
  const scale = Math.min(
    1,
    Math.sqrt(MAX_FIELD_AREA / (width * height)),
    Math.sqrt(MAX_KERNEL_WORK / (KERNEL_AREA * Math.max(1, count))),
  );
  return {
    scale,
    w: Math.max(1, Math.round(width * scale)),
    h: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Accumulate the points into an intensity field normalized to 0..1, where 1 is
 * the hottest spot on the page (or MIN_PEAK, whichever is larger).
 * @returns {{w: number, h: number, data: Float32Array}}
 */
export function heatField(points, width, height) {
  const { scale, w, h } = fieldSize(width, height, points.length);
  const data = new Float32Array(w * h);
  let peak = MIN_PEAK;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const at = placePoint(p, width, height);
    const cx = at.x * scale;
    const cy = at.y * scale;
    const n = Math.min(Math.max(p.n || 1, 1), 8);
    const weight = 1 + (n - 1) * 0.35;
    const r = Math.max(2, (26 + n * 2) * scale);
    const x0 = Math.max(0, Math.ceil(cx - r));
    const x1 = Math.min(w - 1, Math.floor(cx + r));
    const y0 = Math.max(0, Math.ceil(cy - r));
    const y1 = Math.min(h - 1, Math.floor(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r);
        if (d >= 1) continue;
        const v = (data[y * w + x] += weight * (1 - d) * (1 - d));
        if (v > peak) peak = v;
      }
    }
  }
  for (let i = 0; i < data.length; i++) data[i] /= peak;
  return { w, h, data };
}

// One ramp for every filter and theme: it is read against the embedded page,
// not against the dashboard. Lightness falls steadily from yellow to plum, so
// it also reads in grayscale and with color vision deficiency.
// The .heat-scale gradient in app.css shows the same stops.
const RAMP = [
  [0, 255, 214, 102, 0],
  [0.12, 255, 206, 92, 0.5],
  [0.4, 247, 140, 58, 0.68],
  [0.7, 208, 48, 78, 0.76],
  [1, 104, 18, 88, 0.82],
];

/** 256-entry RGBA lookup table for the heat ramp, four bytes per entry. */
export function rampTable() {
  const out = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (RAMP[k][0] < t) k++;
    const a = RAMP[k - 1];
    const b = RAMP[k];
    const f = (t - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 4; c++) {
      const v = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
      out[i * 4 + c] = c === 3 ? v * 255 : v;
    }
  }
  return out;
}
