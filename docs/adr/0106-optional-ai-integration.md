# 0106 — Optional AI integration per collection, through an OpenAI-compatible API

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Sorting saved links is the work that piles up ([principle 6](../vision.md): saving is instant,
sorting can wait). A language model can do most of it: tags, a category, a readable description.
The [vision](../vision.md) listed "AI tagging or summaries" as a non-goal, mostly because Karakeep's
AI needs extra services and sends data without much say. CATS must stay light (principle 5), and
no data may leave the server unless the collection's owners decide so. Issue #17 made the decision.

## Decision

- **Optional and per collection.** Nothing happens until an owner of the collection sets up the
  integration: base URL, API key (optional), model. A master switch pauses it without losing the
  settings; separate switches turn tags, categories, the description and automatic runs on or off.
- **OpenAI-compatible chat completions only** (`POST {baseUrl}/chat/completions`,
  `response_format: { type: "json_object" }`). That covers hosted providers (OpenAI, OpenRouter, …)
  and self-hosted ones (Ollama, LM Studio, vLLM). CATS starts no service of its own.
- **The endpoint may be private or loopback.** This is a deliberate deviation from
  [ADR 0104](0104-page-metadata-fetch.md): local models are a main use case, and only owners set the
  URL (members can't make the server call an address of their choice). Redirects are not followed,
  so the key never goes to another host.
- **The key is write-only:** sealed with `SecretBox` (key derived from `APP_SECRET`), never returned
  by the API. If `APP_SECRET` changes, runs fail with "please enter it again".
- **What goes to the provider, per link:** URL, title, the page's description, a plain-text excerpt
  (~8,000 characters) of the HTML the metadata fetch reads anyway, the collection's tag names and
  category tree, and the suggestions people dismissed. Never notes, never member data. The excerpt
  is handed over in memory and never stored; the page is not requested a second time.
- **When it runs.** Automatically (if switched on) only for a newly saved bookmark and for a
  drop-link entry when it is approved, never before ([ADR 0102](0102-unauthenticated-drop-link.md)).
  Manually by editors and owners, for one link (edit dialog) or up to 500 (bulk bar); a manual run
  reads the page again first, because the AI always runs right after a metadata fetch. Changing the
  address and "read page again" don't trigger it.
- **What the AI may change and what it may only suggest.**
  - Tags: only **additions**, at most `max(5 − existing, 2)` per run, existing tags preferred and
    matched case-insensitively, new tags only if "AI may create new tags" is on.
  - Category: an **uncategorized** link is put into an existing category. Everything else — moving
    a categorized link, or a category that doesn't exist yet — is only a **suggestion** that a person
    accepts or dismisses. The AI never creates a category.
  - Description: written as 1–3 factual sentences (≤ 500 characters), marked as written by the AI
    (`description_source = 'ai'`). An automatic run keeps a description entered while saving; a
    manual run overwrites any (a person asked for it). Neither overwrites one changed during the run.
  - The note (the members' own words) is never touched.
- **Strict answers.** The answer is checked in `packages/core`: a wrong shape fails the run and
  nothing is applied. Within a valid answer, unknown category ids and dismissed suggestions are
  dropped, tag names normalized and limits enforced. The prompt is fixed; owners can only append
  hints.
- **Same queue pattern as the metadata fetch:** in-process, two runs at a time, 120 s per request,
  `bookmarks.ai_status` `pending` → `done` / `failed`, resumed on start, no automatic retry.

## Consequences

- Without a configured model nothing changes; with one, links sort themselves while staying under
  the control of people for anything that restructures the collection.
- Page content of every link reaches the chosen provider. The settings say so, and a local model
  keeps it on the owners' own hardware.
- An owner can point the server at any address, including internal services. That is a trust
  decision in favour of owners; members can't.
- `description_edited` became `description_source` (`page` / `ai` / `user`); the page fetch now only
  replaces a description that came from the page, so "read page again" also keeps the AI's.
- A manual run on many links fetches each page again; the metadata queue (three at a time) paces it.
- Open suggestions and dismissals are extra tables, cleaned up by cascades (bookmark, target
  category, collection).
