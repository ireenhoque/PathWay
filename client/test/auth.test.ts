import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  ApiError,
  clearCsrfToken,
  getCsrfToken,
  getCurrentUser,
  login,
  logout,
  register,
  signInWithGoogle,
  validateLoginInput,
  validateRegisterInput,
} from "../src/lib/api/auth.js";

interface Call {
  url: string;
  init: RequestInit;
}

type Responder = (url: string, init: RequestInit) => Promise<Response>;

const originalFetch = globalThis.fetch;
let calls: Call[] = [];
let responder: Responder;
let navigationCalls: string[] = [];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function header(init: RequestInit, name: string): string | null {
  return new Headers(init.headers).get(name);
}

beforeEach(() => {
  calls = [];
  navigationCalls = [];
  clearCsrfToken();
  Object.defineProperty(globalThis, "window", {
    value: {
      location: {
        origin: "http://localhost:3000",
        assign: (url: string) => navigationCalls.push(url),
      },
    },
    configurable: true,
    writable: true,
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const options = init ?? {};
    calls.push({ url, init: options });
    return responder(url, options);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete (globalThis as { window?: unknown }).window;
});

const user = {
  id: "user-1",
  email: "rider@example.com",
  role: "passenger" as const,
  displayName: "Rider",
  phone: null,
  active: true,
};

test("register posts the contract body and stores the CSRF token in memory", async () => {
  responder = async () =>
    jsonResponse(201, { user, csrfToken: "csrf-register" });

  const result = await register({
    email: user.email,
    password: "password123",
    displayName: user.displayName,
  });

  assert.equal(result.csrfToken, "csrf-register");
  assert.equal(calls[0]?.url, "/api/v1/auth/register");
  assert.equal(calls[0]?.init.method, "POST");
  assert.equal(header(calls[0]?.init ?? {}, "Content-Type"), "application/json");
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    email: user.email,
    password: "password123",
    displayName: user.displayName,
  });
  assert.equal(getCsrfToken(), "csrf-register");
});

test("login posts the contract body and refreshes the CSRF token", async () => {
  responder = async () => jsonResponse(200, { user, csrfToken: "csrf-login" });

  await login({ email: user.email, password: "password123" });

  assert.equal(calls[0]?.url, "/api/v1/auth/login");
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    email: user.email,
    password: "password123",
  });
  assert.equal(getCsrfToken(), "csrf-login");
});

test("me is a GET that refreshes the session and CSRF token", async () => {
  responder = async () => jsonResponse(200, { user, csrfToken: "csrf-me" });

  const result = await getCurrentUser();

  assert.equal(calls[0]?.url, "/api/v1/auth/me");
  assert.equal(calls[0]?.init.method, "GET");
  assert.equal(result.user.displayName, user.displayName);
  assert.equal(getCsrfToken(), "csrf-me");
});

test("logout sends X-CSRF-Token and clears in-memory auth state", async () => {
  responder = async () => jsonResponse(200, { user, csrfToken: "csrf-active" });
  await login({ email: user.email, password: "password123" });

  responder = async () => new Response(null, { status: 204 });
  await logout();

  assert.equal(calls[1]?.url, "/api/v1/auth/logout");
  assert.equal(
    header(calls[1]?.init ?? {}, "X-CSRF-Token"),
    "csrf-active",
  );
  assert.equal(getCsrfToken(), null);
});

test("401 responses clear the CSRF token and throw the contract error", async () => {
  responder = async () => jsonResponse(200, { user, csrfToken: "csrf-before" });
  await login({ email: user.email, password: "password123" });

  responder = async () =>
    jsonResponse(401, {
      error: { code: "UNAUTHENTICATED", message: "Authentication required" },
    });

  await assert.rejects(
    () => getCurrentUser(),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 401);
      assert.equal(error.code, "UNAUTHENTICATED");
      assert.equal(error.message, "Authentication required");
      return true;
    },
  );

  assert.equal(getCsrfToken(), null);
});

test("API error envelopes are preserved", async () => {
  responder = async () =>
    jsonResponse(409, {
      error: { code: "CONFLICT", message: "Account already exists" },
    });

  await assert.rejects(
    () => register({ email: user.email, password: "password123", displayName: "Rider" }),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.code, "CONFLICT");
      assert.equal(error.message, "Account already exists");
      return true;
    },
  );
});

test("Google sign-in posts the provider and returns the URL without navigating", async () => {
  const authorizationUrl = "https://accounts.google.com/o/oauth2/auth?state=abc";
  responder = async () =>
    jsonResponse(200, { redirect: true, url: authorizationUrl });

  const url = await signInWithGoogle();

  assert.equal(url, authorizationUrl);
  assert.equal(calls[0]?.url, "/api/v1/auth/sign-in/social");
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    provider: "google",
    callbackURL: "http://localhost:3000/",
  });
  assert.deepEqual(navigationCalls, []);
});

test("network failures produce a safe generic error", async () => {
  globalThis.fetch = (async () => {
    throw new Error("private connection detail");
  }) as typeof fetch;

  await assert.rejects(
    () => login({ email: user.email, password: "password123" }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        "Unable to reach the server. Please try again.",
      );
      assert.ok(!error.message.includes("private connection detail"));
      return true;
    },
  );
});

test("client-side validation follows the API contract", () => {
  assert.deepEqual(validateLoginInput({ email: "bad", password: "" }), {
    email: "Enter a valid email address.",
    password: "Enter your password.",
  });

  assert.deepEqual(
    validateRegisterInput({
      email: "rider@example.com",
      password: "short",
      displayName: " ",
    }),
    {
      password: "Password must be at least 8 characters.",
      displayName: "Enter your display name.",
    },
  );

  assert.deepEqual(
    validateRegisterInput({
      email: "rider@example.com",
      password: "password123",
      displayName: "Rider",
    }),
    {},
  );
});
