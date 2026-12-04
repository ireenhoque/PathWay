import assert from "node:assert/strict";
import { test } from "node:test";

import { APIError } from "better-auth/api";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/session-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const { MongoAvailabilityError } = await import("../src/config/mongo.js");
const { createRequireSession } = await import("../src/middleware/session.js");

type JsonBody = { error?: { code?: string; message?: string } };

interface FakeResponse {
  response: import("express").Response;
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
    response: response as unknown as import("express").Response,
    statusCode: () => statusCode,
    body: () => body,
  };
}

function errorCode(value: unknown): string | undefined {
  return (value as JsonBody | undefined)?.error?.code;
}

function asSessionContext(value: unknown): never {
  return value as never;
}

test("[mocked] requireSession accepts an active session", async () => {
  const fake = fakeResponse();
  let nextCalls = 0;
  const context = {
    session: { token: "token" },
    user: { id: "user-1", active: true },
  };
  const request = {} as import("express").Request;

  await createRequireSession(async () => asSessionContext(context))(
    request,
    fake.response,
    () => {
      nextCalls += 1;
    },
  );

  assert.equal(nextCalls, 1);
  assert.equal(fake.statusCode(), 200);
  assert.equal(request.auth, context);
});

test("[mocked] requireSession maps missing sessions to 401", async () => {
  const fake = fakeResponse();

  await createRequireSession(async () => null)(
    {} as import("express").Request,
    fake.response,
    () => {
      assert.fail("next should not be called");
    },
  );

  assert.equal(fake.statusCode(), 401);
  assert.equal(errorCode(fake.body()), "UNAUTHENTICATED");
});

test("[mocked] requireSession maps MongoDB outages to 503", async () => {
  const fake = fakeResponse();

  await createRequireSession(async () => {
    throw new MongoAvailabilityError("database unavailable");
  })(
    {} as import("express").Request,
    fake.response,
    () => {
      assert.fail("next should not be called");
    },
  );

  assert.equal(fake.statusCode(), 503);
  assert.equal(errorCode(fake.body()), "SERVICE_UNAVAILABLE");
});

test("[mocked] requireSession maps unclassified failures to sanitized 500", async () => {
  const fake = fakeResponse();

  await createRequireSession(async () => {
    throw new Error("internal detail must not be exposed");
  })(
    {} as import("express").Request,
    fake.response,
    () => {
      assert.fail("next should not be called");
    },
  );

  assert.equal(fake.statusCode(), 500);
  assert.equal(errorCode(fake.body()), "INTERNAL_SERVER_ERROR");
  assert.ok(!JSON.stringify(fake.body()).includes("internal detail"));
});

test("[mocked] requireSession maps Better Auth 401 errors to 401", async () => {
  const fake = fakeResponse();

  await createRequireSession(async () => {
    throw APIError.fromStatus("UNAUTHORIZED", {
      code: "INVALID_TOKEN",
      message: "invalid token",
    });
  })(
    {} as import("express").Request,
    fake.response,
    () => {
      assert.fail("next should not be called");
    },
  );

  assert.equal(fake.statusCode(), 401);
  assert.equal(errorCode(fake.body()), "UNAUTHENTICATED");
});
