# Import

Bringing links into a collection in bulk, from the collection navigation ("Import", editors and
owners). The page is built for several kinds of import, one card each; today there is one.

## URL list

Paste URLs into a text field and import them all at once.

- **Separators:** any whitespace (line breaks, blanks, tabs, runs of them). Nothing else splits,
  so a comma stays part of its URL.
- **Validation** is the same as for a single bookmark ([bookmarks](bookmarks.md)): http/https
  only, a missing scheme becomes `https://`, up to 2048 characters.
- **Limit:** at most 1000 links per import (after collapsing repeats); a longer list is refused as
  a whole (`400 too_many`) so nothing is half-imported.
- **Result:** every valid link becomes an ordinary bookmark in "Unsorted", titled by its address,
  created by the importer. Page metadata is fetched afterwards in the background
  ([ADR 0104](../adr/0104-page-metadata-fetch.md)); if the collection's AI integration runs
  automatically, it sorts them ([ai](ai.md)).
- **Invalid entries** don't stop the import. They are counted, listed (the first 50) and left in
  the text field so they can be corrected.
- **Repeats within the list** (same page after normalizing, [ADR 0103](../adr/0103-bookmark-duplicates-and-url-normalization.md))
  are imported once and reported. A link that is in the collection already is **not** refused:
  as everywhere, duplicates are allowed and flagged in the list.

## API

`POST /api/workspaces/:workspaceId/import/urls` (editor): `{ text }` →
`201 { imported, repeated, invalidCount, invalid[] }`; `400` for an empty text or too many links.

## Tests

`apps/server/src/import/routes.test.ts` (separators, invalid entries, repeats, duplicates of
existing bookmarks, limit, roles, other collections); the parser in
`packages/core/src/bookmark.test.ts`.
