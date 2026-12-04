import assert from "node:assert/strict";
import { test } from "node:test";

import type { Request, Response } from "express";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/origin-middleware-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const { createRequireTrustedOrigin } = await import(
  "../src/middleware/origin.js"
);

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

function fakeRequest(headersMap: Record<string, string>): Request {
  const normalized = new Map<string, string>(
    Object.entries(headersMap).map(([key, value]) => [key.toLowerCase(), value]),
  );

  return {
    get(name: string) {
      return normalized.get(name.toLowerCase());
    },
  } as unknown as Request;
}

function errorCode(value: unknown): string | undefined {
  return (value as { error?: { code?: string } } | undefined)?.error?.code;
}

test("[mocked] origin middleware accepts trusted Origin and Referer fallback", async () => {
  const guard = createRequireTrustedOrigin(
    ["http://localhost:3000", "https://app.example.com"],
    "http://localhost:4000",
  );

  for (const requestHeaders of [
    { origin: "http://localhost:3000" },
    { origin: "https://app.example.com" },
    { referer: "https://app.example.com/admin/users?page=1" },
    { origin: "null", "sec-fetch-site": "same-origin" },
  ]) {
    const trustedGuard =
      requestHeaders["sec-fetch-site"] === "same-origin"
        ? createRequireTrustedOrigin(
            ["http://localhost:3000", "http://localhost:4000"],
            "http://localhost:4000",
          )
        : guard;
    const fake = fakeResponse();
    let nextCalls = 0;

    await trustedGuard(fakeRequest(requestHeaders), fake.response, () => {
      nextCalls += 1;
    });

    assert.equal(nextCalls, 1);
    assert.equal(fake.statusCode(), 200);
  }
});

test("[mocked] origin middleware rejects untrusted, missing, or malformed origins", async () => {
  const guard = createRequireTrustedOrigin(
    ["http://localhost:3000"],
    "http://localhost:4000",
  );

  for (const requestHeaders of [
    {},
    { origin: "http://evil.example" },
    { origin: "null" },
    { origin: "null", "sec-fetch-site": "cross-site" },
    { origin: "not-a-valid-url" },
    { referer: "http://evil.example/attack" },
  ]) {
    const fake = fakeResponse();

    await guard(fakeRequest(requestHeaders), fake.response, () => {
      assert.fail("next should not be called");
    });

    assert.equal(fake.statusCode(), 403);
    assert.equal(errorCode(fake.body()), "FORBIDDEN");
  }
});
