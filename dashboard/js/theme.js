// RageClickRadar dashboard — theme and motion preferences.
//
// Classic (non-module) script loaded in <head> so the stored theme is applied
// before the first paint. The palettes themselves live in css/app.css under
// [data-theme="..."]; this file only decides which one is active. The choice is
// kept in this browser's localStorage and never sent anywhere.

(function () {
  'use strict';

  var THEMES = [
    { id: 'system', label: 'Match system' },
    { id: 'daylight', label: 'Daylight' },
    { id: 'sage', label: 'Sage' },
    { id: 'graphite', label: 'Graphite' },
    { id: 'midnight', label: 'Midnight' },
    { id: 'dusk', label: 'Dusk' },
    { id: 'contrast', label: 'High contrast' },
  ];
  var THEME_KEY = 'rcr_theme';
  var MOTION_KEY = 'rcr_motion';

  var root = document.documentElement;
  var darkQuery = matchMedia('(prefers-color-scheme: dark)');
  var motionQuery = matchMedia('(prefers-reduced-motion: reduce)');

  // Storage can be blocked entirely; the choice then lasts for this page load.
  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      /* not persisted */
    }
  }

  function known(id) {
    return THEMES.some(function (t) {
      return t.id === id;
    });
  }

  var stored = read(THEME_KEY);
  var theme = known(stored) ? stored : 'system';
  var reduceMotion = read(MOTION_KEY) === 'reduced';

  function apply() {
    root.dataset.theme = theme === 'system' ? (darkQuery.matches ? 'graphite' : 'daylight') : theme;
    root.dataset.motion = reduceMotion || motionQuery.matches ? 'reduced' : 'full';
  }

  apply();
  darkQuery.addEventListener('change', apply);
  motionQuery.addEventListener('change', apply);

  window.rcrTheme = {
    THEMES: THEMES,
    get theme() {
      return theme;
    },
    get reduceMotion() {
      return reduceMotion;
    },
    setTheme: function (id) {
      if (!known(id)) return;
      theme = id;
      write(THEME_KEY, id);
      // Crossfade the whole page once instead of transitioning every element.
      if (document.startViewTransition && root.dataset.motion === 'full') {
        document.startViewTransition(apply);
      } else {
        apply();
      }
    },
    setReduceMotion: function (on) {
      reduceMotion = Boolean(on);
      write(MOTION_KEY, reduceMotion ? 'reduced' : 'full');
      apply();
    },
  };
})();
