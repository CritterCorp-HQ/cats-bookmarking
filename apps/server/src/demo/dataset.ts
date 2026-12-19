/**
 * The demo data set (docs/development.md#demo-instance). Pure and deterministic: the same `today`
 * gives the same data, and every date is relative to it, so a fresh seed always looks current.
 * `seed.ts` loads it through the API.
 *
 * An app adds its domain data per workspace here (and loads it in `seed.ts`) instead of clicking
 * data together for screenshots or reviews.
 */

export interface DemoBookmark {
  url: string;
  title?: string;
  description?: string;
  note?: string;
  /** Path of category names ("Kochen/Backen"); not set = inbox. Created with the data set. */
  category?: string;
  tags?: string[];
  /** Who saves it: the owner (default) or the partner (an editor of the main collection). */
  by?: "owner" | "partner";
}

export interface DemoWorkspace {
  name: string;
  /** Oldest first: the last one ends up on top of the list. */
  bookmarks: DemoBookmark[];
  /** The AI integration and what earlier runs left behind (ADR 0106). */
  ai?: DemoAi;
}

/**
 * The demo has no model, so the state of earlier runs is written directly: descriptions the AI
 * wrote, open category suggestions and a failed run. Bookmarks are named by their URL.
 */
export interface DemoAi {
  model: string;
  baseUrl: string;
  described: { url: string; description: string }[];
  /** A move to an existing category (path) or a new category (name, optional parent path). */
  suggestions: (
    | { url: string; category: string }
    | { url: string; newName: string; parent?: string }
  )[];
  failed: { url: string; error: string }[];
}

export interface DemoPerson {
  name: string;
  email: string;
  password: string;
}

export interface DemoDataset {
  /** Owner of the instance and of both workspaces. */
  owner: DemoPerson;
  /** Joins the main workspace as an editor (not in single-person mode). */
  partner: DemoPerson;
  /** An open invitation to the main workspace (not in single-person mode). */
  invitation: { email: string; role: "viewer" };
  /** In single-person mode: the owner's only workspace. */
  main: DemoWorkspace;
  /** Not in single-person mode. */
  second: DemoWorkspace;
}

export const DEMO_LOGIN = { email: "demo@example.com", password: "demo-demo-demo" } as const;

// --- Dates ("YYYY-MM-DD", UTC calendar arithmetic) ------------------------------------------

const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const format = (date: Date) => date.toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + days);
  return format(d);
}

