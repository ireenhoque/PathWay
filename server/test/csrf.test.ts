import assert from "node:assert/strict";
import { test } from "node:test";

import type { Request, Response } from "express";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/csrf-middleware-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const { issueCsrfToken } = await import("../src/config/csrf-token.js");
const { createRequireCsrfToken } = await import("../src/middleware/csrf.js");

const SECRET = "test-secret-with-at-least-32-characters";
const SESSION_TOKEN = "current-session-token";

interface FakeResponse {
  response: Response;
  statusCode(): number;
  body(): unknown;
}

function fakeResponse(): FakeResponse {
  let statusCode = 200;
  let body: unknown;

  const response = {
    status(code: number) {
      statusCode = code;
      return response;
    },
    json(value: unknown) {
      body = value;
      return response;
    },
  };

  return {
    response: response as unknown as Response,
    statusCode: () => statusCode,
    body: () => body,
  };
}

function fakeRequest(options: {
  authenticated?: boolean;
  token?: string | undefined;
} = {}): Request {
  const headers = new Headers();

  if (options.token !== undefined) {
    headers.set("X-CSRF-Token", options.token);
  }

  const request = {
    headers,
    header(name: string) {
      return headers.get(name) ?? undefined;
    },
    ...(options.authenticated === false
      ? {}
      : { auth: { session: { token: SESSION_TOKEN } } }),
  };

  return request as unknown as Request;
}

function errorCode(value: unknown): string | undefined {
  const body = value as { error?: { code?: string } } | undefined;

  return body?.error?.code;
}

test("[mocked] Express CSRF middleware accepts a valid session-bound token", async () => {
  const fake = fakeResponse();
  let nextCalls = 0;
  const token = issueCsrfToken(SESSION_TOKEN, SECRET);

  await createRequireCsrfToken(undefined, SECRET)(
    fakeRequest({ token }),
    fake.response,
    () => {
      nextCalls += 1;
    },
  );

  assert.equal(nextCalls, 1);
  assert.equal(fake.statusCode(), 200);
});

test("[mocked] Express CSRF middleware rejects missing and invalid tokens", async () => {
  for (const token of [undefined, "", "invalid.token.value"]) {
    const fake = fakeResponse();

    await createRequireCsrfToken(undefined, SECRET)(
      fakeRequest({ token }),
      fake.response,
      () => {
        assert.fail("next should not be called");
      },
    );

    assert.equal(fake.statusCode(), 403);
    assert.equal(errorCode(fake.body()), "FORBIDDEN");
  }
});

test("[mocked] Express CSRF middleware rejects a token from another session", async () => {
  const fake = fakeResponse();
  const token = issueCsrfToken("a-different-session", SECRET);

  await createRequireCsrfToken(undefined, SECRET)(
    fakeRequest({ token }),
    fake.response,
    () => {
      assert.fail("next should not be called");
    },
  );

  assert.equal(fake.statusCode(), 403);
});

test("[mocked] Express CSRF middleware requires an authenticated session", async () => {
  const fake = fakeResponse();
  const token = issueCsrfToken(SESSION_TOKEN, SECRET);

  await createRequireCsrfToken(undefined, SECRET)(
    fakeRequest({ authenticated: false, token }),
    fake.response,
    () => {
      assert.fail("next should not be called");
    },
  );

  assert.equal(fake.statusCode(), 401);
  assert.equal(errorCode(fake.body()), "UNAUTHENTICATED");
});
