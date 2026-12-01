/** Migrations that move existing data, run against data written by the version before them. */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, describe, expect, it } from "vitest";
import { migrationsFolder } from "./migrate.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A database migrated up to (and including) the migration tagged `tag`. */
async function databaseUpTo(tag: string) {
  const dir = mkdtempSync(join(tmpdir(), "cats-migrations-"));
  dirs.push(dir);
  cpSync(migrationsFolder, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const end = journal.entries.findIndex((entry) => entry.tag === tag);
  journal.entries = journal.entries.slice(0, end + 1);
  writeFileSync(journalPath, JSON.stringify(journal));
  const client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: dir });
  return client;
}

describe("0005_ai_integration", () => {
  it("turns description_edited into description_source", async () => {
    const client = await databaseUpTo("0004_drop_links");
    await client.exec(`
      insert into workspaces (id, name) values ('00000000-0000-4000-8000-000000000001', 'W');
      insert into bookmarks (workspace_id, url, normalized_url, title, description, description_edited)
      values
        ('00000000-0000-4000-8000-000000000001', 'https://a', 'https://a', 'A', 'typed', true),
        ('00000000-0000-4000-8000-000000000001', 'https://b', 'https://b', 'B', 'fetched', false),
        ('00000000-0000-4000-8000-000000000001', 'https://c', 'https://c', 'C', null, false);
    `);
    await migrate(drizzle(client), { migrationsFolder });
    const rows = await client.query<{ title: string; description_source: string; ai_status: null }>(
      "select title, description_source, ai_status from bookmarks order by title",
    );
    expect(rows.rows).toEqual([
      { title: "A", description_source: "user", ai_status: null },
      { title: "B", description_source: "page", ai_status: null },
      { title: "C", description_source: "page", ai_status: null },
    ]);
    await client.close();
  });
});
