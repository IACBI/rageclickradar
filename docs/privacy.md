# Privacy statement

RageClickRadar measures where an interface frustrates people. It does not measure the
people. The browser works out the signals and sends only the conclusions. Typed text,
field values and cross-site identifiers never leave the page, and the server stores no
IP address and no user agent.

This page lists what is collected, what is not, and what that means for visitors and
for whoever runs the server.

## Exactly what is collected

Each batch is a small JSON envelope with a list of events. The tables below are the
**entire** wire schema. The server drops anything else in a payload before storage.

### Envelope

| Field | Example | Why it exists |
| --- | --- | --- |
| `v` | `1` | Wire format version (must be `1`). |
| `sid` | `"s_9f3a2b8c1d0e"` | Per-tab session id, random, from `sessionStorage`. Not a cookie; gone when the tab closes. |
| `page` | `"/pricing"` | `location.pathname` only. The query string and hash are stripped in the browser and again on the server. |
| `vw` | `1280` | Viewport width (px), to bucket heatmaps by screen size. Stored with each event. |
| `vh` | `720` | Viewport height (px). |
| `dw` | `1280` | Document width (px), to place coordinates on the page. |
| `dh` | `3400` | Document height (px). |
| `events` | `[ … ]` | The array of frustration signals (below). |

### Event

| Field | Example | Why it exists |
| --- | --- | --- |
| `t` | `"rage"` | Signal type: `rage`, `dead`, `formaband`, or `correction`. |
| `ts` | `4210` | Milliseconds **since page load**, never a wall-clock time. Values above 30 days are rejected. |
| `x` | `512.0` | Click x-coordinate on the page (present for click signals only). |
| `y` | `1180.0` | Click y-coordinate on the page (present for click signals only). |
| `sel` | `"button#buy-now"` | Sanitized CSS selector built from tag, id and class, never from text content. Capped at 120 characters. |
| `n` | `5` | Signal magnitude: clicks in a rage burst, deletions in a correction, engaged fields in an abandonment. |
| `m` | `{ "i": 14 }` | Detail for two signal types. Only three keys are kept: `i` (insertions, for a correction), `last` (selector of the last field used) and `dwell` (ms spent in the form), both for an abandonment. |

The server also records three wall-clock timestamps the browser never sends (all
`Date.now()`, in milliseconds). None is tied to any identity:

| Field | Where | Why it exists |
| --- | --- | --- |
| `received_at` | on each event | Arrival time; drives retention (delete rows older than a cutoff). |
| `started_at` | on the session | When the session's first batch arrived. |
| `last_seen` | on the session | Updated on every batch; orders the session list newest-first and lets you prune stale sessions. |

## Path redaction

The tracker sends `location.pathname` as-is, and paths often carry identifiers:
`/users/12345`, `/orders/550e8400-e29b-41d4-a716-446655440000`, or a reset token in
`/reset/9f86d081884c7d659a2feaa0c55ad015`. Before storage, the collector replaces
each path segment that looks like an identifier with `:id`:

| Segment looks like | Example | Stored as |
| --- | --- | --- |
| only digits | `12345` | `:id` |
| a UUID | `550e8400-e29b-41d4-a716-446655440000` | `:id` |
| hex, 16 or more characters | `9f86d081884c7d659a2feaa0c55ad015` | `:id` |
| a token: 24 or more of `A-Z a-z 0-9 _ - + =` (`+` and `=` may appear as `%2B` and `%3D`), containing a digit and at most two `-` or `_` | `Xk9_ab3dQ7pLm2wZ8rT5vYc1` | `:id` |
| an email address: an `@` or `%40` followed later by a dot | `john@example.com`, `john%40example.com` | `:id` |

So `/users/12345/orders/550e8400-…/items` is stored as `/users/:id/orders/:id/items`,
while `/blog/my-first-post`, `/v2/docs` and `/blog/my-very-long-post-title-about-2024-trends`
are kept. Redaction is on by default. `PATH_REDACTION=off` stores paths verbatim; use
it only if your paths never carry identifiers. Any other value stops the server at startup.

Its limits, stated plainly:

- It is a heuristic, not a guarantee. A bare year (`/archive/2024`) is collapsed too.
- Identifiers written as readable words are not detected: `/users/jane-doe` is stored as-is.
- It applies to events received after the change. Rows already stored are not rewritten.
- A redacted path is not a real route, so the dashboard's heatmap does not load a live
  preview for it (`/users/:id` would be a 404). It draws an outline of the page instead.

The rules live in `redactPath()` in [`server/collect.js`](../server/collect.js) and are
tested in [`test/unit/redact.test.js`](../test/unit/redact.test.js).

## The `Referer` header

