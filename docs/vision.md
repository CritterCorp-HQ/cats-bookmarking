# Vision

## The problem

Bookmarks pile up in several browsers and get lost between machines. The self-hosted and hosted
bookmark managers that exist were tried and none of them fit completely:

- **Raindrop.io** has the nicest model and layout (collections, tags, a fast search), but it is a
  hosted service.
- **Karakeep** (formerly Hoarder) is self-hosted, but heavy: a headless browser, a separate search
  engine, page archives and AI tagging, most of which a bookmark manager doesn't need.
- **Browser sync** is tied to one browser vendor and has no tags or search worth the name.

CATS is a bookmark manager that is light to run and pleasant to use: one container plus
PostgreSQL, a modern layout, and the few features that matter (save quickly, find again).

It is also usable on computers that can reach the server but where the password manager isn't at
hand: links can be dropped there without signing in, and are sorted later.

## Product principles

1. **Feels like software, not like a database.** Every screen is designed around a task, not
   around an entity. Sensible defaults, few required fields, keyboard-friendly, fast.
2. **Everything is configurable in the UI.** Environment variables are for infrastructure
   (database, URL, secrets) only. Integrations, schedules and monitoring are set up — and
   repaired — in the app.
3. **Shared by design.** What a person creates belongs to a workspace that others can be invited
   to, with roles.
4. **Self-hosting is boring.** One `docker compose up`, updates from the System page, backups
   before every update, signed images.
5. **Lightweight.** Nothing beyond the app container and PostgreSQL: no headless browser, no
   search engine, no page archive. A feature that needs another service needs an ADR.
6. **Saving is instant, sorting can wait.** Adding a link takes one action; tags, categories and
   cleaning up happen later, in the inbox.
7. **AI is optional and stays a helper.** A collection's owners may connect it to a language model
   through an OpenAI-compatible API (hosted or local, e.g. Ollama); CATS starts no container for
   it. Without that, no data leaves the server. The AI adds, but anything that restructures the
   collection is a suggestion a person confirms ([ADR 0106](adr/0106-optional-ai-integration.md)).
8. **Modern, calm layout.** Bookmarks are shown with their preview image and favicon, readable on
   a phone as on a desktop.

## Hard requirements

These are non-negotiable. They don't all have to exist on day one, but no decision may make them
impossible. Status is updated as work lands.

### Platform (from the template)

| ID  | Requirement                                                                           | Status                                        | Where                                                               |
| --- | ------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------- |
| P1  | Runs in Docker, one container plus PostgreSQL.                                        | Images on GHCR, releases with update channels | [deployment.md](operations/deployment.md)                           |
| P2  | Updates from the UI, with a database backup first and no unsafe migration path.       | Updater sidecar, migration path check         | [ADR 0009](adr/0009-updates-via-updater-sidecar.md)                 |
| P3  | Only images built by this repository's CI are installed.                              | Keyless signatures, verified by the updater   | [ADR 0025](adr/0025-signed-images-and-verified-updates.md)          |
| P4  | Several people share a workspace, with roles; new people join by invitation only.     | Workspaces, members, roles, invitations       | [platform.md](platform.md)                                          |
| P5  | Accounts are protected: strong passwords, optional TOTP, backoff, session management. | ADRs 0021–0024                                | [architecture.md](architecture.md#authentication-and-authorization) |
| P6  | German and English UI, German first.                                                  | i18n with typed keys                          | [development.md](development.md#conventions)                        |

### The app

| ID  | Requirement                                                                                                                              | Status  | Where                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------- |
| R1  | Add a bookmark directly in the UI.                                                                                                       | Done    | [bookmarks.md](domain/bookmarks.md)         |
| R2  | Save the page currently open in the browser with a bookmarklet.                                                                          | Planned |                                             |
| R3  | Add bookmarks without signing in, through a secret, write-only drop link; a member approves them before anything else happens with them. | Done    | [capture.md](domain/capture.md)             |
| R4  | The server fetches a page's metadata (title, description, favicon, preview image), but never a copy of the page.                         | Done    | [ADR 0104](adr/0104-page-metadata-fetch.md) |
| R5  | Bookmarks are organized with tags and categories.                                                                                        | Done    | [organization.md](domain/organization.md)   |
| R6  | Search over title, URL, description, notes and tags.                                                                                     | Done    | [search.md](domain/search.md)               |
| R7  | Import a browser's bookmark export (Netscape bookmark HTML).                                                                             | Planned |                                             |
| R8  | Optional, per collection: an AI model behind an OpenAI-compatible API adds tags, assigns or suggests categories and writes descriptions. | Done    | [ai.md](domain/ai.md)                       |

## Wishlist

- Import from Raindrop.io and Karakeep exports.
- A browser extension (the bookmarklet comes first).
- Checking for dead links.

## Non-goals (for now)

- Hosting the app as a service for others.
- Native mobile apps. The web app must work well on phones instead.
- Archiving pages (full copies, screenshots, PDFs) and full-text search of page contents.
- A reader view or read-later features.
