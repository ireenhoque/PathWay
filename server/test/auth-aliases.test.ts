import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import type { Server } from "node:http";

import type { BetterAuthOptions } from "better-auth/types";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/auth-alias-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const SECRET = process.env.SESSION_SECRET;
const TRUSTED_ORIGIN = "http://localhost:3000";
const UNTRUSTED_ORIGIN = "http://evil.example";
const BASE_PATH = "/api/v1/auth";

const { MongoClient } = await import("mongodb");
const { mongodbAdapter } = await import("@better-auth/mongo-adapter");
const { betterAuth } = await import("better-auth");
const { memoryAdapter } = await import("better-auth/adapters/memory");
const { toNodeHandler } = await import("better-auth/node");
const expressModule = await import("express");
const { authAliasPlugin } = await import("../src/plugins/auth-aliases.js");

const express = expressModule.default;

type MemoryDb = Record<string, Array<Record<string, unknown>>>;

interface TestServer {
  url: string;
  close(): Promise<void>;
}

function authOptions(database: BetterAuthOptions["database"]): BetterAuthOptions {
  return {
    baseURL: "http://localhost:4000",
    basePath: BASE_PATH,
    secret: SECRET,
    database,
    plugins: [authAliasPlugin({ basePath: BASE_PATH })],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: true,
          defaultValue: "passenger",
          input: false,
        },
        active: {
          type: "boolean",
          required: true,
          defaultValue: true,
          input: false,
        },
        operatorId: {
          type: "string",
          required: false,
          defaultValue: null,
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: null,
        },
      },
    },
    session: {
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: false,
      cookies: {
        session_token: {
          name: "session",
          attributes: {
            httpOnly: true,
            sameSite: "lax",
            secure: false,
            path: "/",
          },
        },
      },
    },
    trustedOrigins: [TRUSTED_ORIGIN, "http://localhost:3100"],
    disabledPaths: ["/sign-up/email", "/sign-in/email"],
  };
}

async function startTestServer(
  database: BetterAuthOptions["database"],
): Promise<TestServer> {
  const auth = betterAuth(authOptions(database));
  const app = express();

  // Prefix mount mirrors createApp and preserves OAuth callback query params.
  app.use(BASE_PATH, toNodeHandler(auth));

  const server: Server = app.listen(0);
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind an ephemeral port");
  }

  return {
    url: `http://127.0.0.1:${address.port}${BASE_PATH}`,
    close: async () => {
      server.close();
      await once(server, "close");
    },
  };
}

function headers(options: {
  origin?: string | null;
  cookie?: string;
  csrfToken?: string;
} = {}): Headers {
  const result = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json",
  });

  if (options.origin !== null) {
    result.set("Origin", options.origin ?? TRUSTED_ORIGIN);
  }

  if (options.cookie !== undefined) {
    result.set("Cookie", options.cookie);
  }

  if (options.csrfToken !== undefined) {
    result.set("X-CSRF-Token", options.csrfToken);
  }

  return result;
}

function sessionCookie(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("session="));

  assert.ok(cookie, "response did not set the session cookie");

  return cookie.split(";", 1)[0] ?? "";
}

function stringField(value: unknown, field: string): string {
  const record = value as Record<string, unknown>;
  const result = record[field];

  assert.equal(typeof result, "string", `${field} must be a string`);

  return result as string;
}

async function jsonBody(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json();

  assert.ok(value !== null && typeof value === "object");

  return value as Record<string, unknown>;
}

async function errorCode(response: Response): Promise<string | undefined> {
  const body = await jsonBody(response);
  const error = body.error as Record<string, unknown> | undefined;

  return typeof error?.code === "string" ? error.code : undefined;
}

