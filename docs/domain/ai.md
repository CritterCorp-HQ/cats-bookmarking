# AI integration

A collection can be connected to a language model behind an **OpenAI-compatible API** (hosted or
self-hosted, e.g. Ollama). The model adds tags, assigns or suggests a category and writes the
page description, automatically for new links and on request for one or many links. It is
optional, set up per collection by its owners, and CATS starts no service for it
([ADR 0106](../adr/0106-optional-ai-integration.md)).

Code: `packages/core/src/ai.ts` (prompt, strict answer check, limits), `apps/server/src/ai/`
(`client.ts` the HTTP client, `service.ts` the queue, `routes.ts` the API),
`apps/web/src/routes/ai.tsx` (settings, suggestions screen, status badges).

**After upgrading**, existing integrations with local or private model addresses stop working
until the instance owner adds the destination under **System → Internal destinations**. For
`http://ollama:11434/v1`, enter `ollama`, then test the connection in the collection settings.
The same list controls metadata for intranet bookmarks. Allow only destinations trusted for
every collection. See [ADR 0110](../adr/0110-outbound-policy.md).

## Settings (owners)

On the collection's settings page ("KI-Integration"), one per collection:

| Setting                | Notes                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| API address            | Base URL, e.g. `http://localhost:11434/v1`. Internal models require approval under System. |
| API key                | Optional. Sealed with `SecretBox`, never returned; left empty on save keeps it.            |
| Model                  | The provider's model name.                                                                 |
| Switched on            | Master switch: off pauses without losing anything.                                         |
| Sort new links         | Automatic runs for new bookmarks and approved drop-link entries.                           |
| Tags / new tags        | Add tags; whether the AI may create tags the collection doesn't have yet.                  |
| Categories             | Assign and suggest categories.                                                             |
| Description / language | Write the description; in the page's language unless one is chosen.                        |
| Hints                  | Free text appended to the fixed prompt (e.g. "Tags auf Deutsch, Einzahl").                 |

"Test connection" sends one small request with the saved settings. The card shows the last error
(time and message, e.g. "401 – invalid key"), cleared by a successful run or test, and what is sent
to the provider. Switching the integration off or removing it drops waiting runs (`aiStatus` back
to none); what the AI wrote and open suggestions stay. The list of dismissed suggestions can be
cleared here.

## Runs

- **Automatic** (if switched on): a newly saved bookmark, and a drop-link entry when it is approved
  ([capture](capture.md)). Never an unapproved entry, never on address change or "read page again".
- **Manual** (editors and owners): "Mit KI sortieren" in the edit dialog and in the bulk bar (up to
  500 links). The page is read again first, with the usual rules.
- The run follows the page metadata fetch ([ADR 0104](../adr/0104-page-metadata-fetch.md)), which
  hands over a text excerpt of the page (~8,000 characters) in memory. If the page could not be read
  (intranet, timeout, no HTML), tags and category come from URL and title only and no description
  is written.
- `aiStatus`: `null` (none) → `pending` → `done` or `failed` (with `aiError`). In-process queue, two
  at a time, 120 s per request, resumed on start, no automatic retry. The list shows "KI arbeitet …"
  while pending and "KI fehlgeschlagen" with the reason and a retry button.

## What the AI changes

| What        | Rule                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tags        | Only added, never removed. At most `max(5 − existing, 2)` new to the link per run; 30 per bookmark still apply. Existing tags preferred, matched case-insensitively. New ones only if allowed.      |
| Category    | An uncategorized link goes into an existing category, or gets a suggestion for a new one. A categorized link is never moved, only gets a suggestion (when the current category clearly fits worse). |
| Description | 1–3 factual sentences, ≤ 500 characters, marked "KI"/"AI". Automatic runs keep a description typed while saving; manual runs replace any.                                                           |
| Note        | Never.                                                                                                                                                                                              |

The client stops reading at 1 MiB for successful responses and 4 KiB for HTTP errors. Reaching
either limit fails the run. For oversized errors, only the HTTP status is reported.

An answer of the wrong shape fails the run and changes nothing. Unknown category ids, suggestions
that were dismissed, and fields of switched-off features are dropped.

## Suggestions

- At most one open suggestion per link; a newer run replaces it. The target is an existing category
  or a new name with an optional parent.
- **Screen** "Vorschläge (n)" in the sidebar below the categories (editors and owners, while the AI
  is on or suggestions are open). Grouped by target, new categories first, then moves; each link
  with its current category; all preselected.
- **Accept** (per group or per link) moves the selected links, also categorized ones. A new
  category's name and parent can be changed first; it is created on accept (an existing sibling of
  the same name is used instead). Other links waiting for the same new category then point at it.
- **Dismiss** remembers it: a move per link and target is not suggested again for that link, a new
  name is not suggested again in the collection. Both are sent to the model and filtered on the
  server.
- A suggestion **lapses** when the link's category is changed by hand (edit dialog or bulk move),
  when the link is deleted, or when the target category is deleted.

## API

Under `/api/workspaces/:workspaceId` (`apps/server/src/ai/routes.ts`). Every id is looked up inside
the collection; another collection's id is a 404.

| Request                        | Role   | Does                                                                                          |
| ------------------------------ | ------ | --------------------------------------------------------------------------------------------- |
| `GET /ai`                      | editor | `{ active, suggestions }` (open count).                                                       |
| `GET /ai/settings`             | owner  | `{ integration: {…, hasApiKey, lastError, lastErrorAt} \| null, dismissals }`.                |
| `PUT /ai/settings`             | owner  | Creates or replaces the settings; `apiKey` left out keeps it, `null`/empty removes it.        |
| `DELETE /ai/settings`          | owner  | Removes the integration, drops waiting runs → 204.                                            |
| `POST /ai/test`                | owner  | `{ ok: true }` or `{ ok: false, error }`.                                                     |
| `DELETE /ai/dismissals`        | owner  | Clears the dismissed suggestions → 204.                                                       |
| `POST /ai/run`                 | editor | `{ ids }` (1–500) → 202 `{ queued }`; 409 `{ error: "ai_inactive" }` when off.                |
| `GET /ai/suggestions`          | editor | Open suggestions with the link's title, URL and current category.                             |
| `POST /ai/suggestions/accept`  | editor | `{ bookmarkIds, target: { categoryId } \| { newName, parentId } }` → `{ moved, categoryId }`. |
| `POST /ai/suggestions/dismiss` | editor | `{ bookmarkIds }` → `{ dismissed }`.                                                          |

## Tests

`packages/core/src/ai.test.ts` (prompt, answer check, limits) and `apps/server/src/ai/routes.test.ts`
with an injected `fetch`: request shape, private endpoint, key never returned, roles, invalid answers,
timeouts, tag and category rules, description rules, suggestions (accept, dismiss, lapse,
suppression), unapproved drop entries never sent.
