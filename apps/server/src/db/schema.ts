/**
 * Database schema. Conventions (see docs/platform.md#conventions):
 * - Everything a user can see belongs to exactly one workspace.
 * - Platform tables (users, auth, workspaces, invitations) come first, domain tables after them.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

const id = () => uuid().primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// --- Users & sharing ---------------------------------------------------------

/** `owner` administers the whole installation (system page, updates); there is exactly one. */
export const instanceRole = pgEnum("instance_role", ["owner", "member"]);

/**
 * Matches better-auth's core `user` model (ADR 0007) plus `instanceRole`. The first
 * account created on a fresh installation becomes the instance owner; the partial
 * unique index makes "exactly one owner" race-safe at the database level.
 */
export const users = pgTable(
  "users",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    instanceRole: instanceRole().notNull().default("member"),
    /** better-auth's two-factor plugin (ADR 0021): true once a TOTP secret was verified. */
    twoFactorEnabled: boolean().notNull().default(false),
    /**
     * Set when the instance owner disabled the account (ADR 0024): no sign-in, no valid session.
     * Reversible; the data stays. `null` = active.
     */
    disabledAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_one_instance_owner")
      .on(t.instanceRole)
      .where(sql`${t.instanceRole} = 'owner'`),
  ],
);

// better-auth's session, account (login methods, incl. the password hash) and verification tables.
export const sessions = pgTable(
  "sessions",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

/** Login methods of a user (better-auth calls this "account"; ours are money accounts). */
export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The user's id at the provider; for email + password this is the user id itself. */
    accountId: text().notNull(),
    /** `credential` for email + password, later the OIDC provider's id. */
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    /** scrypt hash, never the password. */
    password: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.identifier)],
);

/**
 * TOTP secret and backup codes of a user (better-auth `twoFactor` plugin, ADR 0021). Both are
 * stored encrypted with `APP_SECRET`. A row with `verified = false` is a setup in progress; sign-in
 * only asks for the second factor once the user's `two_factor_enabled` is true.
 */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    verified: boolean().notNull().default(true),
    failedVerificationCount: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId)],
);

/**
 * Wrong-password counter per account (ADR 0023), keyed by the lower-cased sign-in email — also
 * for emails without an account, so unknown and known emails behave the same. Not a foreign key
 * for that reason. Rows are removed on a successful sign-in.
 */
export const signInAttempts = pgTable("sign_in_attempts", {
  email: text().primaryKey(),
  failures: integer().notNull().default(0),
  lockedUntil: timestamp({ withTimezone: true }),
  updatedAt: updatedAt(),
});

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const memberRole = pgEnum("member_role", ["owner", "editor", "viewer"]);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRole().notNull().default("editor"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

/** One-time link that lets a person join a workspace (and sign up, once the instance is closed). */
export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: memberRole().notNull(),
    /** If set, only this address (case-insensitive) can accept. */
    email: text(),
    /** SHA-256 of the token in the link; the token itself is never stored. */
    tokenHash: text().notNull().unique(),
    createdBy: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedBy: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId)],
);

// --- Domain ------------------------------------------------------------------
//
// The app's own tables go here; each one belongs to a workspace (`workspaceId`, cascade).

/**
 * A folder for bookmarks (docs/domain/organization.md). Nested through `parentId`; deleting one
 * deletes the ones below it, the bookmarks in them go back to the inbox (ADR 0105). The parent is
 * checked to be in the same workspace by the routes.
 */
export const categories = pgTable(
  "categories",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    parentId: uuid().references((): AnyPgColumn => categories.id, { onDelete: "cascade" }),
    name: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.workspaceId, t.parentId)],
);

/** A label, unique per workspace regardless of case (docs/domain/organization.md). */
export const tags = pgTable(
  "tags",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("tags_workspace_id_name_key").on(t.workspaceId, sql`lower(${t.name})`)],
);

/**
 * A saved link (docs/domain/bookmarks.md). `url` is kept as entered; `normalizedUrl` only serves
 * to find duplicates (ADR 0103), which are allowed. `createdBy` is cleared when the person is
 * deleted, the bookmark stays.
 */
