# 0103 — Duplicate bookmarks are allowed and flagged; URLs are compared normalized

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The same page gets saved twice: from two devices, by two members, or from a link with tracking
parameters. Raindrop.io ([ADR 0101](0101-raindrop-as-reference-product.md)) allows duplicates and
points them out. Saving must stay instant (principle 6), so it must never fail or ask a question
because a URL exists already.

## Decision

- Duplicates in one collection are **allowed**. The list marks every bookmark whose URL also
  appears on another bookmark of the same collection ("Doppelt"). Other collections never count.
- The URL is **stored as entered** (only a missing `https://` is added) and is what opens.
  A second column, `normalized_url`, is only used to find duplicates.
- Two URLs are the same page when they are equal after: scheme and host in lower case, default
  port removed, **fragment removed**, `utm_*` and common click-id parameters (`fbclid`, `gclid`,
  …) removed, query parameters sorted, trailing slash of the path removed. The path stays case
  sensitive and `www.` is kept (these can be different pages).
- Only `http` and `https` URLs are accepted.

## Consequences

- Nothing is ever rejected for being a duplicate; cleaning up is a later step.
- The normalization rules may change; because the normalized form is a derived column, a
  migration can recompute it from `url`.
- A page that differs only by its fragment (hash-routed single-page apps) is shown as a duplicate.
