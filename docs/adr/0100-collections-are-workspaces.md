# 0100 — Collections are workspaces; categories and tags inside them

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The template's workspace is the boundary of all data ([ADR 0027](0027-workspace-as-isolation-boundary.md))
and comes with members, roles and invitations. CATS is used by one person at first, but sharing
with a household or a small team must stay possible without rebuilding anything. The template
offers a single-person mode (a workspace is created on first sign-in, the switcher is hidden) for
apps where nobody ever shares.

Bookmark managers also need a way to group bookmarks _inside_ what one person owns. Raindrop.io
calls its folders "collections"; Karakeep calls them "lists".

## Decision

- **No single-person mode.** The workspace switcher, members, roles and invitations stay visible.
  A person who uses CATS alone simply has one workspace.
- In the UI a workspace is a **collection** (German "Sammlung"). Code, tables and routes keep the
  word `workspace`, as the template requires.
- Inside a collection, bookmarks are organized by **categories** (German "Kategorien"; one per
  bookmark, can be nested) and **tags** (any number per bookmark). Both belong to one collection.
  The details follow Raindrop.io's folders and tags ([ADR 0101](0101-raindrop-as-reference-product.md))
  and are settled when organization is built.

## Consequences

- Sharing works from day one: invite someone to a collection with a role.
- One more click for a person alone (choosing the collection after sign-in until there is a
  remembered default). If that turns out to be annoying, single-person mode can still be switched
  on later without touching the data model.
- People coming from Raindrop.io expect "collection" to mean a folder. The UI must make clear that
  a collection is the shared space and categories are the folders inside it.
