/**
 * The AI integration's pure part (ADR 0106, docs/domain/ai.md): the fixed prompt sent to an
 * OpenAI-compatible model and the strict check of its answer. Nothing here talks to the network.
 *
 * What the model may do: add tags, put an uncategorized link into an existing category, suggest a
 * move or a new category, write the page description. Everything else in its answer is dropped.
 */
import {
  buildCategoryTree,
  type CategoryLike,
  compareNames,
  MAX_TAGS_PER_BOOKMARK,
  moveProblem,
  normalizeCategoryName,
  normalizeTagNames,
  tagKey,
} from "./organization.ts";

/** Characters of page text sent to the model. */
export const AI_PAGE_EXCERPT_LENGTH = 8000;
/** Longest description the AI may write (1–3 sentences). */
export const MAX_AI_DESCRIPTION_LENGTH = 500;
/** The owners' free-text hints appended to the prompt. */
export const MAX_AI_HINTS_LENGTH = 1000;
export const MAX_AI_MODEL_LENGTH = 200;
export const MAX_AI_BASE_URL_LENGTH = 500;
export const MAX_AI_API_KEY_LENGTH = 500;

/** Languages the description can be forced to; `null` means the page's own language. */
export const AI_DESCRIPTION_LANGUAGES = ["de", "en", "fr", "es", "it", "nl"] as const;
export type AiDescriptionLanguage = (typeof AI_DESCRIPTION_LANGUAGES)[number];
const LANGUAGE_NAMES: Record<AiDescriptionLanguage, string> = {
  de: "German",
  en: "English",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  nl: "Dutch",
};

/** Tags one run adds at most: up to 5 in total, but always room for 2 more. */
export const aiTagLimit = (existing: number) => Math.max(5 - existing, 2);

export interface AiFeatures {
  tags: boolean;
  categories: boolean;
  description: boolean;
  /** Off: only tags the collection already has. */
  allowNewTags: boolean;
}

export interface AiInput {
  url: string;
  title: string;
  /** What the page says about itself (meta description), or the current description. */
  description: string | null;
  /** Plain-text excerpt of the page; `null` when the page could not be read. */
  pageText: string | null;
  /** The page metadata fetch succeeded; without it no description is written. */
  pageRead: boolean;
  currentTags: readonly string[];
  currentCategoryId: string | null;
  collectionTags: readonly string[];
  categories: readonly CategoryLike[];
  /** Existing categories not to suggest for this link (dismissed before). */
  dismissedMoves: readonly string[];
  /** New category names not to suggest in this collection (dismissed before). */
  dismissedNames: readonly string[];
  features: AiFeatures;
  /** Language of the description; `null` = the page's language. */
  language: AiDescriptionLanguage | null;
  /** The owners' hints, appended to the fixed prompt. */
  hints: string | null;
}

export interface AiMessage {
  role: "system" | "user";
  content: string;
}

/** What a valid answer does to the link, after every rule was applied. */
export interface AiOutcome {
  /** Tag names to add (the collection's spelling where the tag exists). */
  addTags: string[];
  category:
    | { kind: "assign"; categoryId: string }
    | { kind: "move"; categoryId: string }
    | { kind: "new"; name: string; parentId: string | null }
    | null;
  description: string | null;
}

/** The prompt refers to categories by short ids (`c1`, `c2`, …): models copy them reliably. */
function shortIds(categories: readonly CategoryLike[]) {
  const toShort = new Map<string, string>();
  const toId = new Map<string, string>();
  const paths: { id: string; path: string }[] = [];
  const walk = (nodes: ReturnType<typeof buildCategoryTree<CategoryLike>>, path: string[]) => {
    for (const node of nodes) {
      const short = `c${toShort.size + 1}`;
      toShort.set(node.id, short);
      toId.set(short, node.id);
      const names = [...path, node.name];
      paths.push({ id: short, path: names.join(" / ") });
      walk(node.children, names);
    }
  };
  walk(buildCategoryTree(categories), []);
  return { toShort, toId, paths };
}