Browsers attach a `Referer` header to every request a page makes, including the one for
`/radar.js` and each batch of signals. When the collector shares an origin with your site,
that header holds the full URL of the page, query string included. The collector never
reads it, but the access log of a reverse proxy usually records it, next to the same URL
from the page view itself. If your URLs can carry secrets, send
`Referrer-Policy: strict-origin` from your site, or leave the header out of the proxy's log.

## Element ids, classes and `data-radar-ignore`

A signal's `sel` is a CSS selector built from tag names, `id` and `class` attributes
(and `nth-of-type` positions where needed), exactly as they appear in your markup.
Text content is never used. An `id` that is not a valid CSS identifier (for example
one starting with a digit) is skipped in favor of classes, and the selector is capped
at 120 characters.

That means whatever you put in an `id` or `class` is stored. Do not put personal data
there, such as `id="jane.doe@example.com"` or `class="customer-8842"`. Use structural
names such as `id="checkout-submit"`.

To exclude an area, add `data-radar-ignore` to the element or to a container. Signals
from elements inside it are suppressed, so no selector from that area is sent.

## What is NOT collected

RageClickRadar deliberately never collects, transmits, or stores:

- **Keystrokes or their contents.** Correction and abandonment signals are
  derived by *counting* input-event types (insert vs. delete); the code has no
  path that reads `event.data` or an element's `.value`.
- **Field / form values.** Nothing you type into any input is read or sent.
- **IP addresses.** The client IP is used only for in-memory rate limiting and is
  never logged or stored. The database schema has no IP column.
- **User agent / browser headers.** Not read, not stored. Your browser still sends its
  usual headers, and a reverse proxy may log them; see the note on `Referer` below.
- **Cookies.** None are set. The per-tab id lives in `sessionStorage`.
- **Full URLs.** Only `location.pathname` is kept. The query string and fragment, which
  often carry tokens or search terms, are stripped.
- **Wall-clock client time.** Event timestamps are relative to page load, so they
  reveal nothing about the visitor's local time or timezone.
- **Cross-site or persistent identifiers.** No fingerprinting; the session id is
  random, per-tab, and discarded when the tab closes.

## From the visitor's perspective

There is no cookie, no login and no persistent id. The session id is a random string in
`sessionStorage` that disappears when the tab closes, and opening the site in a new tab
gives you a new one. There is no device fingerprinting, and nothing follows you between
sites. What gets recorded is where an interaction happened (a path, a coordinate, a CSS
selector) and what kind of friction it was. What you wrote and who you are do not.

Site operators can also add `data-radar-ignore` to any element (or a container)
to exclude it from tracking entirely.

## From the operator's perspective

You host RageClickRadar, so you own the data. Signals go to your collector and land in
your SQLite file; no third party is involved. The responsibilities are yours as well:

- **Retention is your policy.** Data stays until you delete it, unless you set
  `RETENTION_DAYS` to delete old data automatically (off by default). See
  [self-hosting.md](self-hosting.md#data-retention).
- **Access control is yours.** The dashboard has no authentication. Keep it behind a
  reverse proxy, VPN, or allow-list.
- **Disclosure is yours.** If your privacy policy enumerates what you collect, the
  "what is collected" table above is the accurate list to mirror.

The dashboard itself keeps two display preferences, the chosen theme and the "Reduce
motion" setting, in the `localStorage` of whoever is viewing it. They are never sent to
the server, and the tracker does not touch `localStorage`.
## GDPR and e-privacy

RageClickRadar is designed to **avoid processing personal data**: no cookies, no stored
IP addresses, no fingerprinting, and only per-tab signals. It does keep a random id in
`sessionStorage`. The e-Privacy rules cover storage on a visitor's device in general, not
only cookies, so check how your regulator treats that.

**This is not legal advice.** Whether your deployment needs consent or a notice depends
on your whole stack, your jurisdiction, and how your regulator separates "anonymous" from
"pseudonymous" data. If you combine RageClickRadar with other systems, embed it in a site
that already identifies users, or work under a strict regime, have someone qualified
review it.

## How to verify these claims

Everything here is checkable in the source:

- **The wire schema** is the field whitelist in
  [`server/collect.js`](../server/collect.js): `normalizeEvent()` and
  `handleCollectBody()` accept only the fields in the tables above. The database schema
  is in [`server/db.js`](../server/db.js) and has no IP, user agent or header columns.
- **The privacy assertions** are enforced by the test
  `privacy: schema has no IP/UA-like columns and meta holds only m` in
  [`test/unit/collect.test.js`](../test/unit/collect.test.js). It scans the
  schema for any `ip` / `agent` / `ua` / `header` column and smuggles fabricated
  IP/UA markers into a payload, then asserts none of them reach any stored value.
- **The "no text is read" property** is visible in the tracker source
  ([`tracker/src/radar.js`](../tracker/src/radar.js) and
  [`tracker/src/detectors.js`](../tracker/src/detectors.js)): only
  `event.inputType` is classified. `event.data` and `element.value` are never
  touched.

Run the tests yourself with `npm test`.
