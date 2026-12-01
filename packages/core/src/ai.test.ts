import { describe, expect, it } from "vitest";
import { type AiInput, aiTagLimit, buildAiPrompt, limitDescription, parseAiAnswer } from "./ai.ts";

const categories = [
  { id: "id-cook", parentId: null, name: "Kochen" },
  { id: "id-bake", parentId: "id-cook", name: "Backen" },
  { id: "id-travel", parentId: null, name: "Reisen" },
];

function input(overrides: Partial<AiInput> = {}): AiInput {
  return {
    url: "https://e.com/bread",
    title: "Bread",
    description: "How to bake bread",
    pageText: "Flour, water, salt.",
    pageRead: true,
    currentTags: [],
    currentCategoryId: null,
    collectionTags: ["Rezept", "vegan"],
    categories,
    dismissedMoves: [],
    dismissedNames: [],
    features: { tags: true, categories: true, description: true, allowNewTags: true },
    language: null,
    hints: null,
    ...overrides,
  };
}

/** Prompt and answer in one step, the way the server uses them. */
function answer(content: unknown, overrides: Partial<AiInput> = {}) {
  const i = input(overrides);
  const { categoryIds } = buildAiPrompt(i);
  return parseAiAnswer(
    typeof content === "string" ? content : JSON.stringify(content),
    i,
    categoryIds,
  );
}

