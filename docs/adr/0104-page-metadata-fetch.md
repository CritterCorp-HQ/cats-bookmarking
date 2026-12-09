# 0104 — Page metadata: one plain request, in the background, public addresses only

- **Status:** Accepted (description rule amended by [ADR 0106](0106-optional-ai-integration.md))
- **Date:** 2026-11-30

## Context

A bookmark that is only a URL is hard to recognize and to find (R4 in the [vision](../vision.md)).
The server should read title, description, icon and preview image from the page, but keep the app
light ([principle 5](../vision.md): no headless browser, no page archive) and instant to use
(principle 6). The fetch makes the server send a request to an address a person typed, which is an
SSRF lever if it may reach the server's own network.

## Decision

- **A plain HTTP `GET`**, only the start of an HTML response is read (at most 1 MiB), parsed for
  `<title>`, `description`, Open Graph / Twitter tags and `<link rel=icon>` (fallback
  `/favicon.ico`), and dropped. At most 5 redirects, 10 s for everything, `text/html` and
  `application/xhtml+xml` only. No JavaScript is run, so pages that render client-side yield what
  their static head says. The parser is a single linear pass (no backtracking regexes over the
  page), so a crafted page costs time proportional to its size and cannot stall the event loop.
- **In the background, in-process.** Saving returns at once; a small in-process queue (three at a
  time) fetches afterwards. `bookmarks.metadata_status` is `pending` → `done` / `failed`; the
  server resumes `pending` rows when it starts, which also covers bookmarks saved before this
  existed. The web list polls while something is pending. pg-boss (Budget Budget, ADR 0006) is not
  taken over: nothing here needs schedules, retries over days or several instances, and a
  restart-safe `pending` marker is enough. Revisit when background jobs multiply.
- **Public addresses only.** Every hop (the URL and each redirect) is resolved first and refused
  unless _all_ its addresses are public: loopback, private, link-local (cloud metadata),
  shared/CGNAT, documentation, multicast and reserved ranges, and IPv6 forms embedding such an
  IPv4 address, are blocked. Redirects are followed by hand so each hop is checked.
  Fetches only ever happen for bookmarks a member saved (and, later, approved from the drop link,
  [ADR 0102](0102-unauthenticated-drop-link.md)); never for anything unauthenticated.
- **Edited fields are never overwritten.** Saving a title or description, or changing it in the edit
  dialog (compared with what is shown), marks it as edited (`title_edited`, `description_edited`).
  The fetch only fills fields that are not marked; "read page again" repeats the fetch with the same
  rule. Icon and image always follow the page. Changing the address drops what the old page
  provided and fetches the new one. Bookmarks that existed before keep their title and any
  description.
- **Icon and image are hotlinked** (stored as URLs, shown with `referrerpolicy="no-referrer"`,
  hidden when they don't load). No copy is stored.

## Consequences

- Nothing leaves the server but the single request per bookmark; the app needs no new service.
- The reader's browser, not the server, contacts the image host (it learns the reader's IP, but
  not the referrer) and a vanished image disappears from the list. Storing a small resized copy in
  PostgreSQL avoids both but needs an image library and storage; it can be added later without
  changing the API (`imageUrl` would point at the app).
- **Intranet pages get no metadata** (status `failed`): self-hosters cannot yet allow internal
  hosts. A configurable allowlist belongs in the UI and the database (principle 2) and is
  deliberately left for a follow-up; the check is one function (`isPublicAddress`).
- The address is checked after DNS resolution but the HTTP client resolves again when it connects,
  so a DNS-rebinding host can still slip through in a narrow window. Closing it means pinning the
  connection to the checked address (a custom dispatcher), also left for the follow-up.
- A fetch that fails is shown as such in the edit dialog and can be retried by hand; there is no
  automatic retry.
