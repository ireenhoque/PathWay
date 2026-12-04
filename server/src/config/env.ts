import { config as loadEnv } from "dotenv";
import { MongoClient } from "mongodb";

loadEnv();

const DEFAULT_PORT = 4000;
const API_BASE_PATH = "/api/v1";
const MIN_SESSION_SECRET_LENGTH = 32;
const MAX_DATABASE_NAME_BYTES = 64;
// MongoDB forbids these characters in database names on Windows and Unix.
const PROHIBITED_DATABASE_NAME_CHARACTERS = '/\\. "$*<>:|?';

function hasProhibitedDatabaseNameCharacter(name: string): boolean {
  for (const character of name) {
    const code = character.codePointAt(0) ?? 0;

    if (
      code < 0x20 ||
      code === 0x7f ||
      PROHIBITED_DATABASE_NAME_CHARACTERS.includes(character)
    ) {
      return true;
    }
  }

  return false;
}

interface OriginConfig {
  origin: string;
  secure: boolean;
}

function readRequired(name: string): string {
  const value = process.env[name];

  if (value === undefined || value.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.trim();
}

function readPort(): number {
  const rawPort = process.env.PORT;

  if (rawPort === undefined || rawPort.trim() === "") {
    return DEFAULT_PORT;
  }

  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  return port;
}

function parseOrigin(raw: string, name: string): OriginConfig {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be an absolute http(s) origin`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must use http or https`);
  }

  if (url.username !== "" || url.password !== "") {
    throw new Error(`${name} must not contain credentials`);
  }

  if (url.search !== "" || url.hash !== "" || url.pathname !== "/") {
    throw new Error(`${name} must be origin-only`);
  }

  return {
    origin: url.origin,
    secure: url.protocol === "https:",
  };
}

/**
 * BETTER_AUTH_URL is Better Auth's public base URL: the frontend origin where
 * the browser calls `/api/v1/*`. It is not the Express backend origin, which
 * the client reaches through `API_BACKEND_ORIGIN` and the Next.js rewrite.
 */
function readAuthOrigin(): OriginConfig {
  const primaryRaw = process.env.BETTER_AUTH_URL?.trim();
  const fallbackRaw = process.env.AUTH_URL?.trim();
  const primary =
    primaryRaw === undefined || primaryRaw === ""
      ? undefined
      : parseOrigin(primaryRaw, "BETTER_AUTH_URL");
  const fallback =
    fallbackRaw === undefined || fallbackRaw === ""
      ? undefined
      : parseOrigin(fallbackRaw, "AUTH_URL");

  if (
    primary !== undefined &&
    fallback !== undefined &&
    primary.origin !== fallback.origin
  ) {
    throw new Error("BETTER_AUTH_URL and AUTH_URL must not conflict");
  }

  const selected = primary ?? fallback;

  if (selected === undefined) {
    throw new Error(
      "Missing required environment variable: BETTER_AUTH_URL or AUTH_URL",
    );
  }

  return selected;
}

function readTrustedOrigins(): string[] {
  const entries = readRequired("AUTH_TRUSTED_ORIGINS")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");

  if (entries.length === 0) {
    throw new Error("AUTH_TRUSTED_ORIGINS must contain at least one origin");
  }

  const origins = new Set<string>();

  for (const entry of entries) {
    origins.add(parseOrigin(entry, "AUTH_TRUSTED_ORIGINS").origin);
  }

  return [...origins];
}

/**
 * Validate with the same parser the MongoDB driver uses. Constructing a
 * MongoClient parses the connection string only; it opens no connection and
 * performs no DNS/SRV resolution. The application database is selected
 * explicitly via MONGODB_DB_NAME, so no path segment is required here.
 */
export function validateMongoUri(raw: string): string {
  try {
    new MongoClient(raw);
  } catch {
    throw new Error(
      "MONGODB_URI must be a valid MongoDB connection string with a database name",
    );
  }

  return raw;
}

function readMongoUri(): string {
  return validateMongoUri(readRequired("MONGODB_URI"));
}

/** Validates the explicit application database name against MongoDB rules. */
export function validateMongoDbName(name: string): string {
  if (name === "") {
    throw new Error("MONGODB_DB_NAME must not be empty");
  }

  if (Buffer.byteLength(name, "utf8") >= MAX_DATABASE_NAME_BYTES) {
    throw new Error(
      `MONGODB_DB_NAME must be less than ${String(MAX_DATABASE_NAME_BYTES)} bytes`,
    );
  }

  if (hasProhibitedDatabaseNameCharacter(name)) {
    throw new Error(
      "MONGODB_DB_NAME contains characters not allowed in a MongoDB database name",
    );
  }

  return name;
}

function readMongoDbName(): string {
  return validateMongoDbName(readRequired("MONGODB_DB_NAME"));
}

/**
 * BETTER_AUTH_SECRET is Better Auth's secret. SESSION_SECRET is accepted only
 * as a legacy fallback for deployments that have not adopted the approved
 * variable name; the CSRF layer keeps using the same value via `sessionSecret`.
 */
function readAuthSecret(): string {
  const preferred = process.env.BETTER_AUTH_SECRET?.trim();
  const legacy = process.env.SESSION_SECRET?.trim();
  const secret = preferred ?? legacy;

  if (secret === undefined || secret === "") {
    throw new Error("Missing required environment variable: BETTER_AUTH_SECRET");
  }

  if (secret.length < MIN_SESSION_SECRET_LENGTH) {
    throw new Error(
      `BETTER_AUTH_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters`,
    );
  }

  return secret;
}

const authOrigin = readAuthOrigin();
const trustedOrigins = readTrustedOrigins();
const mongoUri = readMongoUri();
const mongoDbName = readMongoDbName();
const sessionSecret = readAuthSecret();
const googleClientId = readRequired("GOOGLE_CLIENT_ID");
const googleClientSecret = readRequired("GOOGLE_CLIENT_SECRET");

/**
 * Better Auth composes OAuth callback URLs from its resolved baseURL
 * (public frontend origin + basePath) and the provider's `/callback/google`
 * route. The browser therefore returns to the frontend origin and Next.js
 * forwards the callback to Express through the existing rewrite.
 */
const oauthCallbackUrl = `${authOrigin.origin}${API_BASE_PATH}/auth/callback/google`;

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV ?? "development",
  host: process.env.HOST ?? "0.0.0.0",
  port: readPort(),
  apiBasePath: API_BASE_PATH,
  mongoUri,
  mongoDbName,
  sessionSecret,
  googleClientId,
  googleClientSecret,
  oauthCallbackUrl,
  authUrl: authOrigin.origin,
  secureCookies: authOrigin.secure,
  trustedOrigins,
});
