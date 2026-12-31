// RageClickRadar — unit tests for the heatmap view's preview guards. Both checks
// are pure, so they are tested here without a DOM. The iframe itself is only
// reachable in a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isEmbeddablePath, isRedactedPath } from '../../dashboard/js/heatmap.js';

const ORIGIN = 'http://127.0.0.1:8639';

test('a path with an :id segment is redacted and gets no live preview', () => {
  assert.equal(isRedactedPath('/users/:id'), true);
  assert.equal(isRedactedPath('/users/:id/orders/:id/items'), true);
  assert.equal(isRedactedPath('/:id'), true);
});

test('ordinary paths, including ones that only contain the text id, are previewable', () => {
  assert.equal(isRedactedPath('/'), false);
  assert.equal(isRedactedPath('/users/12345'), false);
  assert.equal(isRedactedPath('/blog/my-first-post'), false);
  assert.equal(isRedactedPath('/demo/index.html'), false);
  assert.equal(isRedactedPath('/a:id'), false);
  assert.equal(isRedactedPath('/:identity'), false);
});

test('an empty or missing page is not treated as redacted', () => {
  assert.equal(isRedactedPath(undefined), false);
  assert.equal(isRedactedPath(''), false);
});

test('only paths that stay on the dashboard origin may load in the preview frame', () => {
  for (const page of ['/', '/demo/index.html', '/a b', '/docs/v2:beta']) {
    assert.equal(isEmbeddablePath(page, ORIGIN), true, page);
  }
  // The URL parser treats a backslash as a slash and drops tabs and newlines,
  // so all of these would leave the origin.
  for (const page of ['//evil.test', '/\\evil.test', '/\t/evil.test', '/\n\\evil.test']) {
    assert.equal(isEmbeddablePath(page, ORIGIN), false, JSON.stringify(page));
  }
  for (const page of ['', undefined, 'javascript:alert(1)', 'https://evil.test/', 'demo/index.html']) {
    assert.equal(isEmbeddablePath(page, ORIGIN), false, String(page));
  }
});
