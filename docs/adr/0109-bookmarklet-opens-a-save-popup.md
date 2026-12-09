# 0109 — The bookmarklet opens a save popup on the app's origin

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

Saving the page one is looking at should take one click (R2 in the [vision](../vision.md)). A
bookmarklet runs in the context of the foreign page. Calling the API from there is a cross-origin
request: it would need CORS and cookies for other sites, which [ADR 0026](0026-csrf-protection-by-origin.md)
rules out on purpose. Injecting a script into the page is blocked by the strict Content Security
Policy of many sites.

## Decision

- **The bookmarklet only opens a window.** It calls `window.open` with
  `<APP_URL>/save?url=…&title=…&note=…` (the page's address and title, and the selected text as a
  note, cut to 1000 characters) and does nothing else. The popup is a normal page of the app: same
  origin, normal session, normal CSRF rules, no new endpoint and no CORS.
- **The address `/save` and its parameters are a contract.** Bookmarklets live in people's
  browsers and cannot be updated by us, so `/save` keeps accepting `url`, `title` and `note`
  forever; new parameters may only be added.
- **Nothing is saved, nothing is fetched, before the person clicks "Save".** The popup is
  prefilled from the query, which any page can craft; it is just a form.
- **Not signed in** → the usual login with `redirect=/save?…`, then back to the popup.
- **The selected text becomes the note**, as in Raindrop.io ([ADR 0101](0101-raindrop-as-reference-product.md)).
  It is editable before saving and left out of the form if nothing was selected.
- **The popup is opened with `noopener`**, so the foreign page gets no handle on it and the popup
  none on the page.
- The code is generated from `window.location.origin` on the account page (`buildBookmarklet` in
  `packages/core`), shown as a draggable button and as copyable text (Safari and others make
  dragging hard).

## Consequences

- Sites whose policy blocks `javascript:` addresses entirely can't use it; the drop link
  ([ADR 0102](0102-unauthenticated-drop-link.md)) or typing the address remain.
- Moving the instance to another address needs the bookmarklet to be installed again.
- A browser extension (on the wishlist) can open the same `/save` page.