describe("buildAiPrompt", () => {
  it("sends the link, the collection's tags and categories with short ids", () => {
    const { messages, categoryIds } = buildAiPrompt(
      input({
        currentCategoryId: "id-bake",
        dismissedMoves: ["id-travel"],
        dismissedNames: ["Brot"],
      }),
    );
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    const user = JSON.parse(messages[1]?.content ?? "");
    expect(user.link).toMatchObject({
      url: "https://e.com/bread",
      title: "Bread",
      pageDescription: "How to bake bread",
      pageText: "Flour, water, salt.",
      currentCategory: "c2",
    });
    expect(user.collection).toEqual({
      tags: ["Rezept", "vegan"],
      categories: [
        { id: "c1", path: "Kochen" },
        { id: "c2", path: "Kochen / Backen" },
        { id: "c3", path: "Reisen" },
      ],
      doNotSuggest: { categories: ["c3"], newCategoryNames: ["Brot"] },
    });
    expect([...categoryIds]).toEqual([
      ["c1", "id-cook"],
      ["c2", "id-bake"],
      ["c3", "id-travel"],
    ]);
  });

  it("asks only for what is switched on, and appends the owners' hints", () => {
    const { messages } = buildAiPrompt(
      input({
        features: { tags: true, categories: false, description: false, allowNewTags: false },
        hints: "Tags auf Deutsch, Einzahl",
      }),
    );
    const system = messages[0]?.content ?? "";
    expect(system).toContain('"tags"');
    expect(system).not.toContain('"category"');
    expect(system).not.toContain('"description"');
    expect(system).toContain("Use ONLY existing tags");
    expect(system).toMatch(/Hints from the collection's owners[\s\S]*Tags auf Deutsch, Einzahl$/);
    expect(JSON.parse(messages[1]?.content ?? "").collection.categories).toBeUndefined();
  });

  it("asks for no description when the page could not be read", () => {
    const { messages } = buildAiPrompt(input({ pageRead: false, pageText: null }));
    expect(messages[0]?.content).not.toContain('"description"');
  });

  it("names the description language when one is set", () => {
    expect(buildAiPrompt(input({ language: "de" })).messages[0]?.content).toContain("in German");
    expect(buildAiPrompt(input()).messages[0]?.content).toContain("language of the page");
  });
});

describe("parseAiAnswer", () => {
  it("takes tags, an existing category and the description", () => {
    expect(
      answer({ tags: ["rezept", "Brot"], category: { id: "c2" }, description: " Bread. " }),
    ).toEqual({
      ok: true,
      outcome: {
        addTags: ["Rezept", "Brot"],
        category: { kind: "assign", categoryId: "id-bake" },
        description: "Bread.",
      },
    });
  });

  it("fails on anything that isn't the agreed shape, so nothing is applied", () => {
    for (const bad of [
      "not json",
      "[1,2]",
      { tags: "a, b" },
      { tags: [1] },
      { category: "c1" },
      { category: { name: "x" } },
      { category: { newName: "x", parentId: 3 } },
      { description: 42 },
    ]) {
      expect(answer(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("accepts an answer in a code fence and treats missing fields as empty", () => {
    expect(answer('```json\n{"tags": ["vegan"]}\n```')).toEqual({
      ok: true,
      outcome: { addTags: ["vegan"], category: null, description: null },
    });
  });

  it("adds at most max(5 − existing, 2) new tags and never repeats the link's tags", () => {
    const many = { tags: ["a", "b", "c", "d", "e", "f", "g"] };
    expect(answer(many).ok && answer(many)).toMatchObject({
      outcome: { addTags: ["a", "b", "c", "d", "e"] },
    });
    const withFour = answer({ tags: ["x", "A", "y", "z"] }, { currentTags: ["a", "b", "c", "d"] });
    expect(withFour).toMatchObject({ outcome: { addTags: ["x", "y"] } });
    expect(aiTagLimit(0)).toBe(5);
    expect(aiTagLimit(4)).toBe(2);
    expect(aiTagLimit(9)).toBe(2);
  });

  it("respects the 30 tags per bookmark", () => {
    const full = Array.from({ length: 29 }, (_, i) => `t${i}`);
    expect(answer({ tags: ["x", "y"] }, { currentTags: full })).toMatchObject({
      outcome: { addTags: ["x"] },
    });
  });

  it("keeps only existing tags when new ones are not allowed", () => {
    const features = { tags: true, categories: true, description: true, allowNewTags: false };
    expect(answer({ tags: ["new", "VEGAN"] }, { features })).toMatchObject({
      outcome: { addTags: ["vegan"] },
    });
  });

  it("normalizes tag names", () => {
    expect(answer({ tags: ["  two  words ", "a,b", ""] })).toMatchObject({
      outcome: { addTags: ["two words", "a b"] },
    });
  });

  it("drops unknown category ids", () => {
    expect(answer({ category: { id: "c99" } })).toMatchObject({ outcome: { category: null } });
    expect(answer({ category: { id: "id-cook" } })).toMatchObject({ outcome: { category: null } });
  });

  it("only suggests a move for a link that has a category", () => {
    expect(answer({ category: { id: "c3" } }, { currentCategoryId: "id-bake" })).toMatchObject({
      outcome: { category: { kind: "move", categoryId: "id-travel" } },
    });
    expect(answer({ category: { id: "c2" } }, { currentCategoryId: "id-bake" })).toMatchObject({
      outcome: { category: null },
    });
  });

  it("suggests a new category, with a known parent or at the top", () => {
    expect(answer({ category: { newName: " Brot ", parentId: "c1" } })).toMatchObject({
      outcome: { category: { kind: "new", name: "Brot", parentId: "id-cook" } },
    });
    expect(answer({ category: { newName: "Brot", parentId: "c42" } })).toMatchObject({
      outcome: { category: { kind: "new", name: "Brot", parentId: null } },
    });
  });

  it("treats a 'new' category that exists as that category", () => {
    expect(answer({ category: { newName: "backen", parentId: "c1" } })).toMatchObject({
      outcome: { category: { kind: "assign", categoryId: "id-bake" } },
    });
  });

  it("drops dismissed suggestions", () => {
    expect(
      answer(
        { category: { id: "c3" } },
        { currentCategoryId: "id-bake", dismissedMoves: ["id-travel"] },
      ),
    ).toMatchObject({ outcome: { category: null } });
    expect(answer({ category: { newName: "BROT" } }, { dismissedNames: ["Brot"] })).toMatchObject({
      outcome: { category: null },
    });
  });

  it("drops a new category that would be nested too deep", () => {
    const deep = [
      { id: "1", parentId: null, name: "a" },
      { id: "2", parentId: "1", name: "b" },
      { id: "3", parentId: "2", name: "c" },
      { id: "4", parentId: "3", name: "d" },
      { id: "5", parentId: "4", name: "e" },
    ];
    expect(
      answer({ category: { newName: "f", parentId: "c5" } }, { categories: deep }),
    ).toMatchObject({
      outcome: { category: null },
    });
  });

  it("writes no description when the page was not read or the switch is off", () => {
    expect(answer({ description: "x" }, { pageRead: false })).toMatchObject({
      outcome: { description: null },
    });
    const features = { tags: true, categories: false, description: false, allowNewTags: true };
    expect(answer({ description: "x", category: { id: "c1" } }, { features })).toMatchObject({
      outcome: { description: null, category: null },
    });
  });

  it("limits the description to 500 characters", () => {
    const long = `${"Sentence one is here. ".repeat(30)}`;
    const result = answer({ description: long });
    const description = result.ok ? (result.outcome.description ?? "") : "";
    expect(description.length).toBeLessThanOrEqual(500);
    expect(description.endsWith(".")).toBe(true);
  });
});

describe("limitDescription", () => {
  it("cuts after a sentence, else after a word", () => {
    expect(limitDescription("First sentence. Second one here.", 20)).toBe("First sentence.");
    expect(limitDescription("alpha beta gamma delta", 15)).toBe("alpha beta…");
    expect(limitDescription("  short   text ", 50)).toBe("short text");
  });
});
