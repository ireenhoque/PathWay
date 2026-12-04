import { MongoServerError, type Collection, type Db, type Document } from "mongodb";

/**
 * Canonical indexes created by @better-auth/mongo-adapter@1.7.29 for the
 * default Better Auth schema with no plugins.
 *
 * Names are produced by getDatabaseFieldIndexName(table, column, unique) in
 * @better-auth/core. Field metadata comes from getAuthTables():
 * - user.email and session.token are `unique: true` (`_uidx`).
 * - session.userId, account.userId, and verification.identifier are
 *   `index: true` (`_idx`).
 *
 * The adapter skips `id` because MongoDB creates the `_id_` index itself.
 * This project does not configure table-level `indexes` or plugins, so the
 * first five entries are the complete adapter-owned set. The remaining entries
 * are product indexes required by the approved Stage 12B account model.
 */
export interface CanonicalIndex {
  readonly collection: string;
  readonly key: Readonly<Record<string, 1>>;
  readonly name: string;
  readonly unique: boolean;
}

export const CANONICAL_AUTH_INDEXES: readonly CanonicalIndex[] = Object.freeze([
  {
    collection: "user",
    key: { email: 1 },
    name: "user_email_uidx",
    unique: true,
  },
  {
    collection: "session",
    key: { token: 1 },
    name: "session_token_uidx",
    unique: true,
  },
  {
    collection: "session",
    key: { userId: 1 },
    name: "session_userId_idx",
    unique: false,
  },
  {
    collection: "account",
    key: { userId: 1 },
    name: "account_userId_idx",
    unique: false,
  },
  {
    collection: "verification",
    key: { identifier: 1 },
    name: "verification_identifier_idx",
    unique: false,
  },
  {
    collection: "user",
    key: { role: 1, active: 1 },
    name: "user_role_active_idx",
    unique: false,
  },
  {
    collection: "operators",
    key: { userId: 1 },
    name: "operators_userId_uidx",
    unique: true,
  },
  {
    collection: "operators",
    key: { active: 1 },
    name: "operators_active_idx",
    unique: false,
  },
]);

export class MongoIndexReadinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MongoIndexReadinessError";
  }
}

const INDEX_OPTIONS_CONFLICT = 85;
const INDEX_KEY_SPECS_CONFLICT = 86;
const DUPLICATE_KEY = 11000;
const UNAUTHORIZED = 13;
const AUTHENTICATION_FAILED = 18;

function describeIndex(index: CanonicalIndex): string {
  const fields = Object.keys(index.key).join("+");

  return `${index.collection}.${fields} ("${index.name}")`;
}

async function listSameKeyIndexNames(
  collection: Collection<Document>,
  index: CanonicalIndex,
): Promise<string[]> {
  try {
    const key = JSON.stringify(index.key);
    const indexes = await collection.listIndexes().toArray();

    return indexes
      .filter((candidate) => JSON.stringify(candidate.key) === key)
      .map((candidate) => candidate.name)
      .filter((name): name is string => typeof name === "string");
  } catch {
    return [];
  }
}

/**
 * Creates one canonical index and converts MongoDB index errors into safe,
 * actionable readiness errors. It never drops or renames an existing index.
 *
 * The adapter calls `createIndex` with these exact names before create/update
 * operations. MongoDB returns `IndexOptionsConflict` (85) when a same-key
 * index exists under another name, so accepting key-equivalent indexes here
 * would let readiness pass and later auth writes fail. Requiring the returned
 * name to equal the canonical name closes that gap.
 */
export async function createCanonicalIndex(
  collection: Collection<Document>,
  index: CanonicalIndex,
): Promise<void> {
  try {
    const createdName = await collection.createIndex(
      { ...index.key },
      { name: index.name, unique: index.unique },
    );

    if (createdName !== index.name) {
      throw new MongoIndexReadinessError(
        `MongoDB did not confirm the required index ${describeIndex(index)}. Drop the conflicting index, then restart.`,
      );
    }
  } catch (error) {
    if (error instanceof MongoIndexReadinessError) {
      throw error;
    }

    if (!(error instanceof MongoServerError)) {
      throw new MongoIndexReadinessError(
        `Could not create required MongoDB index ${describeIndex(index)}.`,
      );
    }

    const code = Number(error.code);

    switch (code) {
      case INDEX_OPTIONS_CONFLICT: {
        const conflictingNames = await listSameKeyIndexNames(collection, index);
        const detail =
          conflictingNames.length > 0
            ? ` Existing same-key index: ${conflictingNames
                .map((name) => `"${name}"`)
                .join(", ")}.`
            : "";

        throw new MongoIndexReadinessError(
          `MongoDB index conflict for ${describeIndex(index)}. An index with the same key already exists under a different name or with different options.${detail} Drop or rename the conflicting index, then restart.`,
        );
      }
      case INDEX_KEY_SPECS_CONFLICT:
        throw new MongoIndexReadinessError(
          `MongoDB index conflict for ${describeIndex(index)}. That index name is already used by a different definition. Drop or correct the conflicting index, then restart.`,
        );
      case DUPLICATE_KEY:
        throw new MongoIndexReadinessError(
          `Cannot create the required unique MongoDB index ${describeIndex(index)} because duplicate values exist. Resolve the duplicates, then restart.`,
        );
      case UNAUTHORIZED:
      case AUTHENTICATION_FAILED:
        throw new MongoIndexReadinessError(
          `The MongoDB user cannot create the required index ${describeIndex(index)}. Grant the createIndex action, then restart.`,
        );
      default:
        throw new MongoIndexReadinessError(
          `Could not create required MongoDB index ${describeIndex(index)} (MongoDB error ${String(code)}).`,
        );
    }
  }
}

/**
 * Creates every canonical auth index that the installed adapter expects.
 * Index creation is sequential and runs once per readiness initialization.
 */
export async function ensureCanonicalAuthIndexes(
  database: Pick<Db, "collection">,
): Promise<void> {
  for (const index of CANONICAL_AUTH_INDEXES) {
    await createCanonicalIndex(database.collection(index.collection), index);
  }
}