const MAIN_BOOKMARKS: DemoBookmark[] = [
  // The oldest ones: enough bookmarks for a second page of the list (24 per page).
  {
    url: "https://docs.docker.com/get-started",
    title: "Docker: Get started",
    tags: ["Linux"],
  },
  {
    url: "https://www.sqlite.org/docs.html",
    title: "SQLite Documentation",
    tags: ["Referenz"],
  },
  {
    url: "https://htmx.org/docs",
    title: "htmx Documentation",
    tags: ["Referenz"],
  },
  {
    url: "https://www.rust-lang.org/learn",
    title: "Learn Rust",
    tags: ["Referenz"],
  },
  {
    url: "https://go.dev/doc",
    title: "Go Documentation",
    tags: ["Referenz"],
  },
  {
    url: "https://developer.mozilla.org/en-US/docs/Web/CSS",
    title: "MDN: CSS",
    tags: ["Referenz"],
  },
  {
    url: "https://www.postgresql.org/docs/current/textsearch.html",
    title: "PostgreSQL: Volltextsuche",
    tags: ["Referenz"],
  },
  {
    url: "https://react.dev/learn",
    title: "React: Learn",
    tags: ["Referenz"],
  },
  {
    url: "https://www.typescriptlang.org/docs",
    title: "TypeScript Documentation",
    tags: ["Referenz"],
  },
  {
    url: "https://nodejs.org/en/learn",
    title: "Node.js Learn",
    tags: ["Referenz"],
  },
  {
    url: "https://wiki.archlinux.org",
    title: "Arch Wiki",
    tags: ["Referenz"],
  },
  {
    url: "https://www.kernel.org",
    title: "The Linux Kernel Archives",
    tags: ["Linux"],
  },
  {
    url: "https://git-scm.com/book",
    title: "Pro Git",
    tags: ["Referenz"],
  },
  {
    url: "https://www.gnu.org/software/bash/manual",
    title: "Bash Reference Manual",
    tags: ["Linux"],
  },
  {
    url: "https://vitejs.dev/guide",
    title: "Vite: Guide",
    tags: ["Referenz"],
  },
  {
    url: "https://www.seriouseats.com/the-food-labs-best-chocolate-chip-cookies",
    title: "The Food Lab's Chocolate Chip Cookies",
    description: "Brown butter, rested dough and a lot of patience.",
    note: "Zum Geburtstag am Wochenende ausprobieren.",
    category: "Kochen/Backen",
    tags: ["Rezept", "Kekse"],
    by: "partner",
  },
  {
    url: "https://developer.mozilla.org/en-US/docs/Web/CSS/grid-template-areas",
    title: "grid-template-areas – CSS | MDN",
    description: "The grid-template-areas CSS property specifies named grid areas.",
    category: "Programmieren",
    tags: ["CSS", "Nachschlagen"],
  },
  { url: "https://www.bahn.de/", title: "Deutsche Bahn", tags: ["Reisen"], by: "partner" },
  {
    url: "https://en.wikipedia.org/wiki/Sourdough",
    title: "Sourdough – Wikipedia",
    description: "Sourdough is a bread made by the fermentation of dough using wild lactobacilli.",
    category: "Kochen/Backen",
    tags: ["Rezept", "Brot"],
  },
  {
    url: "https://www.openstreetmap.org/#map=12/52.5200/13.4050",
    title: "OpenStreetMap",
    description: "Karte für die Radtour am Sonntag.",
    category: "Reisen",
    tags: ["Karte", "Rad"],
  },
  {
    url: "https://www.openstreetmap.org/",
    title: "OpenStreetMap (Startseite)",
    category: "Reisen",
    tags: ["Karte"],
  },
  {
    url: "https://news.ycombinator.com/item?id=1",
    title: "Hacker News: first post",
    note: "Historisch interessant.",
    category: "Programmieren/Geschichte",
    tags: ["Nachschlagen"],
  },
  { url: "https://example.com/blog/post?utm_source=newsletter" },
  { url: "https://example.com/blog/post/" },
  { url: "https://www.spiegel.de/", title: "DER SPIEGEL" },
  {
    url: "https://www.tagesschau.de/",
    title: "tagesschau.de",
    description: "Nachrichten, Hintergründe und Videos.",
    by: "partner",
  },
];

const MAIN_AI: DemoAi = {
  baseUrl: "http://localhost:11434/v1",
  model: "llama3.2",
  described: [
    {
      url: "https://en.wikipedia.org/wiki/Sourdough",
      description:
        "Wikipedia-Artikel über Sauerteigbrot: wie wilde Hefen und Milchsäurebakterien den Teig lockern, Geschichte und Varianten.",
    },
    {
      url: "https://www.spiegel.de/",
      description:
        "Nachrichtenportal des SPIEGEL mit Politik, Wirtschaft, Kultur und Wissenschaft.",
    },
  ],
  suggestions: [
    { url: "https://www.tagesschau.de/", newName: "Nachrichten" },
    { url: "https://www.spiegel.de/", newName: "Nachrichten" },
    { url: "https://news.ycombinator.com/item?id=1", category: "Programmieren" },
  ],
  failed: [
    {
      url: "https://example.com/blog/post/",
      error: "not reachable (connect ECONNREFUSED 127.0.0.1:11434)",
    },
  ],
};

const CLUB_BOOKMARKS: DemoBookmark[] = [
  {
    url: "https://www.dsv.org/",
    title: "Deutscher Segler-Verband",
    description: "Regeln, Termine und Ausbildung.",
  },
  {
    url: "https://www.windfinder.com/forecast/berlin_wannsee",
    title: "Windvorhersage Wannsee",
    note: "Vor jedem Training prüfen.",
  },
  { url: "https://www.sailing.org/", title: "World Sailing" },
];

/** The whole data set for `today`. */
export function demoDataset({ today }: { today: string }): DemoDataset {
  // `today` anchors every date once the app's domain data lands here.
  void today;
  return {
    owner: { name: "Alex", ...DEMO_LOGIN },
    partner: { name: "Sam", email: "sam@example.com", password: DEMO_LOGIN.password },
    invitation: { email: "oma.ilse@example.com", role: "viewer" },
    main: { name: "Lesezeichen", bookmarks: MAIN_BOOKMARKS, ai: MAIN_AI },
    second: { name: "Segelverein", bookmarks: CLUB_BOOKMARKS },
  };
}
