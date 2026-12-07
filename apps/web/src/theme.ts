import { createTheme } from "@mantine/core";

// Yellow is the primary color of CATS and part of the suite-wide color assignment (ADR 0107):
// every app of the software suite has its own, fixed primary color. Do not change it per app.
export const theme = createTheme({
  primaryColor: "yellow",
  autoContrast: true,
  defaultRadius: "md",
  fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
});
