# 0102 — Adding bookmarks without signing in: a write-only drop link

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

CATS is often needed on computers that can reach the server but where the password manager is not
available, so signing in there is not an option (R3 in the [vision](../vision.md)). Saving a link
must still be possible. Anything reachable without a session is reachable by anyone who learns the
address, so it must not leak data and must not be usable as a lever against the server (SSRF
through metadata fetching, filling the database).

## Decision

- **A secret drop link per collection**, created by an owner of the collection:
  `/drop/<token>`. The token is random (at least 128 bits), stored only as a hash, shown once when
  created. A collection has at most one active drop link; owners can disable it or replace it with
  a new token at any time, which invalidates the old one at once.
- **Write-only.** The drop page is a form on the app's own origin with a URL field and an optional
  note. It never shows anything from the collection, not even whether a URL already exists; every
  accepted submission gets the same answer.
- **Nothing happens before approval.** A dropped link is stored as it was submitted (URL, note,
  time) in the collection's **inbox**, marked as unapproved. The server does not fetch it, not even
  its metadata, and it doesn't show up in search or anywhere outside the inbox. A member with the
  editor role approves it (then it becomes an ordinary bookmark and metadata is fetched like for one
  added in the UI) or discards it.
- **Hard rate limit per token:** one submission per minute, regardless of the client's IP. A request
  over the limit is rejected with `429`. If someone abuses the link, the owner replaces the token.
- Input is validated strictly (http/https URLs only, length limits for URL and note).

- **Details** (decided in the implementation, see [capture](../domain/capture.md)): the rate limit
  is one conditional `UPDATE` of the link's `last_submission_at`, so parallel requests can't both
  pass; at most 500 unapproved entries per collection (then `429`, indistinguishable from the rate
  limit); the inbox holds dropped links only, bookmarks saved in the app stay in "Unsorted"
  (deviation from Raindrop.io, which has one "Unsorted" for both); the drop page stores nothing on
  the device.

## Consequences

- R3 works without weakening authentication: the link can add, never read.
- Because nothing is fetched before approval, the drop link cannot make the server send requests,
  and a member sees the raw URL before anything happens with it.
- The token ends up in the browser history of the computer it was used on. Whoever finds it there
  can only drop links (one per minute) into the inbox; replacing the token ends that.
- The CSRF check ([ADR 0026](0026-csrf-protection-by-origin.md)) keeps working: the form is served
  from the app's origin. The drop route is the first route without a session and needs its own
  tests for "never returns collection data".
- This is security-relevant: its implementation is reviewed like other security work.
