# 0101 — Raindrop.io as the reference product

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

Many small domain questions will come up while building CATS: how categories nest, what happens to
tags when a bookmark is deleted, which fields a bookmark has, how search ranks. Deciding each one
from scratch is slow, and the result is often worse than what an established product already
learned. The two products CATS replaces are Raindrop.io (used before) and Karakeep (used last).

## Decision

For open domain questions, CATS behaves like **Raindrop.io** unless a decision says otherwise.
Raindrop.io is closer to what CATS wants to be (a fast, modern bookmark manager) than Karakeep,
whose model is shaped by archiving and AI tagging.

Deviations are recorded where they are decided (ADR, issue or pull request), with the reason.
Known deviations so far:

- Raindrop.io's "collections" are folders; in CATS they are **categories**, and a collection is the
  shared space ([ADR 0100](0100-collections-are-workspaces.md)).
- No page archive and no full-text search of page contents ([vision](../vision.md#non-goals-for-now)).

## Consequences

- Open questions have a default answer, and the reason for a deviation is written down.
- Raindrop.io changes over time; its behaviour is a starting point, not a specification to follow
  into every update.
