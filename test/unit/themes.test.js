// RageClickRadar — contrast checks for every dashboard theme.
// Reads the palettes straight out of dashboard/css/app.css, so a color edit that
// hurts readability fails here instead of in front of a user.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../../dashboard/css/app.css', import.meta.url), 'utf8');
const themeJs = fs.readFileSync(new URL('../../dashboard/js/theme.js', import.meta.url), 'utf8');

const themes = new Map();
for (const [, id, body] of css.matchAll(/\[data-theme="(\w+)"\] \{([^}]*)\}/g)) {
  themes.set(id, Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])));
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('the theme menu and the stylesheet list the same themes', () => {
  const offered = [...themeJs.matchAll(/\{ id: '(\w+)'/g)].map((m) => m[1]).filter((id) => id !== 'system');
  assert.deepEqual(offered, [...themes.keys()]);
  assert.ok(offered.length >= 2);
});

for (const [id, t] of themes) {
  test(`${id}: text meets WCAG AA (4.5:1) on every background it sits on`, () => {
    for (const fg of ['text', 'muted', 'accent']) {
      for (const bg of ['bg', 'surface', 'surface-2']) {
        const ratio = contrast(t[fg], t[bg]);
        assert.ok(ratio >= 4.5, `--${fg} on --${bg} is ${ratio.toFixed(2)}:1`);
      }
    }
    const button = contrast(t['on-accent'], t.accent);
    assert.ok(button >= 4.5, `--on-accent on --accent is ${button.toFixed(2)}:1`);
  });

  test(`${id}: signal shapes and control outlines reach 3:1 on panels`, () => {
    for (const fg of ['sig-rage', 'sig-dead', 'sig-formaband', 'sig-correction', 'control', 'accent']) {
      const ratio = contrast(t[fg], t.surface);
      assert.ok(ratio >= 3, `--${fg} on --surface is ${ratio.toFixed(2)}:1`);
    }
  });
}
