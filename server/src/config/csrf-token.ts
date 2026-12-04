import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_VERSION = "v1";
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

function sessionBinding(sessionToken: string): string {
  return createHash("sha256").update(sessionToken, "utf8").digest("base64url");
}

function signature(
  version: string,
  expiresAt: string,
  binding: string,
  secret: string,
): string {
  return createHmac("sha256", secret)
    .update(`${version}.${expiresAt}.${binding}`)
    .digest("base64url");
}

function equalSignatures(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual, "base64url");
  const expectedBytes = Buffer.from(expected, "base64url");

  return (
    actualBytes.length === expectedBytes.length &&
    timingSafeEqual(actualBytes, expectedBytes)
  );
}

/** Issues an opaque, signed CSRF token bound to one database session. */
export function issueCsrfToken(
  sessionToken: string,
  secret: string,
  ttlSeconds: number = DEFAULT_TTL_SECONDS,
): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const expiresAtText = String(expiresAt);
  const binding = sessionBinding(sessionToken);

  return [
    TOKEN_VERSION,
    expiresAtText,
    signature(TOKEN_VERSION, expiresAtText, binding, secret),
  ].join(".");
}

/** Verifies the signature, expiry, and binding to the current session. */
export function verifyCsrfToken(
  token: string | null | undefined,
  sessionToken: string,
  secret: string,
): boolean {
  if (typeof token !== "string" || token === "") {
    return false;
  }

  const parts = token.split(".");

  if (parts.length !== 3) {
    return false;
  }

  const [version, expiresAt, providedSignature] = parts as [
    string,
    string,
    string,
  ];

  if (version !== TOKEN_VERSION || !/^\d+$/.test(expiresAt)) {
    return false;
  }

  const expiresAtNumber = Number(expiresAt);

  if (
    !Number.isSafeInteger(expiresAtNumber) ||
    expiresAtNumber <= Math.floor(Date.now() / 1000)
  ) {
    return false;
  }

  const expectedSignature = signature(
    version,
    expiresAt,
    sessionBinding(sessionToken),
    secret,
  );

  return equalSignatures(providedSignature, expectedSignature);
}
