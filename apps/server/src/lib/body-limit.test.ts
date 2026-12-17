import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestApp, createTestDatabase } from "../test/harness.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());

const limit = 128 * 1024;
for (const path of ["/api/invitations/unknown/sign-up", "/api/auth/sign-in/email"]) {
  it(`rejects oversized Content-Length before CSRF on ${path}`, async () => {
    const { app } = createTestApp(database.db);
    const res = await app.request(path, {
      method: "POST",
      headers: { "content-length": String(limit + 1), origin: "https://other.example" },
      body: "x".repeat(limit + 1),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });

  it(`stops reading oversized chunked bodies on ${path}`, async () => {
    const { app } = createTestApp(database.db);
    let reads = 0;
    const body = new ReadableStream(
      {
        pull(controller) {
          if (++reads > 2) throw new Error("read past the limit");
          controller.enqueue(new Uint8Array(reads === 1 ? limit : 1));
        },
      },
      { highWaterMark: 0 },
    );
    const init: RequestInit = {
      method: "POST",
      headers: { "transfer-encoding": "chunked", "content-type": "application/json" },
      body,
      duplex: "half",
    };
    const res = await app.request(path, init);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    expect(reads).toBe(2);
  });
}
