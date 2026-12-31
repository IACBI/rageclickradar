// RageClickRadar dashboard — app shell and hash router.
//
// Routes (hash-based, params URL-encoded):
//   #/pages                    pages ranking (default)
//   #/page?page=/path          per-page detail + confusion hotspots
//   #/heatmap?page=/path       heatmap view        (lazy: ./heatmap.js)
//   #/sessions[?page=/path]    session list        (lazy: ./timeline.js)
//   #/session?id=s_abc         session timeline    (lazy: ./timeline.js)
//
// Every view is a function (ctx, params). `params` holds the decoded query
// params. `ctx` belongs to one navigation:
//   ctx.paint(...nodes)  replace the view; a no-op returning false once a newer
//                        navigation has started, so late responses are harmless
//   ctx.signal           AbortSignal fired when the user leaves the view; use
//                        it to tear down observers and global listeners

import { mountAppearance } from './appearance.js';
import { renderPagesList, renderPageDetail } from './pages.js';
import { errorCard, h, loadingEl, motionAllowed, noticeCard } from './ui.js';

const view = document.getElementById('view');
const nav = document.querySelector('.app-nav');

// Responses faster than this swap in directly, with no loading flash.
const LOADING_DELAY_MS = 200;

const ROUTES = {
  pages: { section: 'pages', title: () => 'Pages', load: async () => renderPagesList },
  page: { section: 'pages', title: (p) => p.page, load: async () => renderPageDetail },
  heatmap: {
    section: 'pages',
    title: (p) => p.page && `Heatmap of ${p.page}`,
    load: async () => (await import('./heatmap.js')).default,
  },
  sessions: {
    section: 'sessions',
    title: () => 'Sessions',
    load: async () => (await import('./timeline.js')).renderSessions,
  },
  session: {
    section: 'sessions',
    title: (p) => p.id && `Session ${p.id}`,
    load: async () => (await import('./timeline.js')).renderSession,
  },
};

// Parse '#/route?query' into { route, params }. Params are decoded strings.
function parseHash(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const q = raw.indexOf('?');
  const route = (q === -1 ? raw : raw.slice(0, q)) || 'pages';
  const params = Object.fromEntries(new URLSearchParams(q === -1 ? '' : raw.slice(q + 1)));
  return { route, params };
}

// Mark the nav item that owns the route and slide the highlight under it.
function updateNav(section) {
  let current = null;
  for (const link of nav.querySelectorAll('a[data-nav]')) {
    if (link.dataset.nav === section) {
      link.setAttribute('aria-current', 'page');
      current = link;
    } else {
      link.removeAttribute('aria-current');
    }
  }
  nav.classList.toggle('has-current', Boolean(current));
  if (current) {
    nav.style.setProperty('--nav-x', `${current.offsetLeft}px`);
    nav.style.setProperty('--nav-w', `${current.offsetWidth}px`);
  }
}

let current = null; // AbortController of the navigation on screen

async function render() {
  if (current) current.abort();
  const controller = new AbortController();
  const firstLoad = current === null;
  current = controller;
  const { signal } = controller;

  const { route, params } = parseHash(location.hash);
  const def = Object.hasOwn(ROUTES, route) ? ROUTES[route] : null;
  const name = def && def.title(params);
  document.title = name ? `${name} · RageClickRadar` : 'RageClickRadar';
  updateNav(def && def.section);

  view.setAttribute('aria-busy', 'true');
  const loading = setTimeout(() => view.replaceChildren(loadingEl()), LOADING_DELAY_MS);
  signal.addEventListener('abort', () => clearTimeout(loading));

  let painted = false;
  function paint(...nodes) {
    if (signal.aborted) return false;
    clearTimeout(loading);
    view.removeAttribute('aria-busy');
    view.replaceChildren(...nodes.filter(Boolean));
    if (!painted) {
      painted = true;
      if (motionAllowed()) view.animate({ opacity: [0, 1] }, { duration: 180, easing: 'ease-out' });
      if (!firstLoad) {
        window.scrollTo(0, 0);
        view.focus({ preventScroll: true });
      }
    }
    return true;
  }

  if (!def) {
    paint(
      noticeCard(
        'Page not found',
        'That link does not match any dashboard view.',
        h('a', { href: '#/pages' }, 'Go to pages'),
      ),
    );
    return;
  }

  try {
    const mount = await def.load();
    if (!signal.aborted) await mount({ paint, signal }, params);
  } catch (err) {
    if (signal.aborted) return;
    console.error(`Failed to render ${route}:`, err);
    paint(errorCard(err));
  }
}

mountAppearance(document.getElementById('appearance'));
window.addEventListener('hashchange', render);
window.addEventListener('resize', () => updateNav(ROUTES[parseHash(location.hash).route]?.section));
render();
