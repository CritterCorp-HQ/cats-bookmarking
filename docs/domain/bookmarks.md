# Bookmarks

A bookmark is a saved link in a collection (workspace). It is the center of the app; tags,
categories, metadata, capture and search build on it ([vision](../vision.md)).

## Fields

| Field               | Notes                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `url`               | As entered (a missing `https://` is added); only `http`/`https`, up to 2048 characters.     |
| `title`             | Optional when saving; then the address without scheme and `www.`. Never empty.              |
| `description`       | Optional, up to 2000 characters. What the page is about: from the page, the AI or a person. |
| `descriptionSource` | `page`, `ai` (shown with a "KI" badge) or `user`; see below.                                |
| `faviconUrl`        | Icon of the page, hotlinked; read from the page (see below).                                |
| `imageUrl`          | Preview image of the page (Open Graph / Twitter card), hotlinked.                           |
| `metadataStatus`    | `pending` until the page was read, then `done` or `failed`.                                 |
| `aiStatus`          | AI run ([ai](ai.md)): `null`, `pending`, `done` or `failed` (reason in `aiError`).          |
| `categoryId`        | Optional category (none = inbox); see [organization](organization.md).                      |
| `tags`              | Tag names, alphabetical; see [organization](organization.md).                               |
| `note`              | Optional, up to 10000 characters. The members' own words; never changed automatically.      |
| `createdBy`         | The member who saved it; cleared when that account is deleted, the bookmark stays.          |
| `createdAt`         | Also the sort order: newest first.                                                          |
| `updatedAt`         |                                                                                             |

Bookmarks belong to exactly one collection and are deleted with it
([ADR 0027](../adr/0027-workspace-as-isolation-boundary.md)).

## Rules

- **Saving is instant:** pasting a URL is enough, nothing else is asked.
- **Duplicates** are allowed and flagged; URLs are compared in a normalized form
  ([ADR 0103](../adr/0103-bookmark-duplicates-and-url-normalization.md)).
- **Roles:** every member reads; editors and owners add, change and delete. Viewers see no add
  field and no edit buttons.

## Page metadata

After saving (and when the address changes) the server reads the page once in the background and
fills title, description, icon and preview image ([ADR 0104](../adr/0104-page-metadata-fetch.md),
`bookmarks/page-fetcher.ts`, `bookmarks/metadata-service.ts`, parser in `packages/core`).

- Saving never waits for it; the list polls while a bookmark is `pending`.
- A title a person entered or changed is never overwritten, also not by "read page again". A
  fetched title replaces the address-as-title; a page without one leaves it.
- The description is only filled from the page while it came from the page
  (`descriptionSource = page`); one a person set (`user`) or the AI wrote (`ai`) stays. Changing the
  address clears a `page` or `ai` description. The AI's rules for the description are in
  [ai](ai.md#what-the-ai-changes): automatic runs keep a person's, manual runs replace any.
- Only public addresses are fetched; loopback, private and link-local ones (and redirects into
  them) fail the fetch. Intranet pages therefore get no metadata yet.
- Limits: 10 s, first 1 MiB, 5 redirects, HTML only. Nothing but the metadata is kept.

## API

Under `/api/workspaces/:workspaceId/bookmarks` (`apps/server/src/bookmarks/routes.ts`):

| Request                     | Role   | Does                                                                                                         |
| --------------------------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| `GET /`                     | viewer | One page of bookmarks, newest first, see [Pagination](#pagination). `?q=` searches, see [search](search.md). |
| `GET /counts`               | viewer | `{ all, inbox }`: the collection's bookmarks in total and without a category.                                |
| `POST /`                    | editor | `{ url, title?, description?, note?, categoryId?, tags? }` → 201.                                            |
| `PATCH /:bookmarkId`        | editor | Any of the above plus `categoryId`, `tags`. A blank `title` is ignored.                                      |
| `POST /:bookmarkId/refresh` | editor | Reads the page again → 202 with the bookmark (`metadataStatus: pending`).                                    |

AI runs on bookmarks (`POST /ai/run`) are in [ai](ai.md#api).
| `DELETE /:bookmarkId` | editor | 204. |

A bookmark id of another collection is a 404, like one that doesn't exist. Bulk move, tag and
delete are in [organization](organization.md#api).

## Pagination

The list is paginated by the server: a page is always **24** bookmarks (`BOOKMARKS_PAGE_SIZE` in
`packages/core`), and only those are read from the database.

`GET /?page=<n>&q=&category=&tag=` answers `{ items, total, page, pageSize }`. `page` starts at 1
(default); a page beyond the last one is empty (`items: []`, `total` still right), a `page` that is
no positive whole number is a 400. `q`, `category` (an id, with its subcategories, or `none`) and
`tag` (once per tag, all must match) narrow the list **before** it is cut, so every list in the UI
(everything, Unsorted, a category, a tag, a search) pages the same way. `duplicate` always looks at
the whole collection, not just the filtered list.

In the UI the page is in the address (`?page=2`, only from 2 on), a Mantine pager sits below the
list when there is more than one page, and changing the filter or the query returns to page 1. If a
page empties (its last bookmark was moved or deleted) the view jumps to the last page that exists.

## Screen

The collection's start page is the bookmark list (`apps/web/src/routes/bookmarks.tsx`): an add
field and a [search field](search.md) on top, below it a compact list (title, host, date, author, description, note; one column
that works at phone width). The pencil opens a dialog to edit all fields or delete the bookmark.
Each row shows the page's icon next to the title and its preview image at the right; both are
hidden when they don't load. The edit dialog has "Seite neu einlesen" and, when the collection's AI
integration is on, "Mit KI sortieren"; rows show the AI's state and a "KI" badge on its descriptions.

## Demo data

`apps/server/src/demo/dataset.ts` has two collections ("Lesezeichen", "Segelverein") with
realistic bookmarks, including a pair of duplicates and bookmarks saved by the second member.