export const bookmarks = pgTable(
  "bookmarks",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    url: text().notNull(),
    normalizedUrl: text().notNull(),
    title: text().notNull(),
    description: text(),
    note: text(),
    /** A person set the title: the page fetch (ADR 0104) never overwrites it. */
    titleEdited: boolean().notNull().default(false),
    /**
     * Who wrote the description (ADR 0106): the page fetch (`page`), the AI integration (`ai`) or
     * a person (`user`). The page fetch only fills a `page` description.
     */
    descriptionSource: text().$type<"page" | "ai" | "user">().notNull().default("page"),
    /** Hotlinked from the page (ADR 0104). */
    faviconUrl: text(),
    imageUrl: text(),
    /** Page metadata fetch: `pending` until it ran, then `done` or `failed`. */
    metadataStatus: text().$type<"pending" | "done" | "failed">().notNull().default("pending"),
    metadataFetchedAt: timestamp({ withTimezone: true }),
    /**
     * AI run (ADR 0106): `null` = none asked for, `pending` (runs after the metadata fetch), then
     * `done` or `failed` (with `aiError`). `aiTrigger` says whether it was asked for by a person
     * (`manual`) or by saving (`auto`); the two differ in what they may overwrite.
     */
    aiStatus: text().$type<"pending" | "done" | "failed">(),
    aiTrigger: text().$type<"auto" | "manual">(),
    aiError: text(),
    aiRanAt: timestamp({ withTimezone: true }),
    /** `null` = inbox (unsorted). Deleting the category sends its bookmarks there. */
    categoryId: uuid().references(() => categories.id, { onDelete: "set null" }),
    createdBy: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /**
     * Search (docs/domain/search.md, ADR 0108): title, description and note in German and English
     * stemming, generated by the database. Tags and the URL are matched separately.
     */
    searchVector: tsvector()
      .generatedAlwaysAs(
        sql`setweight(to_tsvector('german', title), 'A') || setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('german', coalesce(description, '')), 'B') || setweight(to_tsvector('english', coalesce(description, '')), 'B') || setweight(to_tsvector('german', coalesce(note, '')), 'C') || setweight(to_tsvector('english', coalesce(note, '')), 'C')`,
      )
      .notNull(),
    /** Lower-cased host of `url`, for `site:` (generated). */
    host: text()
      .generatedAlwaysAs(sql`lower(substring(url from '^[A-Za-z]+://(?:[^/?#@]*@)?([^/:?#]*)'))`)
      .notNull(),
  },
  (t) => [
    index().on(t.workspaceId, t.createdAt),
    index().using("gin", t.searchVector),
    index().on(t.workspaceId, t.normalizedUrl),
    index().on(t.categoryId),
  ],
);

/** Which tags a bookmark has. Belongs to the workspace through the bookmark. */
export const bookmarkTags = pgTable(
  "bookmark_tags",
  {
    bookmarkId: uuid()
      .notNull()
      .references(() => bookmarks.id, { onDelete: "cascade" }),
    tagId: uuid()
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.bookmarkId, t.tagId] }), index().on(t.tagId)],
);

/**
 * The collection's drop link (ADR 0102): at most one per workspace, only the hash of its token is
 * stored. Replacing the link overwrites the hash, disabling it deletes the row.
 * `lastSubmissionAt` is the per-token rate limit, claimed with one conditional UPDATE.
 */
export const dropLinks = pgTable("drop_links", {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  tokenHash: text().notNull().unique(),
  createdBy: text().references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  lastSubmissionAt: timestamp({ withTimezone: true }),
});

/**
 * A link dropped without a session, as submitted and not yet approved (docs/domain/capture.md).
 * Nothing is fetched for it; approving turns it into a bookmark, discarding deletes it.
 */
export const dropSubmissions = pgTable(
  "drop_submissions",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    url: text().notNull(),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId, t.createdAt)],
);

/**
 * The collection's connection to an OpenAI-compatible model (ADR 0106), set up by owners. The API
 * key is sealed with `SecretBox` and never leaves the server. `enabled = false` pauses it without
 * losing the settings.
 */
export const aiIntegrations = pgTable("ai_integrations", {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  baseUrl: text().notNull(),
  apiKey: text(),
  model: text().notNull(),
  enabled: boolean().notNull().default(true),
  tags: boolean().notNull().default(true),
  categories: boolean().notNull().default(true),
  description: boolean().notNull().default(true),
  /** Run for new bookmarks and approved drop-link entries. */
  auto: boolean().notNull().default(true),
  allowNewTags: boolean().notNull().default(true),
  /** `null` = the page's language. */
  descriptionLanguage: text(),
  hints: text(),
  lastError: text(),
  lastErrorAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * The AI's open suggestion for a bookmark's category (docs/domain/ai.md): at most one per
 * bookmark, either an existing category (`categoryId`) or a new one (`newName`, optional
 * `newParentId`). It goes with the bookmark and with its target category.
 */
export const aiSuggestions = pgTable(
  "ai_suggestions",
  {
    bookmarkId: uuid()
      .primaryKey()
      .references(() => bookmarks.id, { onDelete: "cascade" }),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    categoryId: uuid().references(() => categories.id, { onDelete: "cascade" }),
    newName: text(),
    newParentId: uuid().references(() => categories.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId)],
);

/**
 * Suggestions a person dismissed, so they are not made again: a move of one bookmark to one
 * category (`bookmarkId` + `categoryId`), or a new category name for the whole collection
 * (`newName`). Owners can clear the list.
 */
export const aiDismissals = pgTable(
  "ai_dismissals",
  {
    id: id(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    bookmarkId: uuid().references(() => bookmarks.id, { onDelete: "cascade" }),
    categoryId: uuid().references(() => categories.id, { onDelete: "cascade" }),
    newName: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("ai_dismissals_move_key").on(t.bookmarkId, t.categoryId),
    uniqueIndex("ai_dismissals_name_key").on(t.workspaceId, sql`lower(${t.newName})`),
  ],
);

// Singleton policy for all collections (ADR 0110).
export const outboundPolicy = pgTable("outbound_policy", {
  id: text("id").primaryKey(),
  entries: text("entries").array().notNull(),
});
