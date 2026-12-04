import type {
  AuthUserResponse,
  ErrorEnvelope,
  LoginRequest,
  RegisterRequest,
  SocialSignInResponse,
} from "./types.js";

const API_BASE_PATH = process.env.NEXT_PUBLIC_API_BASE_PATH ?? "/api/v1";
const AUTH_BASE_PATH = `${API_BASE_PATH}/auth`;
const CSRF_HEADER = "X-CSRF-Token";

/**
 * In-memory only. Never persisted to localStorage or sessionStorage: the
 * backend binds this value to the current database session.
 */
let csrfToken: string | null = null;

export function getCsrfToken(): string | null {
  return csrfToken;
}

export function clearCsrfToken(): void {
  csrfToken = null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown> | null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message !== ""
    ? error.message
    : "Something went wrong. Please try again.";
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const error = (value as { error?: unknown }).error;

  return (
    error !== null &&
    typeof error === "object" &&
    !Array.isArray(error) &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}

function codeForStatus(status: number): string {
  if (status === 400 || status === 422) return "VALIDATION_ERROR";
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  return "INTERNAL_SERVER_ERROR";
}

async function readBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";

  if (!contentType.includes("application/json")) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    return null;
  }
}

function storeCsrfToken(body: unknown): void {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return;
  }

  const token = (body as { csrfToken?: unknown }).csrfToken;

  if (typeof token === "string" && token !== "") {
    csrfToken = token;
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);

  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;

  try {
    response = await fetch(`${AUTH_BASE_PATH}${path}`, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new Error("Unable to reach the server. Please try again.");
  }

  const body = await readBody(response);

  if (!response.ok) {
    if (response.status === 401) {
      clearCsrfToken();
    }

    if (isErrorEnvelope(body)) {
      throw new ApiError(
        response.status,
        body.error.code,
        body.error.message,
        body.error.details ?? null,
      );
    }

    throw new ApiError(
      response.status,
      codeForStatus(response.status),
      `Request failed with status ${String(response.status)}`,
    );
  }

  storeCsrfToken(body);

  return body as T;
}

export async function register(input: RegisterRequest): Promise<AuthUserResponse> {
  return request<AuthUserResponse>("/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function login(input: LoginRequest): Promise<AuthUserResponse> {
  return request<AuthUserResponse>("/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function getCurrentUser(): Promise<AuthUserResponse> {
  return request<AuthUserResponse>("/me", { method: "GET" });
}

export async function logout(): Promise<void> {
  const token = csrfToken;

  try {
    await request<void>("/logout", {
      method: "POST",
      headers: token === null ? undefined : { [CSRF_HEADER]: token },
    });
  } finally {
    clearCsrfToken();
  }
}

function defaultCallbackURL(): string {
  return typeof window === "undefined" ? "/" : `${window.location.origin}/`;
}

/**
 * Starts the Google flow. The backend returns Better Auth's authorization URL;
 * the caller must explicitly navigate the browser to it.
 */
export async function signInWithGoogle(
  callbackURL: string = defaultCallbackURL(),
): Promise<string> {
  const result = await request<SocialSignInResponse>("/sign-in/social", {
    method: "POST",
    body: JSON.stringify({ provider: "google", callbackURL }),
  });

  if (typeof result.url !== "string" || result.url === "") {
    throw new Error("Google sign-in did not return an authorization URL.");
  }

  return result.url;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateLoginInput(input: LoginRequest): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!EMAIL_PATTERN.test(input.email.trim())) {
    errors.email = "Enter a valid email address.";
  }

  if (input.password === "") {
    errors.password = "Enter your password.";
  }

  return errors;
}

export function validateRegisterInput(
  input: RegisterRequest,
): Record<string, string> {
  const errors = validateLoginInput({ email: input.email, password: input.password });

  if (input.displayName.trim() === "") {
    errors.displayName = "Enter your display name.";
  }

  if (input.password.length < 8) {
    errors.password = "Password must be at least 8 characters.";
  }

  if (input.phone !== undefined && input.phone.trim() !== "" && input.phone.trim().length < 7) {
    errors.phone = "Enter a valid phone number or leave this blank.";
  }

  return errors;
}
