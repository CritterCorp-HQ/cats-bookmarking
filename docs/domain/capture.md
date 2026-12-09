# Capture: bookmarklet and drop link

Ways to get a link into a collection without typing it into the app: the **bookmarklet** (below)
and the **drop link** ([ADR 0102](../adr/0102-unauthenticated-drop-link.md), R3 in the
[vision](../vision.md)): a secret address that lets anyone who knows it **add** links to a
collection without signing in, and nothing else.

## The bookmarklet

R2 in the [vision](../vision.md), [ADR 0109](../adr/0109-bookmarklet-opens-a-save-popup.md).

- The account page ("Konto & Sicherheit") has a card with the bookmarklet as a button to drag into
  the bookmarks bar, a button that copies the code (for browsers where dragging fails) and short
  instructions. The code is `buildBookmarklet(origin)` in `packages/core`.
- Clicking it on any page opens a popup (`window.open`, `noopener`) at
  `<APP_URL>/save?url=&title=&note=` with the page's address, title and selected text (cut to 1000
  characters) in the query. It injects nothing into the page, so it works wherever scripts from
  bookmarks run at all; a few sites (e.g. GitHub) forbid even that.
- **`/save` is a contract:** installed bookmarklets can't be updated, so it keeps accepting these
  three parameters; others may only be added.
- The popup (`apps/web/src/routes/save.tsx`, no app shell) shows address, title, collection
  (the one used last, only collections where one may add), optional category and tags, and the
  note if text was selected. **Nothing is saved before "Speichern"**; then it calls the normal
  `POST /api/workspaces/:id/bookmarks` and closes itself (if the browser keeps it open, it says
  so). The saved bookmark follows the usual rules, metadata fetch and AI included.
- Not signed in: the popup goes to the login with `redirect=/save?…` and continues afterwards.
- Someone who may not add anywhere (viewer everywhere) sees a notice instead of the form.

## The drop link: rules

- **One drop link per collection**, managed by its owners on the settings page ("Ablage-Link").
  The address is `<APP_URL>/drop/<token>`; the token is 256 random bits, shown **once** when the
  link is created, and only its SHA-256 is stored.
- **Replace** swaps the token (the old address stops working at once, the rate limit starts
  fresh); **disable** deletes the link. A disabled, replaced, malformed or unknown token all get
  the same `404`.
- **Write-only.** The drop page (`apps/web/src/routes/drop.tsx`) has a URL field and an optional
  note (up to 1000 characters). It never shows data of the collection, not even its name or
  whether the URL exists already; every accepted submission gets the same answer. It sends no
  cookies and keeps nothing in the browser (no local storage). Responses are `no-store` with
  `Referrer-Policy: no-referrer`.
- **Validation:** http/https URLs only (a missing scheme becomes `https://`), up to 2048
  characters, no whitespace. A rejected submission does not use up the rate limit.
- **Rate limit:** one accepted submission per minute **per token**, whatever the client's address;
  above it `429` with `Retry-After`. If someone abuses the link, replace it. At most 500
  unapproved entries wait per collection; beyond that `429` too, so the database can't be filled.
- **Nothing happens before approval.** The entry is stored exactly as submitted (URL, note, time)
  in the collection's **inbox**. The server fetches nothing, not even metadata; the entry is not a
  bookmark, so it appears neither in the bookmark list nor in the future search.
- **Approving** (editors and owners) turns the entry into an ordinary bookmark in "Unsorted",
  created by the approver, with the note kept; the page metadata is fetched now
  ([ADR 0104](../adr/0104-page-metadata-fetch.md)), and, if the collection's AI integration runs
  automatically, the AI sorts it afterwards ([ai](ai.md)). An unapproved entry is never sent to the
  model. **Discarding** deletes the entry. Viewers don't see the inbox.
- The inbox holds dropped links only. Bookmarks saved in the app or with the bookmarklet
  go straight into the list, "Unsorted" if no category is chosen
  ([organization](organization.md)). This differs from the proposal in issue #5.

## API

Public, no session, `apps/server/src/drop/routes.ts`:

| Request                 | Does                                                                               |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `GET /api/drop/:token`  | `200 {ok}` if the link is active, else `404`. Lets the page show a dead link.      |
| `POST /api/drop/:token` | `{ url, note? }` → `202 {ok}`; `400` invalid, `404` unknown token, `429` too fast. |

Under `/api/workspaces/:workspaceId`:

| Request                        | Role   | Does                                                                         |
| ------------------------------ | ------ | ---------------------------------------------------------------------------- |
| `GET /drop-link`               | owner  | `{ active, createdAt?, lastSubmissionAt? }`; never the token.                |
| `POST /drop-link`              | owner  | Creates or replaces the link → 201 `{ url }` (only time the token is shown). |
| `DELETE /drop-link`            | owner  | Disables it → 204.                                                           |
| `GET /inbox`                   | editor | Entries, oldest first: `{ id, url, note, createdAt }`.                       |
| `POST /inbox/:entryId/approve` | editor | Creates the bookmark → 201 `{ bookmarkId }`.                                 |
| `DELETE /inbox/:entryId`       | editor | Discards → 204.                                                              |

An entry id of another collection is a `404`.

## Screens

- `/drop/<token>`: the public page (own layout, no navigation, German first).
- Collection settings: the owner's drop link card (create, copy once, replace, disable).
- Collection navigation: "Eingang" (editors and owners) with the number of waiting entries; the
  page lists each entry's address (as text, not a link), note and time, with approve and discard.

## Tests

`apps/server/src/drop/routes.test.ts`: owner-only management, replace/disable invalidate at once,
only the hash is stored, wrong/disabled tokens answer alike, strict validation, per-token rate limit
from different addresses (also with parallel requests), full inbox, no outgoing request for an
unapproved link (injected `fetch`), approve/discard and their roles.
