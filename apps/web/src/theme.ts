import { type CSSVariablesResolver, mergeThemeOverrides } from "@mantine/core";
import { themeFor } from "./brand/theme.ts";
import classes from "./theme.module.css";

// Local additions to the vendored suite theme (ADR 0112). Keep upstream status
// colours and input focus styles intact. The neutral ramp mixes paper toward ink.
const ink = "var(--cc-ink)";
const paper = "var(--cc-paper)";
const border = "var(--cc-rule)";
const panel = { background: paper, color: ink, border, borderRadius: "var(--cc-radius-card)" };
const floating = {
  classNames: { dropdown: classes.popup },
  styles: { dropdown: { ...panel, boxShadow: "var(--cc-shadow)" } },
};
const hover = { classNames: { root: classes.hover } };
export const theme = mergeThemeOverrides(themeFor("cats"), {
  colors: {
    gray: [
      "#f9f1e5",
      "#f2eade",
      "#e7dfd4",
      "#d8d1c6",
      "#c0bab1",
      "#928e87",
      "#746f69",
      "#524f4b",
      "#353330",
      "#201f1d",
    ],
  },
  components: {
    // Input selections, status labels and binary controls.
    Input: { classNames: { wrapper: classes.field } },
    Pill: {
      styles: { root: { ...panel, borderRadius: "var(--cc-radius-pill)", fontWeight: 500 } },
    },
    Badge: { defaultProps: { size: "sm" }, classNames: { root: classes.badge } },
    Switch: { classNames: { track: classes.track, thumb: classes.thumb } },
    Chip: { classNames: { label: classes.chip } },
    // Mantine forwards the underlying Popover and Combobox styles to composite inputs.
    Popover: floating,
    Menu: { ...floating, classNames: { ...floating.classNames, item: classes.option } },
    HoverCard: floating,
    Combobox: floating,
    Modal: {
      defaultProps: { yOffset: 24 },
      styles: {
        inner: { paddingBlock: 24 },
        content: { maxHeight: "calc(100dvh - 48px)", overflowY: "auto" },
      },
    },
    // Shared structural rules and interactive states.
    Divider: { defaultProps: { color: ink, size: 2 } },
    Tabs: { classNames: { list: classes.tabs, tab: classes.hover } },
    CloseButton: hover,
    ActionIcon: hover,
    NavLink: hover,
    Code: { styles: { root: { background: "var(--mantine-color-gray-1)", color: ink } } },
    Kbd: { styles: { root: { background: paper, color: ink, border } } },
    Table: { styles: { table: { fontVariantNumeric: "tabular-nums" } } },
  },
});

// AA contrast for secondary text and placeholders, including nested inputs.
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-dimmed": "rgb(0 0 0 / 0.7)",
    "--mantine-color-placeholder": "rgb(0 0 0 / 0.65)",
    "--mantine-color-default-border": ink,
    "--mantine-color-default-hover": "var(--cc-cats)",
  },
  dark: {},
});