function systemPrompt(input: AiInput, describe: boolean): string {
  const { features } = input;
  const shape: string[] = [];
  const rules: string[] = [];
  if (features.tags) {
    shape.push(`  "tags": ["tag", …]`);
    const limit = aiTagLimit(input.currentTags.length);
    rules.push(
      `- "tags": at most ${limit} tags to ADD to the link (never repeat the link's current tags). Strongly prefer the collection's existing tags, spelled exactly as listed.${
        features.allowNewTags
          ? " Only invent a new tag when no existing one fits; keep it short (1–3 words)."
          : " Use ONLY existing tags; return [] if none fits."
      }`,
    );
  }
  if (features.categories) {
    shape.push(`  "category": {"id": "c3"} | {"newName": "Name", "parentId": "c1" | null} | null`);
    rules.push(
      input.currentCategoryId === null
        ? `- "category": the link has no category. Pick the best fitting existing category by its id. If none fits but a new category clearly would, propose one with "newName" (and optionally an existing "parentId"). If nothing fits, return null.`
        : `- "category": the link already is in a category. Return null unless the current category clearly fits worse than another one; only then propose a better existing category by id, or a new one with "newName".`,
      `- Never propose a category listed under "doNotSuggest".`,
    );
  }
  if (describe) {
    shape.push(`  "description": "…" | null`);
    rules.push(
      `- "description": 1–3 factual sentences (at most ${MAX_AI_DESCRIPTION_LENGTH} characters) on what the page is about. No marketing language, no "This page…" filler. Write it in ${
        input.language ? LANGUAGE_NAMES[input.language] : "the language of the page"
      }.`,
    );
  }
  const hints = input.hints?.trim()
    ? `\n\nHints from the collection's owners (follow them as long as they don't contradict the rules above):\n${input.hints.trim()}`
    : "";
  return `You sort saved web links (bookmarks) in a bookmark manager. You get one link with what is known about its page, and the collection's existing tags and categories.

Answer with one JSON object and nothing else, in exactly this shape:
{
${shape.join(",\n")}
}

Rules:
${rules.join("\n")}
- Base everything on the page's content. If too little is known, return empty values.${hints}`;
}

