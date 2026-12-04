import assert from "node:assert/strict";
import { test } from "node:test";

import type { Request, Response } from "express";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/rbac-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const {
  createRequireOwnership,
  createRequireRole,
  requireAdmin,
  requireOperator,
} = await import("../src/middleware/rbac.js");

type JsonBody = { error?: { code?: string } };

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
  role?: string;
  userId?: string;
  operatorId?: string;
  resourceOwnerId?: string;
} = {}): Request {
  const auth =
    options.role === undefined
      ? undefined
      : {
          session: { token: "session-token" },
          user: {
            id: options.userId ?? "user-1",
            role: options.role,
            active: true,
            operatorId: options.operatorId ?? null,
          },
        };

  const request = {
    auth,
    params: { resourceId: options.resourceOwnerId ?? "owner-1" },
  };

  return request as unknown as Request;
}

function errorCode(value: unknown): string | undefined {
  return (value as JsonBody | undefined)?.error?.code;
}

async function runGuard(
  guard: ReturnType<typeof createRequireRole>,
  request: Request,
): Promise<{ nextCalls: number; response: FakeResponse }> {
  const response = fakeResponse();
  let nextCalls = 0;

  await guard(request, response.response, () => {
    nextCalls += 1;
  });

  return { nextCalls, response };
}

test("[mocked] requireAdmin allows only the admin role", async () => {
  const allowed = await runGuard(
    requireAdmin,
    fakeRequest({ role: "admin" }),
  );

  assert.equal(allowed.nextCalls, 1);

  for (const role of ["passenger", "operator"]) {
    const denied = await runGuard(requireAdmin, fakeRequest({ role }));

    assert.equal(denied.nextCalls, 0);
    assert.equal(denied.response.statusCode(), 403);
    assert.equal(errorCode(denied.response.body()), "FORBIDDEN");
  }
});

test("[mocked] requireOperator requires operatorId and does not grant Admin trip-management access", async () => {
  const operator = await runGuard(
    requireOperator,
    fakeRequest({ role: "operator", operatorId: "operator-1" }),
  );
  const unlinkedOperator = await runGuard(
    requireOperator,
    fakeRequest({ role: "operator" }),
  );
  const blankOperator = await runGuard(
    requireOperator,
    fakeRequest({ role: "operator", operatorId: "   " }),
  );
  const admin = await runGuard(requireAdminOrOperator(), fakeRequest({ role: "admin" }));

  assert.equal(operator.nextCalls, 1);
  assert.equal(unlinkedOperator.nextCalls, 0);
  assert.equal(unlinkedOperator.response.statusCode(), 403);
  assert.equal(errorCode(unlinkedOperator.response.body()), "FORBIDDEN");
  assert.equal(blankOperator.nextCalls, 0);
  assert.equal(blankOperator.response.statusCode(), 403);
  assert.equal(errorCode(blankOperator.response.body()), "FORBIDDEN");

  const adminAsOperator = await runGuard(
    requireOperator,
    fakeRequest({ role: "admin" }),
  );

  assert.equal(adminAsOperator.nextCalls, 0);
  assert.equal(adminAsOperator.response.statusCode(), 403);
  assert.equal(admin.nextCalls, 1);
});

function requireAdminOrOperator(): ReturnType<typeof createRequireRole> {
  return createRequireRole(["admin", "operator"]);
}

test("[mocked] ownership guard accepts a caller's own operator resource", async () => {
  const guard = createRequireOwnership({
    owner: "operator",
    resolveOwnerId: (request) => request.params.resourceId as string,
  });
  const result = await runGuard(
    guard,
    fakeRequest({
      role: "operator",
      operatorId: "operator-1",
      resourceOwnerId: "operator-1",
    }),
  );

  assert.equal(result.nextCalls, 1);
  assert.equal(result.response.statusCode(), 200);
});

test("[mocked] ownership guard hides another operator's resource when configured", async () => {
  const hidden = createRequireOwnership({
    owner: "operator",
    resolveOwnerId: (request) => request.params.resourceId as string,
    denyAsNotFound: true,
  });
  const result = await runGuard(
    hidden,
    fakeRequest({
      role: "operator",
      operatorId: "operator-1",
      resourceOwnerId: "operator-2",
    }),
  );

  assert.equal(result.nextCalls, 0);
  assert.equal(result.response.statusCode(), 404);
  assert.equal(errorCode(result.response.body()), "NOT_FOUND");
});

test("[mocked] ownership guard denies wrong roles and missing linkage", async () => {
  const guard = createRequireOwnership({
    owner: "operator",
    resolveOwnerId: (request) => request.params.resourceId as string,
  });

  const passenger = await runGuard(
    guard,
    fakeRequest({ role: "passenger", resourceOwnerId: "operator-1" }),
  );
  const unlinkedOperator = await runGuard(
    guard,
    fakeRequest({ role: "operator", resourceOwnerId: "operator-1" }),
  );
  const admin = await runGuard(
    guard,
    fakeRequest({ role: "admin", resourceOwnerId: "operator-1" }),
  );

  assert.equal(passenger.nextCalls, 0);
  assert.equal(passenger.response.statusCode(), 403);
  assert.equal(unlinkedOperator.nextCalls, 0);
  assert.equal(unlinkedOperator.response.statusCode(), 403);
  assert.equal(admin.nextCalls, 0);
  assert.equal(admin.response.statusCode(), 403);
});

test("[mocked] ownership guard allows an admin only when explicitly enabled", async () => {
  const guard = createRequireOwnership({
    owner: "operator",
    resolveOwnerId: (request) => request.params.resourceId as string,
    allowAdmin: true,
  });
  const result = await runGuard(
    guard,
    fakeRequest({ role: "admin", resourceOwnerId: "operator-1" }),
  );

  assert.equal(result.nextCalls, 1);
  assert.equal(result.response.statusCode(), 200);
});

test("[mocked] user ownership guard enforces passenger identity", async () => {
  const guard = createRequireOwnership({
    owner: "user",
    resolveOwnerId: (request) => request.params.resourceId as string,
  });

  const own = await runGuard(
    guard,
    fakeRequest({ role: "passenger", userId: "user-1", resourceOwnerId: "user-1" }),
  );
  const other = await runGuard(
    guard,
    fakeRequest({ role: "passenger", userId: "user-1", resourceOwnerId: "user-2" }),
  );
  const operator = await runGuard(
    guard,
    fakeRequest({
      role: "operator",
      userId: "user-1",
      operatorId: "operator-1",
      resourceOwnerId: "user-1",
    }),
  );

  assert.equal(own.nextCalls, 1);
  assert.equal(other.nextCalls, 0);
  assert.equal(other.response.statusCode(), 403);
  assert.equal(operator.nextCalls, 0);
  assert.equal(operator.response.statusCode(), 403);
});