function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@example.test`;
}

const memoryDb: MemoryDb = {
  user: [],
  session: [],
  account: [],
  verification: [],
};
const server = await startTestServer(memoryAdapter(memoryDb));

test("[mocked] register returns normalized AuthUserResponse and exact cookie contract", async () => {
  const response = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email: uniqueEmail("register"),
      password: "password123",
      displayName: "Test Passenger",
      phone: "+8801700000000",
    }),
  });

  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");

  const body = await jsonBody(response);
  const user = body.user as Record<string, unknown>;
  const csrfToken = stringField(body, "csrfToken");

  assert.deepEqual(Object.keys(user).sort(), [
    "active",
    "displayName",
    "email",
    "id",
    "phone",
    "role",
  ]);
  assert.equal(user.active, true);
  assert.equal(user.role, "passenger");
  assert.equal(user.displayName, "Test Passenger");
  assert.equal(user.phone, "+8801700000000");
  assert.equal(csrfToken.split(".").length, 3);
  assert.ok(!JSON.stringify(body).includes("password"));

  const setCookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("session="));

  assert.ok(setCookie);
  assert.match(setCookie, /Max-Age=604800/);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.ok(!/Secure/i.test(setCookie));
  assert.ok(!/Domain=/i.test(setCookie));
  assert.ok(!setCookie.includes("__Secure-"));
});

test("[mocked] duplicate registration returns a normalized 409 conflict", async () => {
  const email = uniqueEmail("duplicate");
  const payload = JSON.stringify({
    email,
    password: "password123",
    displayName: "First User",
  });
  const first = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: payload,
  });

  assert.equal(first.status, 201);

  const duplicate = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: payload,
  });

  assert.equal(duplicate.status, 409);
  assert.equal(await errorCode(duplicate), "CONFLICT");
});

test("[mocked] register rejects client-supplied server-owned fields", async () => {
  const email = uniqueEmail("server-owned");
  const response = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email,
      password: "password123",
      displayName: "Should Not Exist",
      role: "admin",
      active: false,
      operatorId: "operator-1",
      status: "active",
      paymentStatus: "paid",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(await errorCode(response), "VALIDATION_ERROR");

  const login = await fetch(`${server.url}/login`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ email, password: "password123" }),
  });

  assert.equal(login.status, 401);
});

test("[mocked] login returns a usable session and rejects inactive users generically", async () => {
  const email = uniqueEmail("login");
  const registered = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email,
      password: "password123",
      displayName: "Login User",
    }),
  });

  assert.equal(registered.status, 201);

  const login = await fetch(`${server.url}/login`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ email, password: "password123" }),
  });

  assert.equal(login.status, 200);
  assert.equal(stringField(await jsonBody(login), "csrfToken").split(".").length, 3);
  assert.ok(sessionCookie(login));

  const badPassword = await fetch(`${server.url}/login`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ email, password: "wrong-password" }),
  });

  assert.equal(badPassword.status, 401);
  assert.equal(await errorCode(badPassword), "UNAUTHENTICATED");

  const user = memoryDb.user?.find(
    (candidate) => candidate.email === email,
  );

  assert.ok(user, "registered user was not persisted");
  user.active = false;

  const inactive = await fetch(`${server.url}/login`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ email, password: "password123" }),
  });

  assert.equal(inactive.status, 401);
  assert.equal(await errorCode(inactive), "UNAUTHENTICATED");
});

test("[mocked] untrusted or missing origin is rejected with and without a cookie", async () => {
  const noCookie = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers({ origin: UNTRUSTED_ORIGIN }),
    body: JSON.stringify({
      email: uniqueEmail("origin-no-cookie"),
      password: "password123",
      displayName: "Blocked",
    }),
  });

  assert.equal(noCookie.status, 403);
  assert.equal(await errorCode(noCookie), "FORBIDDEN");

  const missingOrigin = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers({ origin: null }),
    body: JSON.stringify({
      email: uniqueEmail("origin-missing"),
      password: "password123",
      displayName: "Blocked",
    }),
  });

  assert.equal(missingOrigin.status, 403);

  const registered = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email: uniqueEmail("origin-with-cookie"),
      password: "password123",
      displayName: "Cookie User",
    }),
  });

  assert.equal(registered.status, 201);

  const withCookie = await fetch(`${server.url}/logout`, {
    method: "POST",
    headers: headers({
      origin: UNTRUSTED_ORIGIN,
      cookie: sessionCookie(registered),
    }),
    body: "{}",
  });

  assert.equal(withCookie.status, 403);
  assert.equal(await errorCode(withCookie), "FORBIDDEN");

  const stillActive = await fetch(`${server.url}/me`, {
    headers: headers({ cookie: sessionCookie(registered) }),
  });

  assert.equal(stillActive.status, 200);
});

test("[mocked] logout validates CSRF before invalidation and clears the session", async () => {
  const registered = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email: uniqueEmail("logout"),
      password: "password123",
      displayName: "Logout User",
    }),
  });

  assert.equal(registered.status, 201);

  const cookie = sessionCookie(registered);
  const csrfToken = stringField(await jsonBody(registered), "csrfToken");

  const missing = await fetch(`${server.url}/logout`, {
    method: "POST",
    headers: headers({ cookie }),
    body: "{}",
  });

  assert.equal(missing.status, 403);
  assert.equal(await errorCode(missing), "FORBIDDEN");

  const invalid = await fetch(`${server.url}/logout`, {
    method: "POST",
    headers: headers({ cookie, csrfToken: "invalid.token.value" }),
    body: "{}",
  });

  assert.equal(invalid.status, 403);

  const stillActive = await fetch(`${server.url}/me`, {
    headers: headers({ cookie }),
  });

  assert.equal(stillActive.status, 200, "invalid CSRF must not end the session");

  const logout = await fetch(`${server.url}/logout`, {
    method: "POST",
    headers: headers({ cookie, csrfToken }),
    body: "{}",
  });

  assert.equal(logout.status, 204);
  assert.equal(await logout.text(), "");
  assert.ok(
    logout.headers
      .getSetCookie()
      .some((value) => value.startsWith("session=")),
  );

  const afterLogout = await fetch(`${server.url}/me`, {
    headers: headers({ cookie }),
  });

  assert.equal(afterLogout.status, 401);
  assert.equal(await errorCode(afterLogout), "UNAUTHENTICATED");
});

test("[mocked] me rejects missing sessions and inactive users", async () => {
  const anonymous = await fetch(`${server.url}/me`, { headers: headers() });

  assert.equal(anonymous.status, 401);
  assert.equal(await errorCode(anonymous), "UNAUTHENTICATED");

  const email = uniqueEmail("me");
  const registered = await fetch(`${server.url}/register`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      email,
      password: "password123",
      displayName: "Me User",
    }),
  });

  assert.equal(registered.status, 201);

  const cookie = sessionCookie(registered);
  const current = await fetch(`${server.url}/me`, {
    headers: headers({ cookie }),
  });

  assert.equal(current.status, 200);
  assert.equal(stringField(await jsonBody(current), "csrfToken").split(".").length, 3);

  const user = memoryDb.user?.find((candidate) => candidate.email === email);

  assert.ok(user);
  user.active = false;

  const inactive = await fetch(`${server.url}/me`, {
    headers: headers({ cookie }),
  });

  assert.equal(inactive.status, 401);
  assert.equal(await errorCode(inactive), "UNAUTHENTICATED");
});

test("[mocked] unsupported native Better Auth endpoints are not reachable", async () => {
  const paths: Array<[string, string]> = [
    ["POST", "/sign-up/email"],
    ["POST", "/sign-in/email"],
    ["GET", "/callback/github"],
    ["POST", "/request-password-reset"],
    ["POST", "/reset-password"],
    ["POST", "/reset-password/token"],
    ["GET", "/get-session"],
    ["POST", "/sign-out"],
    ["POST", "/update-user"],
    ["POST", "/change-password"],
    ["POST", "/delete-user"],
    ["POST", "/list-sessions"],
    ["GET", "/error"],
  ];

  for (const [method, path] of paths) {
    const init: RequestInit = { method, headers: headers() };

    if (method !== "GET") {
      init.body = "{}";
    }

    const response = await fetch(`${server.url}${path}`, init);

    assert.equal(response.status, 404, `${method} ${path} must be unavailable`);
  }

  // Google OAuth endpoints are intentionally reachable under D-18.
  const social = await fetch(`${server.url}/sign-in/social`, {
    method: "POST",
    headers: headers(),
    body: "{}",
    redirect: "manual",
  });
  assert.notEqual(social.status, 404, "POST /sign-in/social must be available");
  const googleCallback = await fetch(`${server.url}/callback/google`, {
    redirect: "manual",
  });
  assert.notEqual(
    googleCallback.status,
    404,
    "GET /callback/google must be available",
  );

  const ok = await fetch(`${server.url}/ok`);

  assert.equal(ok.status, 200);
});

test("[mocked] Google callback query reaches Better Auth through the prefix mount", async () => {
  const response = await fetch(
    `${server.url}/callback/google?code=test-code&state=test-state`,
    { redirect: "manual" },
  );

  const location = response.headers.get("location") ?? "";

  assert.notEqual(response.status, 404);
  assert.ok(location.includes("error="), "callback should redirect with an error code");
  assert.ok(
    !location.includes("error=state_not_found"),
    "state must not be dropped before Better Auth validates it",
  );
  assert.ok(
    location.includes("error=state_mismatch"),
    "state should reach parseState and fail only on the absent verification record",
  );
});

test("[mocked] auth prefix mount does not capture unrelated paths", async () => {
  const origin = new URL(server.url).origin;

  for (const path of ["/api/v1/auth", "/api/v1/auth/", "/api/v1/authok"]) {
    const response = await fetch(`${origin}${path}`, { redirect: "manual" });
    assert.equal(response.status, 404, `${path} must not resolve to an auth endpoint`);
  }

  const unrelated = await fetch(`${origin}/api/v1/health`, {
    redirect: "manual",
  });
  assert.equal(unrelated.status, 404, "unrelated API paths remain outside the auth mount");
});

test("live MongoDB replica-set/Atlas auth flow requires LIVE_MONGODB_URI", {
  skip: process.env.LIVE_MONGODB_URI === undefined,
}, async () => {
  const uri = process.env.LIVE_MONGODB_URI;

  assert.ok(uri);

  const client = new MongoClient(uri);
  await client.connect();

  try {
    const liveServer = await startTestServer(
      mongodbAdapter(client.db(), { client }),
    );

    try {
      const response = await fetch(`${liveServer.url}/register`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          email: uniqueEmail("live"),
          password: "password123",
          displayName: "Live User",
        }),
      });

      assert.equal(response.status, 201);
    } finally {
      await liveServer.close();
    }
  } finally {
    await client.close();
  }
});

after(async () => {
  await server.close();
});
