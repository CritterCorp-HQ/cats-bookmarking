# Bookmarks

A bookmark is a saved link in a collection (workspace). It is the center of the app; tags,
categories, metadata, capture and search build on it ([vision](../vision.md)).

## Fields

| Field         | Notes                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- |
| `url`         | As entered (a missing `https://` is added); only `http`/`https`, up to 2048 characters. |
| `title`       | Optional when saving; then the address without scheme and `www.`. Never empty.          |
| `description` | Optional, up to 2000 characters. Later filled from the page ([R4](../vision.md)).       |
| `note`        | Optional, up to 10000 characters. The members' own words.                               |
| `createdBy`   | The member who saved it; cleared when that account is deleted, the bookmark stays.      |
| `createdAt`   | Also the sort order: newest first.                                                      |
| `updatedAt`   |                                                                                         |

Bookmarks belong to exactly one collection and are deleted with it
([ADR 0027](../adr/0027-workspace-as-isolation-boundary.md)).

## Rules

- **Saving is instant:** pasting a URL is enough, nothing else is asked.
- **Duplicates** are allowed and flagged; URLs are compared in a normalized form
  ([ADR 0103](../adr/0103-bookmark-duplicates-and-url-normalization.md)).
- **Roles:** every member reads; editors and owners add, change and delete. Viewers see no add
  field and no edit buttons.

## API

Under `/api/workspaces/:workspaceId/bookmarks` (`apps/server/src/bookmarks/routes.ts`):

| Request               | Role   | Does                                                                      |
| --------------------- | ------ | ------------------------------------------------------------------------- |
| `GET /`               | viewer | All bookmarks, newest first, each with `createdByName` and `duplicate`.   |
| `POST /`              | editor | `{ url, title?, description?, note? }` → 201 with the bookmark.           |
| `PATCH /:bookmarkId`  | editor | Any of `url`, `title`, `description`, `note`. A blank `title` is ignored. |
| `DELETE /:bookmarkId` | editor | 204.                                                                      |

A bookmark id of another collection is a 404, like one that doesn't exist. The list is not
paginated yet; it will be when search and filters arrive.

## Screen

The collection's start page is the bookmark list (`apps/web/src/routes/bookmarks.tsx`): an add
field on top, below it a compact list (title, host, date, author, description, note; one column
that works at phone width). The pencil opens a dialog to edit all fields or delete the bookmark.
Preview images and favicons come with the metadata fetch (R4).

## Demo data

`apps/server/src/demo/dataset.ts` has two collections ("Lesezeichen", "Segelverein") with
realistic bookmarks, including a pair of duplicates and bookmarks saved by the second member.
