// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseSaveSearch, SavePage } from "./save.tsx";

vi.setConfig({ testTimeout: 20_000 });

const workspaces = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Reading", role: "owner" },
  { id: "22222222-2222-4222-8222-222222222222", name: "Team", role: "viewer" },
];
const posts: { url: string; body: unknown }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (init?.method === "POST") {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    return json({}, 201);
  }
  if (url.endsWith("/api/me")) return json({ user: { name: "A" }, workspaces });
  return json([]);
});

beforeEach(() => {
  posts.length = 0;
  localStorage.clear();
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubGlobal("close", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSave(search: Record<string, unknown>) {
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient()}>
        <SavePage search={parseSaveSearch(search)} />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe("parseSaveSearch", () => {
  it("keeps text, cuts it to the limits and drops everything else", () => {
    expect(
      parseSaveSearch({ url: "https://a.test", title: "T".repeat(500), note: 5 }).title,
    ).toHaveLength(300);
    expect(parseSaveSearch({ url: ["x"], title: " ", note: 5 })).toEqual({});
  });
});

describe("save popup", () => {
  it("prefills the page, saves into a collection one may write to and confirms", async () => {
    const user = userEvent.setup();
    renderSave({ url: "https://example.com/a", title: "Example", note: "quote" });
    const address = await screen.findByLabelText(/^Adresse/);
    expect((address as HTMLInputElement).value).toBe("https://example.com/a");
    expect((screen.getByLabelText(/^Titel/) as HTMLInputElement).value).toBe("Example");
    await user.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Gespeichert")).toBeTruthy();
    expect(posts).toEqual([
      {
        url: `/api/workspaces/${workspaces[0]?.id}/bookmarks`,
        body: { url: "https://example.com/a", title: "Example", note: "quote", tags: [] },
      },
    ]);
    expect(localStorage.getItem("app.lastWorkspace")).toBe(workspaces[0]?.id);
  });
});
