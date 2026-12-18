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
- **One local addition:** Mantine's `dimmed` text color is set to ink at 70 %
  (`cssVariablesResolver` in `apps/web/src/theme.ts`), because the default grey misses AA contrast
  on paper.
- The German UI addresses the user with "du" (styleguide voice rules).

## Consequences

- The look of CATS changes everywhere at once: paper background, black rules and pill buttons, cyan
  accent. Screens are reviewed in a separate pass.
- Users who preferred a dark UI lose it. If the suite ever gets a dark scheme, it comes from the
  styleguide.
- Syncing is copying three files from a newer styleguide commit (or switching to the package); local
  deviations would make that costly, hence "don't edit".
- Status badges and alerts are filled with the role color and have a black border, which reads
  heavier than Mantine's light variants.
- The logo and favicons still use their previous colors; adjusting them is a separate change.
