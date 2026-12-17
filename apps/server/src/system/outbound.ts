import { Hono } from "hono";
import { z } from "zod";
import type { Database } from "../db/client.ts";
import { outboundPolicy } from "../db/schema.ts";
import { validEntry } from "../lib/address.ts";
import { jsonBody } from "../lib/validate.ts";

export async function allowedEntries(db: Database) {
  return (await db.select().from(outboundPolicy))[0]?.entries ?? [];
}

export function outboundRoutes(db: Database) {
  return new Hono()
    .get("/", async (c) => c.json({ entries: await allowedEntries(db) }))
    .put(
      "/",
      jsonBody(
        z.object({ entries: z.array(z.string().trim().max(253).refine(validEntry)).max(256) }),
      ),
      async (c) => {
        const entries = [...new Set(c.req.valid("json").entries.map((s) => s.toLowerCase()))];
        await db
          .insert(outboundPolicy)
          .values({ id: "instance", entries })
          .onConflictDoUpdate({ target: outboundPolicy.id, set: { entries } });
        return c.json({ entries });
      },
    );
}
