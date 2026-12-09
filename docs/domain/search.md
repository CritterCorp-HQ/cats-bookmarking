# Search

One search field at the top of a collection's bookmark list finds bookmarks by what a person
remembers of them ([vision](../vision.md) R6, [ADR 0108](../adr/0108-search-with-postgresql-full-text.md)).

## Query syntax

| You type               | Finds                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `pasta carbon`         | Bookmarks matching **every** word. The last letters may be missing (`carbon`).           |
| `#kochen`              | Bookmarks with the tag "kochen" (any case); `#"to read"` for names with spaces.          |
| `site:example.com`     | Bookmarks on `example.com` and its subdomains (`blog.example.com`), not `myexample.com`. |
| `rust #dev site:x.org` | Everything combined: all words, tags and sites must match.                               |

A word matches if it is found in the **title, description or note** (German and English stemming:
"Rezepte" finds "Rezept", "updates" finds "update"), **anywhere in the URL** (so domains and path
pieces work: `rust-lang`, `example.com/pas`) or at the **start of a tag**. A lone `#` or `site:`
while typing is ignored. At most 10 words and 5 tags / sites count; queries are cut at 200
characters.

Results are ordered by how well title (most), description and note match, then newest first.
Without words (only `#tag` / `site:`) it is newest first.

## In the UI

- The field sits above the list; results update while typing (after a 250 ms pause). The query is in
  the address (`?q=`), so it can be linked and survives a reload; the browser's back button
  doesn't step through every pause.
- `/` focuses the field (when no text field has focus), `Esc` clears it.
- The category and tag filters (sidebar) combine with the query and apply to the results.
- Choosing a category or tag in the sidebar keeps the query.

## API

`GET /api/workspaces/:workspaceId/bookmarks?q=<query>` (viewer): the same page object as the list,
only the matching ones, best match first. `q` empty or missing: the whole list; longer than 200
characters: 400. The matches come page by page, 24 per page ([pagination](bookmarks.md#pagination)).

Only bookmarks are searched. Entries in the [drop-link](capture.md) inbox are not bookmarks until a
member approves them and never appear.

## Implementation

- `packages/core/src/search.ts`: `parseSearch` turns the text into words, tags and sites.
- `apps/server/src/bookmarks/routes.ts`: `searchConditions` builds the SQL; `to_tsquery` only gets
  letters and digits, `LIKE` input is escaped, everything else is bound parameters.
- `bookmarks.search_vector` (GIN) and `bookmarks.host` are generated columns
  (`apps/server/src/db/schema.ts`, migration `0006_search`).
- `apps/web/src/routes/bookmarks.tsx`, `organization.ts` (`useBookmarks`).
