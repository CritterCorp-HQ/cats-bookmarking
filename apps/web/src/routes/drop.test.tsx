// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropForm } from "./drop.tsx";

vi.setConfig({ testTimeout: 20_000 });

let status = 202;
let alive = true;
const posts: { url: string; credentials: RequestCredentials | undefined; body: unknown }[] = [];
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === "POST") {
    posts.push({
      url: String(input),
      credentials: init.credentials,
      body: JSON.parse(String(init.body)),
    });
    return new Response(JSON.stringify({}), { status });
  }
  return new Response(JSON.stringify({}), { status: alive ? 200 : 404 });
});

beforeEach(() => {
  status = 202;
  alive = true;
  posts.length = 0;
  vi.stubGlobal("fetch", fakeFetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDrop() {
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient()}>
        <DropForm token="secret-token" />
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe("drop page", () => {
  it("sends the link without credentials and confirms", async () => {
    const user = userEvent.setup();
    renderDrop();
    await user.type(await screen.findByLabelText(/^Adresse/), "https://example.com/a");
    await user.click(screen.getByRole("button", { name: "Ablegen" }));
    expect(await screen.findByText("Danke, der Link wurde abgelegt.")).toBeTruthy();
    expect(posts).toEqual([
      {
        url: "/api/drop/secret-token",
        credentials: "omit",
        body: { url: "https://example.com/a" },
      },
    ]);
  });

  it("says when the minute is not over", async () => {
    status = 429;
    const user = userEvent.setup();
    renderDrop();
    await user.type(await screen.findByLabelText(/^Adresse/), "https://example.com/a");
    await user.click(screen.getByRole("button", { name: "Ablegen" }));
    await waitFor(() => expect(screen.getByText(/eine Minute/)).toBeTruthy());
  });

  it("shows a dead link instead of the form", async () => {
    alive = false;
    renderDrop();
    expect(await screen.findByText("Link ungültig")).toBeTruthy();
    expect(screen.queryByLabelText(/^Adresse/)).toBeNull();
  });
});
