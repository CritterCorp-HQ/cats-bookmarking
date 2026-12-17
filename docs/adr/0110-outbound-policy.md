# 0110 — Instance-wide outbound access for metadata and AI

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Every account can own a collection. Both page previews and model calls let users choose a
destination and see response data. A second DNS lookup at connection time could bypass validation.

## Decision

Only the instance owner can read or replace the allowlist under System. The database holds one
policy for all collections, empty by default. Even the instance owner's collections need an entry
for internal destinations. For example, add `ollama` for `http://ollama:11434/v1`, or `localhost`
for a model in the server's own network namespace.

Resolve each HTTP(S) destination on every request, including every page redirect. Also check AI
settings on save. Every answer must be public or explicitly permitted. An exact ASCII hostname
(case insensitive) trusts all its DNS answers. A bare IP or CIDR range permits matching addresses
for **any** hostname. An Undici dispatcher per request supplies only checked addresses to the
socket while preserving the original hostname for TLS and HTTP. AI rejects queries and fragments
and follows no redirects.

## Consequences

An exception lets all collections access every port on that destination through both features.
Allow only trusted names and services safe for every account. Internal page text may be sent to
external models. Existing private integrations need approval before their next call. Removing
an entry affects subsequent checks, including queued jobs. Connections are never pooled across
checks, at the cost of additional handshakes.

The migration leaves the list empty. Any collection owner could previously save a private
endpoint. A legitimate local model and an attacker's saved target are indistinguishable, so
importing those endpoints would grant instance-wide access without the instance owner's review.
