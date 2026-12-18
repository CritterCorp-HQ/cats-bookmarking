import type { CSSVariablesResolver } from "@mantine/core";
import { themeFor } from "./brand/theme.ts";

// CATS follows the CritterCorp styleguide (ADR 0112): the theme comes from the vendored brand
// code, only the suite accent ("cats", cyan) is chosen here. Don't restyle components locally.
export const theme = themeFor("cats");

// The one local addition: Mantine's "dimmed" text (secondary lines everywhere) is a mid grey that
// does not reach AA contrast on paper. Use ink at 70 %, which does.
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: { "--mantine-color-dimmed": "rgb(0 0 0 / 0.7)" },
  dark: {},
});
