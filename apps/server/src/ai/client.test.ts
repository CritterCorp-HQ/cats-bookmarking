import { expect, it, vi } from "vitest";
import { AiError, chatCompletion } from "./client.ts";

const complete = (response: Response) =>
  chatCompletion({
    endpoint: { baseUrl: "https://example.org", model: "test", apiKey: null },
    messages: [],
    resolve: async () => ["93.184.216.34"],
    fetch: async () => response,
  });

it.each([
  [200, 1024 * 1024, "the response is too large"],
  [502, 4096, "502"],
] as const)(
  "cancels HTTP %i at the byte limit without Content-Length",
  async (status, limit, message) => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(limit / 2);
    let remaining = 3;
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      controller.enqueue(chunk);
      if (--remaining === 0) controller.close();
    });
    const stream = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const result = complete(new Response(stream, { status }));
    await expect(result).rejects.toBeInstanceOf(AiError);
    await expect(result).rejects.toThrow(message);
    expect(pull).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledOnce();
  },
);

it("decodes a completion split inside a UTF-8 character", async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ choices: [{ message: { content: "ü" } }] }),
  );
  const split = bytes.indexOf(0xc3) + 1;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  });
  await expect(complete(new Response(stream))).resolves.toBe("ü");
});
