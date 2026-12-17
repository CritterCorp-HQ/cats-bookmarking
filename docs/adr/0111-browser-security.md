# 0111 — Browser security headers and bookmark images

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

A framed app can send same-origin writes that pass [ADR 0026](0026-csrf-protection-by-origin.md).
Page metadata can also direct a collection member's browser to fetch intranet resources.

## Decision

One middleware in `createApp` protects API responses, static assets and the SPA shell.
CSP forbids framing (also X-Frame-Options DENY), plugins and base URLs. Scripts, form
submissions and resources by default are same-origin. Mantine generates style elements
for theme variables and inline styles for component props, so styles allow inline CSS.
Images allow HTTP(S) hotlinks and data URLs for embedded assets. We disable MIME sniffing
and use strict-origin-when-cross-origin, preserving the drop API's no-referrer.
The [bookmarklet](0109-bookmarklet-opens-a-save-popup.md) opens a top-level window,
so framing restrictions allow it. Development and demo use Vite for HTML and Hono for
the API. Vite's inline React refresh bootstrap needs a different environment, so test the
production policy with the built SPA.

For [ADR 0104](0104-page-metadata-fetch.md) images we validate HTTP(S) URLs at parsing and
again at display for existing rows. Reject non-public IP literals, single labels and
common local suffixes regardless of server fetch permissions. Both image elements
suppress the referrer.

## Consequences

Direct loading keeps CATS lightweight and avoids running another server-side fetch path
for untrusted content. Hosts still see the viewer's IP. The filter does no DNS lookup
and cannot prevent private destinations reached through DNS or redirects.
