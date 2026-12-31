// RageClickRadar dashboard — the Theme menu in the header.
// Native radios and a checkbox do the work, so arrow keys, focus and screen
// readers behave without extra code. State lives in theme.js.

import { h } from './ui.js';

export function mountAppearance(host) {
  const prefs = window.rcrTheme;
  if (!host || !prefs) return;

  const button = h(
    'button',
    {
      type: 'button',
      class: 'appearance-btn',
      'aria-expanded': 'false',
      'aria-controls': 'appearance-panel',
    },
    h('span', { class: 'appearance-glyph', 'aria-hidden': 'true' }),
    'Theme',
  );

  const options = prefs.THEMES.map(({ id, label }) => {
    const input = h('input', { type: 'radio', name: 'rcr-theme', value: id });
    input.checked = prefs.theme === id;
    input.addEventListener('change', () => prefs.setTheme(id));
    // Each swatch carries its own data-theme, so it previews the real tokens.
    const swatch = (theme) =>
      h('span', { class: 'swatch', 'data-theme': theme }, h('i'), h('i'), h('i'));
    return h(
      'label',
      { class: 'theme-option' },
      input,
      h(
        'span',
        { class: 'swatches', 'aria-hidden': 'true' },
        ...(id === 'system' ? [swatch('daylight'), swatch('graphite')] : [swatch(id)]),
      ),
      h('span', { class: 'theme-option-label' }, label),
    );
  });

  const motion = h('input', { type: 'checkbox' });
  motion.checked = prefs.reduceMotion;
  motion.addEventListener('change', () => prefs.setReduceMotion(motion.checked));

  const panel = h(
    'div',
    { class: 'appearance-panel', id: 'appearance-panel', hidden: true },
    h('fieldset', { class: 'theme-options' }, h('legend', {}, 'Theme'), ...options),
    h('label', { class: 'motion-option' }, motion, h('span', {}, 'Reduce motion')),
  );

  const isOpen = () => !panel.hidden;
  function setOpen(open) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) panel.querySelector('input:checked')?.focus({ preventScroll: true });
  }

  button.addEventListener('click', () => setOpen(!isOpen()));
  host.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && isOpen()) {
      setOpen(false);
      button.focus();
    }
  });
  document.addEventListener('pointerdown', (ev) => {
    if (isOpen() && !host.contains(ev.target)) setOpen(false);
  });
  host.addEventListener('focusout', (ev) => {
    if (isOpen() && ev.relatedTarget && !host.contains(ev.relatedTarget)) setOpen(false);
  });

  host.replaceChildren(button, panel);
}
