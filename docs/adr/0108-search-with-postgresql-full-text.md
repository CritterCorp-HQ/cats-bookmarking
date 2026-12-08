# 0108 — Search with PostgreSQL full-text search

- **Status:** Accepted
- **Date:** 2026-12-08

## Context

Finding a bookmark again is the point of saving it (R6). The app is lightweight by principle: no
service beyond the app container and PostgreSQL, so no search engine. Collections hold up to some
thousands of bookmarks. People write German and English, and search as they type, so the last
word is usually unfinished.

## Decision

- **PostgreSQL only.** `bookmarks.search_vector` is a generated `tsvector` column over title (weight
  A), description (B) and note (C), built with both the `german` and the `english` configuration
  and indexed with GIN. No language detection per bookmark: both stemmers index every text, a query
  is matched against both.
- **Each word of a query is a prefix** (`word:*`) and must match the full-text vector, **or** be a
  substring of the URL (`ILIKE`, which also finds domains and path pieces), **or** start a tag name.
  All words are required.
- **Operators as in Raindrop.io** (ADR 0101): `#tag` (exact, case-insensitive, `#"two words"`) and
  `site:domain` (the host or a subdomain of it); combinable with words and each other. Category
  and tag filters of the list keep working on the results.
- **Ranking:** `ts_rank` of the words, then newest first. Without words (only operators) newest
  first.
- **Only the current collection** is searched; the route is scoped like every other (ADR 0027). A
  search across collections can come later.
- **No `pg_trgm`.** The workspace's rows are filtered first and a substring scan over some thousands
  of URLs is fast enough; it also keeps the in-process test database (PGlite) free of extensions.
- `host` is a generated column too, so `site:` needs no URL parsing in the application.
- Drop-link entries live in their own table until approved and are therefore never searched.

## Consequences

- Writes keep the vector up to date by themselves; the migration backfills existing rows (adding
  the generated columns rewrites `bookmarks` once).
- The two configurations double the index size; acceptable at this scale.
- Substring search on the URL does not use an index. If collections grow far beyond tens of
  thousands of bookmarks, add `pg_trgm` then.
- A third language needs another configuration in the column definition (a migration).
