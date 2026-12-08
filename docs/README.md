# Documentation

| Document                                             | What's in it                                                                 |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| [vision.md](vision.md)                               | Why this exists, product principles, hard requirements and their status      |
| [architecture.md](architecture.md)                   | System overview, repository layout, runtime                                  |
| [platform.md](platform.md)                           | Users, workspaces, roles, invitations: what every app gets from the template |
| [template.md](template.md)                           | Starting an app from the template, taking template updates, numbering rules  |
| [domain/bookmarks.md](domain/bookmarks.md)           | Bookmarks: fields, rules, API, screen                                        |
| [domain/organization.md](domain/organization.md)     | Categories and tags: rules, filtering, bulk actions, API                     |
| [domain/capture.md](domain/capture.md)               | Capture: the drop link and the inbox                                         |
| [domain/import.md](domain/import.md)                 | Import: bulk import of a URL list                                            |
| [domain/ai.md](domain/ai.md)                         | AI integration: settings, runs, what it changes, suggestions, API            |
| [domain/search.md](domain/search.md)                 | Search: query syntax, matching, ranking, API, keyboard                       |
| [operations/deployment.md](operations/deployment.md) | Running CATS with Docker                                                     |
| [operations/releasing.md](operations/releasing.md)   | Cutting releases, release notes, update channels                             |
| [development.md](development.md)                     | Local setup, commands, conventions                                           |
| [adr/](adr/)                                         | Architecture decision records                                                |

The app's own domain gets its documents under `domain/` (model, rules, screens) and
`integrations/` (one per external service), linked here.

Docs are part of the code: a change that alters behaviour described here updates the doc in the
same commit. Decisions that are hard to reverse get an ADR.
