# Architecture decision records

Short records of decisions that are hard to reverse. Format: [template.md](template.md).
Status is one of _Proposed_, _Accepted_, _Superseded by NNNN_.

## Numbering

- **0001–0099: platform** (this template). They were decided in
  [Budget Budget](https://github.com/CritterCorp-HQ/budget-budget), where the platform started, and keep
  their numbers from there, so code comments ("ADR 0024") mean the same in every app. The gaps are
  Budget Budget's domain decisions. Their context talks about budgets, bank import and YNAB: read
  _budget_ as _workspace_; the decisions themselves are what the code implements. A new platform
  decision takes the next number that is free in both the template and Budget Budget.
- **0100 and up: the app.** An app built from the template numbers its own decisions from 0100,
  so template updates never collide with them ([template.md](../template.md#numbering)).

## Platform

| #                                                   | Decision                                                           | Status   |
| --------------------------------------------------- | ------------------------------------------------------------------ | -------- |
| [0001](0001-record-architecture-decisions.md)       | Record architecture decisions                                      | Accepted |
| [0002](0002-typescript-monorepo.md)                 | TypeScript monorepo, server runs on Node type stripping            | Accepted |
| [0003](0003-postgresql.md)                          | PostgreSQL as the only datastore                                   | Accepted |
| [0007](0007-authentication-with-better-auth.md)     | Authentication with better-auth                                    | Proposed |
| [0008](0008-web-stack.md)                           | Web: React SPA with Vite, TanStack, Mantine                        | Accepted |
| [0009](0009-updates-via-updater-sidecar.md)         | Updates from the admin page via an updater sidecar                 | Accepted |
| [0018](0018-release-channels.md)                    | Releases and update channels: moving tags, notes in the image      | Accepted |
| [0019](0019-migration-path-check.md)                | Updates only with a valid migration path, rollback if DB unchanged | Accepted |
| [0021](0021-two-factor-authentication-with-totp.md) | Two-factor authentication with TOTP (optional, per user)           | Accepted |
| [0022](0022-password-rules-and-breach-check.md)     | Password rules: 12 characters, breached passwords rejected         | Accepted |
| [0023](0023-per-account-sign-in-backoff.md)         | Per-account backoff for wrong passwords                            | Accepted |
| [0024](0024-sessions-and-user-management.md)        | Sessions, disabling and deleting users, one instance owner         | Accepted |
| [0025](0025-signed-images-and-verified-updates.md)  | Signed images, verified by the updater; pinned build inputs        | Accepted |
| [0026](0026-csrf-protection-by-origin.md)           | CSRF protection: state-changing requests only from the app origin  | Accepted |
| [0027](0027-workspace-as-isolation-boundary.md)     | The workspace is the boundary of all data                          | Accepted |
| [0033](0033-license-agpl.md)                        | License: AGPL-3.0-or-later, no CLA                                 | Accepted |

## App

| #                                                         | Decision                                                           | Status             |
| --------------------------------------------------------- | ------------------------------------------------------------------ | ------------------ |
| [0100](0100-collections-are-workspaces.md)                | Collections are workspaces; categories and tags inside them        | Accepted           |
| [0101](0101-raindrop-as-reference-product.md)             | Raindrop.io as the reference product                               | Accepted           |
| [0102](0102-unauthenticated-drop-link.md)                 | Adding bookmarks without signing in: a write-only drop link        | Accepted           |
| [0103](0103-bookmark-duplicates-and-url-normalization.md) | Duplicate bookmarks allowed and flagged, URLs compared normalized  | Accepted           |
| [0104](0104-page-metadata-fetch.md)                       | Page metadata: one plain request, in the background, public only   | Accepted           |
| [0105](0105-categories-and-tags.md)                       | Categories and tags: nesting, order, deleting, merging             | Accepted           |
| [0106](0106-optional-ai-integration.md)                   | Optional AI integration per collection, OpenAI-compatible API      | Accepted           |
| [0107](0107-primary-color-yellow.md)                      | Yellow is the primary color of CATS; colors fixed across the suite | Superseded by 0112 |
| [0108](0108-search-with-postgresql-full-text.md)          | Search: PostgreSQL full-text (German + English), no extra engine   | Accepted           |
| [0109](0109-bookmarklet-opens-a-save-popup.md)            | The bookmarklet opens a save popup on the app's own origin         | Accepted           |
| [0110](0110-outbound-policy.md)                           | Instance-wide outbound access for metadata and AI                  | Accepted           |
| [0111](0111-browser-security.md)                          | Browser security headers and bookmark images                       | Accepted           |
| [0112](0112-crittercorp-styleguide.md)                    | CritterCorp styleguide: @crittercorp/brand, cyan, light only       | Accepted           |
