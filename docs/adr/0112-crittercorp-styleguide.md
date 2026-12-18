# 0112 — CATS follows the CritterCorp styleguide

- **Status:** Accepted
- **Date:** 2026-12-18

## Context

[ADR 0107](0107-primary-color-yellow.md) gave CATS a fixed primary color (yellow) and left the rest
of the look to Mantine's defaults. The suite now has a central styleguide
([CritterCorp-HQ/styleguide](https://github.com/CritterCorp-HQ/styleguide)): palette, status
colors, typography, a Mantine theme (`themeFor(slug)`) and the cast of illustrations. It also
defines the accent color of every app, so suite colors are no longer decided per app. The
styleguide is published as a site only; there is no npm package yet.

## Decision

- **CATS uses the styleguide's Mantine theme as is.** `apps/web/src/brand/` holds a verbatim copy of
  `tokens.ts`, `theme.ts` and `theme.module.css` (commit `7693731`; only the relative import got its
  `.ts` suffix). Each file says where it came from. We don't edit them locally except to sync;
  they are replaced by the brand package once it is published (why vendored: no package yet).
  `apps/web/src/theme.ts` is `themeFor("cats")`.
- **The accent of CATS is cyan `#33FBFD`**, as the styleguide assigns it. It replaces yellow from
  ADR 0107: the suite's colors are defined centrally now, not by an ADR per app.
- **Ink is the primary color.** Primary buttons are filled black on paper; the accent marks
  highlights (`variant="light"` fields, badges, the selected segment), not the main action.
- **Light only.** The styleguide defines paper `#FEF6EA` and ink `#000000` and no dark scheme. A
  dark scheme would be our own invention and would drift from the suite, so
  `MantineProvider` gets `forceColorScheme="light"` and `index.html` declares `color-scheme: light`.
- **Inter and Inter Tight are bundled** (`@fontsource/inter`, `@fontsource/inter-tight`, the
  versions the styleguide pins, latin subsets, weights 400, 500 and 900), served from the app's own
  origin: no CDN, which the CSP of [ADR 0111](0111-browser-security.md) would not allow anyway.
- **Status uses the four roles `success`, `warning`, `danger` and `info`** (`color="danger"` etc.),
  never Mantine's `red`, `teal` or `orange`. Colour never carries meaning alone: every status alert
  and badge has a written status and an ink icon (Tabler). Decorative colors (grape, violet, gray)
  are not used; the default is ink, and the accent via `variant="light"` where something should
  stand out.
- **The `--cc-*` custom properties** (palette, roles, spacing, radius) come from the `css` string
  exported by `brand/tokens.ts`, injected once as a `<style>` element in `main.tsx`, so CSS modules
  can use them.
- The German UI addresses the user with "du" (styleguide voice rules).

## Local additions

These overrides in `apps/web/src/theme.ts` and `theme.module.css` are candidates to upstream
into the styleguide (CritterCorp Leeroy item CC-24; the package is CC-20, `@crittercorp/brand`).
Review them when syncing the vendored files.

- A warm light-mode gray scale runs from paper toward ink. This covers residual neutrals such
  as skeletons, table stripes and hover rows, progress tracks and segmented controls.
- Secondary text uses 70% ink and placeholders use 65% ink on paper for AA contrast. Error
  fields use solid ink placeholders on their status background.
- Default borders are ink and default hover fills use the app accent. Action icons, close
  buttons, navigation links and tabs use accent hover feedback with ink text.
- Input pills use rounded paper with ink outlines. Chips use the accent for selection.
  Badges default to small sentence case with normal tracking.
- Switches use paper and ink with an ink rule, reversing track and thumb when checked.
- Popovers, menus, hover cards and comboboxes use the lifted paper panel with a hard shadow.
  Menu and combobox options use accent highlighting for selection and interaction.
- Modals keep 24 px above and below their scrollable content.
- Dividers and tab rules use 2 px ink. Code uses a warm background, keyboard keys have an ink
  outline and tables use tabular figures.

## Consequences

- The look of CATS changes everywhere at once: paper background, black rules and pill buttons, cyan
  accent. Screens are reviewed in a separate pass.
- Users who preferred a dark UI lose it. If the suite ever gets a dark scheme, it comes from the
  styleguide.
- Syncing is copying three files from a newer styleguide commit (or switching to the package); local
  deviations would make that costly, hence "don't edit".
- Status badges and alerts are filled with the role color and have a black border, which reads
  heavier than Mantine's light variants.
- The logo, favicons and illustrations were redrawn in the styleguide's cartoon style (provenance
  next to each file in `apps/web/src/assets/illustrations/` and `apps/web/public/icons.md`).
