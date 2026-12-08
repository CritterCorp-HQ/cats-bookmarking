import { describe, expect, it } from "vitest";
import { isEmptySearch, parseSearch, searchWords } from "./search.ts";

describe("parseSearch", () => {
  it("splits words, #tags and site: operators", () => {
    expect(parseSearch("Rust  #Dev site:www.Example.com guide")).toEqual({
      terms: ["rust", "guide"],
      tags: ["dev"],
      sites: ["example.com"],
    });
  });

  it("reads quoted tags and phrases", () => {
    expect(parseSearch('#"to read" "big cats"')).toEqual({
      terms: ["big", "cats"],
      tags: ["to read"],
      sites: [],
    });
  });

  it("takes a site given as an address", () => {
    expect(parseSearch("site:https://blog.example.org/post").sites).toEqual(["blog.example.org"]);
  });

  it("ignores a half-typed operator and repeats", () => {
    expect(isEmptySearch(parseSearch("#"))).toBe(true);
    expect(isEmptySearch(parseSearch("site:"))).toBe(true);
    expect(isEmptySearch(parseSearch("   "))).toBe(true);
    expect(parseSearch("a a #x #X")).toEqual({ terms: ["a"], tags: ["x"], sites: [] });
  });

  it("limits what it takes", () => {
    const many = Array.from({ length: 30 }, (_, i) => `w${i}`).join(" ");
    expect(parseSearch(many).terms).toHaveLength(10);
  });
});

describe("searchWords", () => {
  it("keeps letters and digits only", () => {
    expect(searchWords("example.com/größe_2")).toEqual(["example", "com", "größe", "2"]);
    expect(searchWords("a' & !|(:*")).toEqual(["a"]);
  });
});
