# 0105 — Categories and tags: nesting, order, deleting, merging

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

[ADR 0100](0100-collections-are-workspaces.md) puts categories and tags inside a collection and
leaves the details open; [ADR 0101](0101-raindrop-as-reference-product.md) makes Raindrop.io the
default for such questions. Three of them were open in the issue: what happens to bookmarks when
their category is deleted (CATS has no trash), how deep categories nest, and how they are ordered.

## Decision

- **Model.** `categories` (nested through `parentId`, one per bookmark, none = "Unsorted"/inbox),
  `tags` (unique per collection, compared case-insensitively, the first spelling is kept) and
  `bookmark_tags`. Every id from the client is looked up inside the collection.
- **Deleting a category** deletes its subcategories; the bookmarks in them are **not** deleted but
  move to the inbox. _Deviation from Raindrop.io_, which moves them to its trash: CATS has no trash,
  and an inbox loses nothing. The dialog states how many subcategories and bookmarks are affected.
- **Nesting depth: 5 levels** (as Raindrop.io's), enforced by the server and the UI.
- **Order: alphabetical** (case-insensitive, numbers by value), not manual. Drag and drop is a
  separate decision for later; alphabetical needs no stored order and no reordering conflicts
  between members. Raindrop.io allows manual order; this is a deliberate simplification.
- **Viewing a category** shows its bookmarks and those in its subcategories (as Raindrop.io does);
  counts in the sidebar include subcategories. A new bookmark goes into the open category.
- **Tags** are created by using them and removed when no bookmark carries them any more.
  Renaming a tag to the name of another one **merges** them (as Raindrop.io does). Filtering by
  several tags requires all of them; category and tags combine.
- **Filtering happens in the browser** for now: the list is not paginated yet and the duplicate
  flag needs every bookmark of the collection. It moves to the server with search and pagination.
- **Bulk actions** (move, add/remove tags, delete) take up to 500 bookmark ids and are all or
  nothing: one id of another collection (or an unknown one) is a 404 and changes nothing.

## Consequences

- Nothing is lost when a category is deleted, at the price of a possibly full inbox.
- Alphabetical order cannot express "my most important category first"; if that is missed, a
  `position` column and drag and drop can be added without touching existing data.
- Tag cleanup is part of every write that removes tags, so the tag list never has dead entries.
