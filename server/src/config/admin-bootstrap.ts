const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

export class AdminBootstrapConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminBootstrapConfigError";
  }
}

export interface AdminBootstrapConfig {
  readonly email: string;
  readonly password: string;
  readonly displayName: string;
}

function readOptional(
  environment: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const value = environment[name]?.trim();

  return value === undefined || value === "" ? undefined : value;
}

function readOptionalRaw(
  environment: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const value = environment[name];

  return value === undefined || value === "" ? undefined : value;
}

/**
 * Reads the approved one-time bootstrap inputs only when they are needed.
 *
 * All three variables are required together. Missing or invalid values throw
 * errors that name variables but never contain or echo their values.
 */
export function readAdminBootstrapConfig(
  environment: NodeJS.ProcessEnv = process.env,
): AdminBootstrapConfig | undefined {
  const rawEmail = readOptional(environment, "ADMIN_EMAIL");
  const rawPassword = readOptionalRaw(environment, "ADMIN_PASSWORD");
  const rawDisplayName = readOptional(environment, "ADMIN_DISPLAY_NAME");

  if (
    rawEmail === undefined &&
    rawPassword === undefined &&
    rawDisplayName === undefined
  ) {
    return undefined;
  }

  if (
    rawEmail === undefined ||
    rawPassword === undefined ||
    rawDisplayName === undefined
  ) {
    throw new AdminBootstrapConfigError(
      "Admin bootstrap requires ADMIN_EMAIL, ADMIN_PASSWORD, and ADMIN_DISPLAY_NAME together",
    );
  }

  const email = rawEmail.toLowerCase();

  if (!EMAIL_PATTERN.test(email)) {
    throw new AdminBootstrapConfigError("ADMIN_EMAIL must be a valid email");
  }

  if (rawPassword.trim() === "") {
    throw new AdminBootstrapConfigError(
      "ADMIN_PASSWORD must not be blank or whitespace-only",
    );
  }

  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    throw new AdminBootstrapConfigError(
      `ADMIN_PASSWORD must be at least ${String(MIN_PASSWORD_LENGTH)} characters`,
    );
  }

  return Object.freeze({
    email,
    password: rawPassword,
    displayName: rawDisplayName,
  });
}
