// Copied from CritterCorp-HQ/styleguide at commit 7693731 (src/tokens.ts), AGPL-3.0-or-later.
// Replace with the brand package once it is published; don't edit locally except to sync.
export const palette = {
  paper: "#FEF6EA",
  ink: "#000000",
  manager: "#FB7A15",
  leeroy: "#FDDB02",
  budget: "#19F678",
  cats: "#33FBFD",
  hampster: "#FC71A8",
  orly: "#B2B6BB",
} as const;
export const values = {
  "color-background": "var(--cc-paper)",
  "color-text": "var(--cc-ink)",
  "color-accent": "var(--cc-ink)",
  rule: "2px solid var(--cc-ink)",
  "radius-card": "0.875rem",
  "tile-name": "clamp(1.25rem, 3vw, 2.5rem)",
  "bubble-border": "0.1875rem solid var(--cc-ink)",
  "manager-width": "10rem",
  "bubble-width": "13rem",
  "hero-size": "clamp(2.75rem, 15.65cqi, 5rem)",
  "radius-pill": "100rem",
  "font-family-body": "Inter, system-ui, sans-serif",
  "font-family-heading": '"Inter Tight", "Arial Black", system-ui, sans-serif',
  "font-size-sm": "0.9375rem",
  "font-size-md": "1.125rem",
  "font-size-lg": "1.5rem",
  "font-size-xl": "clamp(2.75rem, 1.75rem + 4vw, 5rem)",
  "font-size-section": "2.75rem",
  "font-size-mark": "clamp(2rem, 4vw, 3rem)",
  "line-height-body": "1.5",
  "line-height-heading": "calc(46 / 44)",
  "line-height-hero": "0.98",
  "tracking-heading": "-0.04em",
  "weight-heading": "900",
  "weight-medium": "500",
  "space-xs": "0.25rem",
  "space-sm": "0.5rem",
  "space-md": "1rem",
  "art-gap": "1.5rem",
  "space-lg": "2rem",
  "space-xl": "4rem",
  "content-width": "82.5rem",
  "reading-width": "44rem",
  gutter: "var(--cc-space-lg)",
  shadow: "var(--cc-space-xs) var(--cc-space-xs) var(--cc-ink)",
  duration: "160ms",
} as const;
export const layout = { breakpoint: 760, columns: 12, copy: 5, art: 7, mobile: "1.25rem" };
export const roles = {
  success: "#009342",
  warning: "#C89200",
  danger: "#F22B31",
  info: "#3984FF",
};
function member<T extends keyof typeof palette>(
  slug: T,
  name: string,
  animal: string,
  product: string,
) {
  return { slug, name, animal, product, accent: palette[slug] };
}
export const apps = [
  member("leeroy", "Leeroy", "Chicken", "Tasks"),
  member("budget", "Budget Budget", "Badger", "Envelope budgeting"),
  member("cats", "CATS", "Cat", "Bookmarks"),
  member("hampster", "Hampster", "Hamster", "Media collection"),
  member("orly", "Orly", "Owl", "Daily newspaper"),
] as const;
export const cast = [
  member("manager", "Management", "Squirrel", "Office management"),
  ...apps,
] as const;
export const css = `:root{${Object.entries({ ...palette, ...values, ...roles })
  .map(([k, v]) => `--cc-${k}:${v};`)
  .join("")}}
@media(width < ${layout.breakpoint}px){:root{--cc-gutter:${layout.mobile}}}
@media(prefers-reduced-motion: reduce){:root{--cc-duration:0ms}}`;
export function rgb(hex: string) {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
}
function luminance(hex: string) {
  return rgb(hex).reduce((sum, n, i) => {
    const c = n / 255;
    return (
      sum +
      ([0.2126, 0.7152, 0.0722][i] ?? 0) * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    );
  }, 0.05);
}
export function contrast(a: string, b: string) {
  const ratio = luminance(a) / luminance(b);
  return Math.max(ratio, 1 / ratio).toFixed(2);
}
export const pigments = {
  manager: ["#FE6F15", "#FEF0D9"],
  leeroy: ["#FD3824", "#FED404"],
  budget: ["#02B846", "#FFFBEE"],
  cats: ["#FC3132", "#030203"],
  hampster: ["#FE9C1E", "#FEEFD6"],
  orly: ["#FEE407", "#FEF8F1"],
};
