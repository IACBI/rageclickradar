# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Since 0.3.1, each release raises the last number by one, and 9 carries over to the number
on its left (0.3.9 is followed by 0.4.0). The version number does not show the size of a
change, so read the notes before upgrading; breaking changes are called out there.

## [Unreleased]

## [0.3.1] - 2027-01-01

### Fixed

- The last field of an abandoned form was wrong if a field received input without a focus
  event, for example when a script filled it (#10).

## [0.3.0] - 2026-12-31

A redesigned dashboard, and fixes from an audit of the whole project. The database is
upgraded in place the first time the new version opens it; on a large file, building the
new indexes takes a moment.

### Added

- Six dashboard themes (Daylight, Sage, Graphite, Midnight, Dusk, High contrast). The
  default follows the system's light or dark setting.
- A "Reduce motion" switch in the Theme menu, next to support for the system setting.
- The pages view shows how all signals split by type.
- `/api/pages?page=<path>` returns the entry for a single page.
- `/api/heatmap` points carry `vw`, `/api/sessions` entries carry `pageCount`, and
  `/api/session` returns `total` and `pages` (in visit order).
- Security headers: `nosniff` and a referrer policy on every response, and a strict
  Content Security Policy for the dashboard, which can no longer be framed by other pages.

### Changed

- The dashboard has a new layout, typography, responsive behavior and keyboard support.
  Each signal type has its own shape as well as its own color.
- The heatmap previews the page at the width the clicks were captured at and starts with
  the screen width that has the most clicks. Changing a filter no longer reloads the page.
- `/api/heatmap` keeps the newest 20,000 points instead of the oldest.
- `/api/sessions` lists at most 10 paths per session.
- The collector keeps coordinates only for clicks, and stores only the documented `m` keys
  for each signal type. Events with a `ts` above 30 days are dropped.
- Development dependencies: esbuild 0.28.2 and Playwright 1.66.

### Fixed

- **Privacy:** the selector of a `data-radar-ignore` field could be sent as the last field
  used in an abandoned form.
- **Crash:** a request from a link-local IPv6 client, or a storage error in a read endpoint,
  ended the server process.
- Signals after a client-side route change were recorded under the landing page.
- A slow rage burst was also counted as a dead click.
- The heatmap's width filter used the first viewport of a session for all of its clicks.
- A batch was lost if another process held a lock on the database. The server now waits up
  to two seconds.
- An oversized request body got a dropped connection instead of the `413` response.
- Opening the session list could stall the server when a single session held a very large
  number of events. Page ranking and heatmap queries are faster on large databases too.
- Session timelines list pages in the order they were visited, and say so when a session
  has more signals than are shown.

## [0.2.0] - 2026-10-26

Security hardening for self-hosted deployments. Two defaults change; read the
first two entries under Changed before upgrading.

### Changed

- **Behavior change: the server binds to `127.0.0.1` by default.** `HOST` used to
  default to all interfaces. If you reach the collector or dashboard from another
  machine, set `HOST=0.0.0.0` explicitly, and keep the unauthenticated read API
  behind a firewall or reverse proxy.
- **Behavior change: page paths are redacted by default.** Numeric segments, UUIDs,
  long hex strings, token-like segments and email addresses are stored as `:id` (for example
  `/users/12345` is stored as `/users/:id`). Set `PATH_REDACTION=off` to keep the
  previous verbatim paths. Only events received after the upgrade are affected.
- Read endpoints apply their result caps in SQL. `/api/pages` and `/api/hotspots`
  sort and limit in the database instead of in JavaScript. Hotspots are now capped
  at 200 selectors per page (`HOTSPOTS_LIMIT`), so very large selector sets return
  fewer rows.
- CI hardening: read-only `GITHUB_TOKEN` permissions for every job, actions pinned
  to commit SHAs, and Dependabot updates for npm and GitHub Actions.
- Docs trimmed to English and Turkish (README) and English (`docs/`).

### Added

- `TRUST_PROXY`: comma-separated IPs of reverse proxies whose `X-Forwarded-For` is
  trusted for rate limiting. Unset trusts no proxy, so the socket address is used.
- `RETENTION_DAYS`: opt-in data retention. When set to a whole number of days,
  events and sessions older than that are deleted at startup and then hourly. Off by
  default. Adds an index on `events.received_at`.
- `PATH_REDACTION`: `on` (default) or `off`, controlling the path redaction above.
- `/api/hotspots` returns an extra `totals` object: per-type signal counts for the whole
  page, not limited by the hotspot cap. Existing fields are unchanged.

### Fixed

- A malformed `TRUST_PROXY`, `PORT`, `RETENTION_DAYS` or `PATH_REDACTION` now prints
  one `RageClickRadar: ...` line and exits with status 1, instead of a stack trace.
  A port that is already in use is reported the same way. `PORT=0` and non-numeric
  `PORT` values used to fall back silently to 8639; they now exit with that error.

## [0.1.0] - 2026-07-19

Initial public release.

### Added

- Dependency-free browser tracker snippet (under 5 KB) that detects rage clicks,
  dead clicks, form abandonment, and input corrections entirely in the browser,
  sending only anonymous conclusions.
- Zero-dependency Node collector (`node:sqlite`) with a strict field whitelist,
  per-IP rate limiting, and a single SQLite file you own — no IP, user agent, or
  PII stored.
- Vanilla-JS dashboard: pages ranked by confusion score, click heatmaps,
  selector-level hotspots, and anonymous per-session timelines.
- "CloudNimbus" demo site with intentional UX traps, plus a one-command demo
  launcher (`npm run demo`).
- Synthetic session seeder for deterministic demo/test data.
- Documentation: README quickstart, self-hosting guide, and privacy statement.

[Unreleased]: https://github.com/IACBI/rageclickradar/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/IACBI/rageclickradar/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/IACBI/rageclickradar/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/IACBI/rageclickradar/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/IACBI/rageclickradar/releases/tag/v0.1.0
