// Copied from CritterCorp-HQ/styleguide at commit 7693731 (src/theme.ts), AGPL-3.0-or-later.
// Replace with the brand package once it is published; don't edit locally except to sync.
import {
  Alert,
  Badge,
  createTheme,
  Input,
  type MantineColorsTuple,
  Notification,
} from "@mantine/core";
import classes from "./theme.module.css";
import { type apps, palette, rgb, roles, values as v } from "./tokens.ts";

const { ink, paper } = palette;
function shades(hex: string): MantineColorsTuple {
  return Array.from({ length: 10 }, (_, i) =>
    i === 6
      ? hex
      : `rgb(${rgb(hex)
          .map((n) => Math.round(i < 6 ? 255 - ((255 - n) * (i + 1)) / 7 : (n * (10 - i)) / 4))
          .join(",")})`,
  ) as unknown as MantineColorsTuple;
}
const border = v.rule.replace("var(--cc-ink)", ink);
const panel = { border, background: paper, color: ink, borderRadius: v["radius-card"] };
const surface = { styles: { root: panel } };
function statusFill(color?: string) {
  return color && Object.hasOwn(roles, color) ? roles[color as keyof typeof roles] : undefined;
}
const statusScales = Object.fromEntries(
  Object.entries(roles).map(([name, value]) => [name, shades(value)]),
);
export function themeFor(slug: (typeof apps)[number]["slug"]) {
  const accent = palette[slug];
  return createTheme({
    fontFamily: v["font-family-body"],
    headings: { fontFamily: v["font-family-heading"], fontWeight: v["weight-heading"] },
    black: ink,
    white: paper,
    primaryColor: "ink",
    primaryShade: 6,
    respectReducedMotion: true,
    colors: { ...statusScales, ink: shades(ink), highlight: shades(accent) },
    other: { accent },
    defaultRadius: v["radius-card"],
    variantColorResolver: ({ variant, color }) => {
      const fill = statusFill(color);
      if (fill) return { background: fill, hover: fill, color: ink, border };

      const primary = variant === "filled";
      const flat = variant === "light" || variant === "gradient";
      return {
        background: primary
          ? ink
          : flat
            ? accent
            : ["transparent", "subtle"].includes(variant)
              ? "transparent"
              : paper,
        hover: primary ? ink : accent,
        color: primary ? paper : ink,
        border,
      };
    },
    components: {
      Button: {
        classNames: { root: classes.button },
        defaultProps: { radius: v["radius-pill"] },
        styles: {
          root: {
            "--house-disabled": palette.orly,
            fontFamily: v["font-family-heading"],
            fontWeight: 900,
          },
        },
      },
      Paper: surface,
      Card: {
        styles: {
          root: {
            ...panel,
            boxShadow: v.shadow
              .replaceAll("var(--cc-space-xs)", v["space-xs"])
              .replace("var(--cc-ink)", ink),
          },
        },
      },
      Input: Input.extend({
        classNames: { input: classes.input },
        styles: (_, { error }) => ({
          input: {
            "--house-rule": border,
            border,
            backgroundColor: error ? roles.danger : paper,
            color: ink,
          },
        }),
      }),
      InputWrapper: { styles: { error: { color: ink, fontWeight: 500 } } },
      Checkbox: { styles: { input: { border } } },
      Radio: { styles: { radio: { border } } },
      Switch: { styles: { track: { border } } },
      Badge: Badge.extend({
        styles: (_, { color }) => ({
          root: { background: statusFill(color) ?? accent, color: ink, border },
        }),
      }),
      Alert: Alert.extend({
        defaultProps: { color: "info" },
        styles: (_, { color }) => ({
          root: { ...panel, background: statusFill(color) ?? roles.info },
          title: { color: ink },
          message: { color: ink },
          icon: { color: ink },
          closeButton: { color: ink },
        }),
      }),
      Notification: Notification.extend({
        defaultProps: { color: "info" },
        styles: (_, { color }) => ({
          root: { ...panel, background: statusFill(color) ?? roles.info },
          title: { color: ink },
          description: { color: ink },
          icon: { background: "transparent", color: ink },
          closeButton: { color: ink },
        }),
      }),
      SegmentedControl: {
        styles: { root: panel, indicator: { background: accent, border }, label: { color: ink } },
      },
      Modal: { styles: { content: panel, header: { background: paper } } },
      Menu: { styles: { dropdown: panel } },
      Pagination: { styles: { control: { border } } },
      Tabs: { defaultProps: { color: ink } },
    },
  });
}
export const theme = themeFor("leeroy");
