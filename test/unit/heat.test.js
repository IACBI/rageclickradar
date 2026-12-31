// RageClickRadar — unit tests for the heatmap math and the timeline axis.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dominantDims, fieldSize, heatField, placePoint, rampTable } from '../../dashboard/js/heat.js';
import { axisTicks } from '../../dashboard/js/timeline.js';

test('a point captured at the rendered width keeps its pixel position', () => {
  // The page has grown from 1600 to 1800 px since the click.
  const p = { x: 190, y: 507, docW: 1280, docH: 1600 };
  assert.deepEqual(placePoint(p, 1280, 1800), { x: 190, y: 507 });
});

test('a point from another width is placed proportionally', () => {
  const p = { x: 100, y: 500, docW: 400, docH: 2000 };
  assert.deepEqual(placePoint(p, 1280, 1000), { x: 320, y: 250 });
});

test('dominantDims picks the most common width and its tallest document', () => {
  const at = (docW, docH) => ({ docW, docH });
  assert.deepEqual(dominantDims([at(1280, 900), at(375, 3000), at(1280, 1400)]), { docW: 1280, docH: 1400 });
  assert.deepEqual(dominantDims([]), { docW: 1280, docH: 1600 });
});

test('oversized documents from the open collector are clamped', () => {
  assert.deepEqual(dominantDims([{ docW: 99999, docH: 99999 }]), { docW: 3840, docH: 30000 });
  const { w, h } = fieldSize(3840, 30000);
  assert.ok(w * h <= 1_001_000, `${w}x${h}`);
});

test('the heat field peaks at 1 on a cluster and stays low for a single click', () => {
  const click = { x: 200, y: 200, docW: 400, docH: 400, n: 1 };
  const max = (f) => f.data.reduce((m, v) => Math.max(m, v), 0);
  assert.ok(Math.abs(max(heatField(Array(30).fill(click), 400, 400)) - 1) < 1e-6);
  const single = max(heatField([click], 400, 400));
  assert.ok(single > 0 && single <= 0.25, String(single));
});

test('points without usable coordinates are skipped', () => {
  const field = heatField([{ x: null, y: 5 }, { x: NaN, y: NaN }], 100, 100);
  assert.ok(field.data.every((v) => v === 0));
});

test('the heat ramp is transparent at zero and gets steadily darker', () => {
  const t = rampTable();
  assert.equal(t[3], 0);
  const luma = (i) => 0.2126 * t[i * 4] + 0.7152 * t[i * 4 + 1] + 0.0722 * t[i * 4 + 2];
  for (let i = 1; i < 256; i++) assert.ok(luma(i) <= luma(i - 1) + 1, `step ${i}`);
});

test('axis ticks stay few and evenly spaced, and the end label never collides', () => {
  assert.deepEqual(axisTicks(6100).ticks, [0, 2000, 4000, 6100]);
  assert.deepEqual(axisTicks(47700).ticks, [0, 10000, 20000, 30000, 40000, 47700]);
  assert.deepEqual(axisTicks(0), { axisMax: 1000, ticks: [0, 500, 1000] });
});

test('a huge timestamp cannot blow up the tick count', () => {
  for (const max of [1e9, 1e15, 1e300]) assert.ok(axisTicks(max).ticks.length <= 8, String(max));
  assert.equal(axisTicks(Infinity).axisMax, 1000);
});

test('a crowded screen gets a smaller buffer, so drawing it stays bounded', () => {
  assert.equal(fieldSize(1280, 720, 5000).scale, 1);
  const { scale } = fieldSize(1280, 720, 20000);
  assert.ok(scale > 0.45 && scale < 0.55, String(scale));
});
