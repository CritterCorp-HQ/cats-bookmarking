# 0112 — CATS follows the CritterCorp styleguide

- **Status:** Accepted
- **Date:** 2026-12-18

## Context

[ADR 0107](0107-primary-color-yellow.md) gave CATS a fixed primary color (yellow) and left the rest
of the look to Mantine's defaults. The suite now has a central styleguide
([CritterCorp-HQ/styleguide](https://github.com/CritterCorp-HQ/styleguide)): palette, status
colors, typography, a Mantine theme (`themeFor(slug)`) and the cast of illustrations. It also
defines the accent color of every app, so suite colors are no longer decided per app. It is
published as a site and as the npm package `@crittercorp/brand`.

## Decision

- **CATS uses the styleguide's Mantine theme as is, from the package `@crittercorp/brand`**
  (pinned to an exact version, updates via Dependabot). `main.tsx` passes `themeFor("cats")` and the
  package's `cssVariablesResolver` to `MantineProvider` and imports `@crittercorp/brand/styles.css`
  and `fonts.css`. CATS has no theme code of its own; a change to the look goes upstream into the
  styleguide. The package was first vendored (commit `7693731`) until it was published.
- **The accent of CATS is cyan `#33FBFD`**, as the styleguide assigns it. It replaces yellow from
  ADR 0107: the suite's colors are defined centrally now, not by an ADR per app.
- **Ink is the primary color.** Primary buttons are filled black on paper; the accent marks
  highlights (`variant="light"` fields, badges, the selected segment), not the main action.
- **Light only.** The styleguide defines paper `#FEF6EA` and ink `#000000` and no dark scheme. A
  dark scheme would be our own invention and would drift from the suite, so
  `MantineProvider` gets `forceColorScheme="light"` and `index.html` declares `color-scheme: light`.
- **Inter and Inter Tight are bundled** (`@crittercorp/brand/fonts.css`, which pulls in Fontsource;
  latin subsets, weights 400, 500 and 900), served from the app's own origin: no CDN, which the CSP of [ADR 0111](0111-browser-security.md) would not allow anyway.
- **Status uses the four roles `success`, `warning`, `danger` and `info`** (`color="danger"` etc.),
  never Mantine's `red`, `teal` or `orange`. Colour never carries meaning alone: every status alert
  and badge has a written status and an ink icon (Tabler). Decorative colors (grape, violet, gray)
  are not used; the default is ink, and the accent via `variant="light"` where something should
  stand out.
- **The `--cc-*` custom properties** (palette, roles, spacing, radius) come from
  `@crittercorp/brand/styles.css`, so CSS modules can use them.
- The German UI addresses the user with "du" (styleguide voice rules).

## Consequences

- The look of CATS changes everywhere at once: paper background, black rules and pill buttons, cyan
  accent. Screens are reviewed in a separate pass.
- Users who preferred a dark UI lose it. If the suite ever gets a dark scheme, it comes from the
  styleguide.
- Updating the look is a version bump of the package. CATS keeps no local overrides, so a bump never
  conflicts; the former local additions (gray scale, popups, switches, chips, …) now ship in the
  package.
- Status badges and alerts are filled with the role color and have a black border, which reads
  heavier than Mantine's light variants.
- The logo, favicons and illustrations were redrawn in the styleguide's cartoon style (provenance
  next to each file in `apps/web/src/assets/illustrations/` and `apps/web/public/icons.md`).
