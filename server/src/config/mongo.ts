import { MongoClient, MongoError, type Db } from "mongodb";

import { env } from "./env.js";
import {
  MongoIndexReadinessError,
  ensureCanonicalAuthIndexes,
} from "./indexes.js";
import {
  MalformedAdminDocumentError,
  MongoAccountStore,
} from "../repositories/mongo-account-store.js";
import { AccountService } from "../services/account-service.js";

let client: MongoClient | undefined;
let database: Db | undefined;
let readiness: Promise<void> | undefined;

/** MongoDB is configured or reachable enough to attempt auth operations. */
export class MongoAvailabilityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "MongoAvailabilityError";
  }
}

export function getMongoClient(): MongoClient {
  client ??= new MongoClient(env.mongoUri);
  return client;
}

export function getMongoDatabase(): Db {
  database ??= getMongoClient().db(env.mongoDbName);
  return database;
}

/**
 * MongoDB codes that describe a rejected operation or a local configuration
 * problem, not an unavailable persistence layer. `11000` is a duplicate key,
 * `85`/`86` are index option/key conflicts. Returning `true` for these would
 * turn a client conflict into `503 Service Unavailable`.
 */
const NON_AVAILABILITY_CODES = new Set([11000, 85, 86]);

function hasNonAvailabilityCode(error: object): boolean {
  const code = (error as { code?: unknown }).code;

  if (typeof code === "number" && NON_AVAILABILITY_CODES.has(code)) {
    return true;
  }

  const writeErrors = (error as { writeErrors?: unknown }).writeErrors;

  return (
    Array.isArray(writeErrors) &&
    writeErrors.some((item) => hasNonAvailabilityCode(item as object))
  );
}

/** True for a MongoDB duplicate-key conflict, including wrapped errors. */
export function isMongoDuplicateKeyError(
  error: unknown,
  seen: Set<unknown> = new Set(),
): boolean {
  if (error === null || typeof error !== "object" || seen.has(error)) {
    return false;
  }

  seen.add(error);

  if ((error as { code?: unknown }).code === 11000) {
    return true;
  }

  const writeErrors = (error as { writeErrors?: unknown }).writeErrors;

  if (
    Array.isArray(writeErrors) &&
    writeErrors.some((item) => isMongoDuplicateKeyError(item, seen))
  ) {
    return true;
  }

  const cause = (error as { cause?: unknown }).cause;

  return cause !== undefined && isMongoDuplicateKeyError(cause, seen);
}

/**
 * True when the error means the persistence layer is unavailable, as opposed
 * to an authentication decision such as a missing or revoked session.
 *
 * The name check covers errors created by a second copy of the MongoDB driver,
 * where `instanceof MongoError` can fail. Cause chains are inspected because
 * Better Auth may wrap driver errors. Conflict and index-configuration errors
 * are excluded before the driver-instance and name checks.
 */
export function isMongoAvailabilityError(
  error: unknown,
  seen: Set<unknown> = new Set(),
): boolean {
  if (error === null || typeof error !== "object" || seen.has(error)) {
    return false;
  }

  seen.add(error);

  if (
    error instanceof MongoIndexReadinessError ||
    hasNonAvailabilityCode(error)
  ) {
    return false;
  }

  if (error instanceof MongoAvailabilityError || error instanceof MongoError) {
    return true;
  }

  const name = (error as { name?: unknown }).name;

  if (typeof name === "string" && name.startsWith("Mongo")) {
    return true;
  }

  const cause = (error as { cause?: unknown }).cause;

  return cause !== undefined && isMongoAvailabilityError(cause, seen);
}

function readinessMessage(error: unknown): string {
  if (
    error instanceof MongoIndexReadinessError ||
    error instanceof MalformedAdminDocumentError
  ) {
    return error.message;
  }

  return "MongoDB connection, index readiness, or admin bootstrap failed";
}

async function initializeMongo(): Promise<void> {
  try {
    const client = getMongoClient();
    const database = getMongoDatabase();

    await client.connect();
    await ensureCanonicalAuthIndexes(database);

    const accounts = new AccountService(
      new MongoAccountStore(database, client),
    );

    await accounts.bootstrapAdmin();
  } catch (error) {
    // Index conflicts are local configuration problems, not an outage.
    if (error instanceof MongoIndexReadinessError) {
      throw error;
    }

    throw new MongoAvailabilityError(readinessMessage(error), { cause: error });
  }
}

export function ensureMongoReady(): Promise<void> {
  readiness ??= initializeMongo().catch((error: unknown) => {
    readiness = undefined;
    throw error;
  });

  return readiness;
}