/** The chat messages for one link, and how to read the short category ids back. */
export function buildAiPrompt(input: AiInput): {
  messages: AiMessage[];
  categoryIds: Map<string, string>;
} {
  const { toShort, toId, paths } = shortIds(input.categories);
  const describe = input.features.description && input.pageRead;
  const link: Record<string, unknown> = {
    url: input.url,
    title: input.title,
    pageDescription: input.description,
    ...(input.pageText ? { pageText: input.pageText } : { pageText: null }),
  };
  if (input.features.tags) link.currentTags = [...input.currentTags];
  if (input.features.categories) {
    link.currentCategory = input.currentCategoryId
      ? (toShort.get(input.currentCategoryId) ?? null)
      : null;
  }
  const collection: Record<string, unknown> = {};
  if (input.features.tags) collection.tags = [...input.collectionTags].sort(compareNames);
  if (input.features.categories) {
    collection.categories = paths;
    collection.doNotSuggest = {
      categories: input.dismissedMoves.flatMap((id) => toShort.get(id) ?? []),
      newCategoryNames: [...input.dismissedNames],
    };
  }
  return {
    messages: [
      { role: "system", content: systemPrompt(input, describe) },
      { role: "user", content: JSON.stringify({ link, collection }, null, 1) },
    ],
    categoryIds: toId,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON object from the model's text; a single surrounding code fence is tolerated. */
function parseJsonObject(content: string): Record<string, unknown> | null {
  const unfenced = content
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")
    .trim();
  try {
    const value: unknown = JSON.parse(unfenced);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** At most `max` characters, cut after the last full sentence (or word) that fits. */
export function limitDescription(text: string, max = MAX_AI_DESCRIPTION_LENGTH): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence > max / 3) return cut.slice(0, sentence + 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > 0 ? cut.slice(0, word) : cut.slice(0, max - 1)).replace(/[\s,;:.]+$/, "")}…`;
}

export type AiAnswer = { ok: true; outcome: AiOutcome } | { ok: false; error: string };

/**
 * Checks the model's answer strictly and applies the rules (ADR 0106). A wrong shape is a failed
 * run (`ok: false`, nothing is applied); unknown category ids, dismissed suggestions, tags beyond
 * the limit and fields of switched-off features are dropped.
 */
export function parseAiAnswer(
  content: string,
  input: AiInput,
  categoryIds: ReadonlyMap<string, string>,
): AiAnswer {
  const answer = parseJsonObject(content);
  if (!answer) return { ok: false, error: "the answer is not a JSON object" };
  const { features } = input;

  // Shape first: any wrong type fails the whole run.
  const rawTags = answer.tags;
  if (rawTags !== undefined && rawTags !== null) {
    if (!Array.isArray(rawTags) || !rawTags.every((tag) => typeof tag === "string")) {
      return { ok: false, error: '"tags" is not a list of strings' };
    }
  }
  const rawCategory = answer.category;
  if (rawCategory !== undefined && rawCategory !== null) {
    const valid =
      isRecord(rawCategory) &&
      (typeof rawCategory.id === "string" ||
        (typeof rawCategory.newName === "string" &&
          (rawCategory.parentId === undefined ||
            rawCategory.parentId === null ||
            typeof rawCategory.parentId === "string")));
    if (!valid) return { ok: false, error: '"category" has an unknown shape' };
  }
  const rawDescription = answer.description;
  if (
    rawDescription !== undefined &&
    rawDescription !== null &&
    typeof rawDescription !== "string"
  ) {
    return { ok: false, error: '"description" is not a string' };
  }

  return {
    ok: true,
    outcome: {
      addTags: features.tags ? tagsToAdd((rawTags as string[] | null) ?? [], input) : [],
      category:
        features.categories && isRecord(rawCategory)
          ? categoryOutcome(rawCategory, input, categoryIds)
          : null,
      description:
        features.description && input.pageRead && typeof rawDescription === "string"
          ? limitDescription(rawDescription) || null
          : null,
    },
  };
}

function tagsToAdd(names: readonly string[], input: AiInput): string[] {
  const existing = new Map(input.collectionTags.map((name) => [tagKey(name), name]));
  const current = new Set(input.currentTags.map(tagKey));
  const room = Math.min(
    aiTagLimit(input.currentTags.length),
    MAX_TAGS_PER_BOOKMARK - input.currentTags.length,
  );
  const result: string[] = [];
  for (const name of normalizeTagNames(names)) {
    if (result.length >= room) break;
    const key = tagKey(name);
    if (current.has(key)) continue;
    const known = existing.get(key);
    if (!known && !input.features.allowNewTags) continue;
    result.push(known ?? name);
  }
  return result;
}

function categoryOutcome(
  raw: Record<string, unknown>,
  input: AiInput,
  categoryIds: ReadonlyMap<string, string>,
): AiOutcome["category"] {
  const existing = (id: string | undefined): AiOutcome["category"] => {
    if (!id || id === input.currentCategoryId || input.dismissedMoves.includes(id)) return null;
    return input.currentCategoryId === null
      ? { kind: "assign", categoryId: id }
      : { kind: "move", categoryId: id };
  };
  if (typeof raw.id === "string") return existing(categoryIds.get(raw.id.trim()));

  const name = normalizeCategoryName(String(raw.newName));
  if (!name) return null;
  if (input.dismissedNames.some((dismissed) => compareNames(dismissed, name) === 0)) return null;
  const parentId =
    typeof raw.parentId === "string" ? (categoryIds.get(raw.parentId.trim()) ?? null) : null;
  // A "new" category that exists already is that category.
  const same = input.categories.find(
    (c) => c.parentId === parentId && compareNames(c.name, name) === 0,
  );
  if (same) return existing(same.id);
  if (moveProblem(input.categories, null, parentId)) return null;
  return { kind: "new", name, parentId };
}
