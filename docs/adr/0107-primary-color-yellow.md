# 0107 — Yellow is the primary color of CATS; colors are fixed across the software suite

- **Status:** Superseded by [0112](0112-crittercorp-styleguide.md)
- **Date:** 2026-12-07

> Superseded by [ADR 0112](0112-crittercorp-styleguide.md): the suite colors now come from the
> CritterCorp styleguide; the accent of CATS is cyan, the primary color is ink.

## Context

CATS is one app of a software suite that shares one platform. To tell the apps apart at a glance
(browser tabs, screenshots, several instances side by side), each app needs a recognisable identity.

## Decision

- **Every app of the suite has its own primary color, and the assignment is fixed across the whole
  suite.** The color is part of the app's identity, not a per-instance or per-user setting.
- **The primary color of CATS is yellow.** It is set once as `primaryColor: "yellow"` in the Mantine
  theme (`apps/web/src/theme.ts`); components use the primary color and never hard-code it.
- A new app of the suite picks a color no other app uses and records it in its own ADR.

## Consequences

- Replaces the former default (`teal`) inherited from the template.
- Yellow is a light color: Mantine's default `autoContrast` is off, so filled buttons with white
  text would be hard to read. The theme enables `autoContrast` so text on primary surfaces stays legible.
- The logo and favicons still use their previous colors; adjusting them is a separate change.
