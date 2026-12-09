# Organization: categories and tags

Bookmarks in a collection (workspace) are organized by **categories** (folders, German
"Kategorien") and **tags** (German "Tags"). Both belong to exactly one collection and are deleted
with it; nothing is shared across collections ([ADR 0027](../adr/0027-workspace-as-isolation-boundary.md)).
Decisions and deviations from Raindrop.io: [ADR 0105](../adr/0105-categories-and-tags.md).

## Categories

- A bookmark is in **one** category or in none ("Unsorted", the inbox).
- Categories nest up to **5 levels**; siblings are sorted alphabetically.
- Names are trimmed, inner whitespace collapsed, up to 100 characters. Names may repeat.
- A category can be renamed and moved (to the top level or below another category, not below
  itself or one of its own subcategories, not deeper than the limit).
- **Deleting** a category deletes its subcategories; the bookmarks in them move to the inbox.
- Viewing a category shows the bookmarks in it and below it; the sidebar counts do the same.

## Tags

- Any number per bookmark (up to 30 per save), up to 50 characters, commas not allowed.
- Unique per collection, case-insensitive: "Recipes" and "recipes" are one tag, the first
  spelling is kept.
- Created by using them, removed automatically when no bookmark has them any more.
- **Rename:** to the name of another tag (case doesn't matter) merges the two.
- **Delete:** removes the tag from all bookmarks.
- Typing a tag suggests the collection's existing tags.

## AI

With the collection's [AI integration](ai.md) switched on, the model adds tags (never removes),
puts uncategorized links into an existing category and suggests moves and new categories. It never
creates a category or moves a categorized link itself: that happens on the "Vorschläge" screen
below the categories in the sidebar. Moving a link by hand drops its open suggestion.

## Filtering

The list filter is in the URL (`?category=<id|none>&tag=a&tag=b`), so a view can be linked and
survives a reload. A bookmark must carry **all** selected tags and be in the selected category
(or below it). The server filters (`GET …/bookmarks?category=&tag=`, case-insensitive tags), so the
[page](bookmarks.md#pagination) it returns is already the filtered one. The sidebar's "All bookmarks"
and "Unsorted" numbers come from `GET …/bookmarks/counts` (`{ all, inbox }`).

## Bulk actions

Select bookmarks with the checkboxes (or "select all shown"); a bar offers: move to a category
(or the inbox), add tags, remove tags, delete. "Select all" means the bookmarks on the current
page; a selection never includes bookmarks of other pages. A request is all or nothing.

## Roles

Every member sees categories, tags and counts. Editors and owners create, change and delete them
and use the bulk actions; viewers see no edit buttons or checkboxes.

## API

Under `/api/workspaces/:workspaceId` (`apps/server/src/organization/routes.ts`,
`apps/server/src/bookmarks/routes.ts`). Another collection's id is always a 404.

| Request                       | Role   | Does                                                                                        |
| ----------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| `GET /categories`             | viewer | Flat list `{ id, parentId, name, bookmarkCount }` (count = directly in it).                 |
| `POST /categories`            | editor | `{ name, parentId? }` → 201. 400 `{ error: "too_deep" }` below the depth limit.             |
| `PATCH /categories/:id`       | editor | `{ name?, parentId? }` (`null` = top level). 400 `{ error: "cycle" \| "too_deep" }`.        |
| `DELETE /categories/:id`      | editor | Subtree goes, bookmarks to the inbox → `{ deletedCategories }`.                             |
| `GET /tags`                   | viewer | `{ id, name, bookmarkCount }`.                                                              |
| `PATCH /tags/:id`             | editor | `{ name }`; an existing name merges → the surviving tag.                                    |
| `DELETE /tags/:id`            | editor | 204.                                                                                        |
| `POST /bookmarks/bulk`        | editor | `{ ids, categoryId?, addTags?, removeTags? }` (`categoryId: null` = inbox) → `{ changed }`. |
| `POST /bookmarks/bulk-delete` | editor | `{ ids }` → `{ deleted }`.                                                                  |

Bookmarks also carry `categoryId` and `tags` (names); `POST`/`PATCH /bookmarks` take
`categoryId` and `tags` (replaces all tags).

## Screens

- **Sidebar** (`organization-nav.tsx`): "All bookmarks", "Unsorted", the category tree with counts,
  the tags with counts (a click toggles the tag in the filter). The pencils open the management
  dialogs (`organization-manage.tsx`) for categories (create, subcategory, rename, move, delete)
  and tags (rename/merge, delete).
- **List** (`bookmarks.tsx`): filter chips, tags on every row (a click adds it to the filter),
  checkboxes and the bulk bar (`bookmarks-bulk.tsx`). The edit dialog has a category select and a
  tag input with autocompletion.

## Demo data

The data set puts bookmarks into nested categories ("Kochen/Backen", "Programmieren/Geschichte",
"Reisen") with tags; some stay unsorted.
