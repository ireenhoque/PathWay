import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { after, test } from "node:test";

import type { Request } from "express";

import type { SessionContext } from "../src/middleware/session.js";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/admin-routes-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const { createApp } = await import("../src/app.js");
const { issueCsrfToken } = await import("../src/config/csrf-token.js");
const { createRequireCsrfToken } = await import("../src/middleware/csrf.js");
const { createRequireTrustedOrigin } = await import(
  "../src/middleware/origin.js"
);
const { createRequireSession } = await import("../src/middleware/session.js");
const { AccountService } = await import("../src/services/account-service.js");
const {
  MemoryAccountStore,
  createMemoryAccountData,
} = await import("./support/memory-account-store.js");

const SECRET = process.env.SESSION_SECRET;
const TRUSTED_ORIGIN = "http://localhost:3000";
const UNTRUSTED_ORIGIN = "http://evil.example";

interface TestHarness {
  url: string;
  data: ReturnType<typeof createMemoryAccountData>;
  store: InstanceType<typeof MemoryAccountStore>;
  service: InstanceType<typeof AccountService>;
  issueSession(userId: string): { cookie: string; csrfToken: string };
  close(): Promise<void>;
}

async function startHarness(): Promise<TestHarness> {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);

  const verifyMemorySession = async (
    request: Request,
  ): Promise<SessionContext | null> => {
    const cookieHeader = request.headers.cookie;

    if (typeof cookieHeader !== "string") {
      return null;
    }

    const match = /(?:^|;\s*)session=([^;]+)/.exec(cookieHeader);
    const token = match?.[1];

    if (token === undefined) {
      return null;
    }

    const session = data.sessions.find((candidate) => candidate.token === token);

    if (session === undefined) {
      return null;
    }

    const user = data.users.find((candidate) => candidate.id === session.userId);

    if (user === undefined || !user.active) {
      return null;
    }

    return {
      session: { token: session.token },
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        active: user.active,
        operatorId: user.operatorId,
        phone: user.phone,
      },
    } as unknown as SessionContext;
  };

  const app = createApp({
    adminRouter: {
      service,
      sessionGuard: createRequireSession(verifyMemorySession),
      csrfGuard: createRequireCsrfToken(undefined, SECRET),
      originGuard: createRequireTrustedOrigin(
        [TRUSTED_ORIGIN],
        "http://localhost:4000",
      ),
    },
  });

  const server: Server = app.listen(0);
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("Admin route test server did not bind an ephemeral port");
  }

  return {
    url: `http://127.0.0.1:${address.port}/api/v1`,
    data,
    store,
    service,
    issueSession(userId: string) {
      const token = `session-${randomUUID()}`;

      data.sessions.push({ token, userId });

      return {
        cookie: `session=${token}`,
        csrfToken: issueCsrfToken(token, SECRET),
      };
    },
    close: async () => {
      server.close();
      await once(server, "close");
    },
  };
}

function seedUser(
  harness: TestHarness,
  role: "passenger" | "operator" | "admin",
  options: { active?: boolean; operatorId?: string | null } = {},
): string {
  const id = randomUUID();

  harness.data.users.push({
    id,
    email: `${role}-${id}@example.test`,
    name: `${role} user`,
    role,
    active: options.active ?? true,
    phone: null,
    operatorId: options.operatorId ?? null,
  });

  return id;
}

function requestHeaders(options: {
  origin?: string | null;
  cookie?: string;
  csrfToken?: string;
} = {}): Headers {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json",
  });

  if (options.origin !== null) {
    headers.set("Origin", options.origin ?? TRUSTED_ORIGIN);
  }

  if (options.cookie !== undefined) {
    headers.set("Cookie", options.cookie);
  }

  if (options.csrfToken !== undefined) {
    headers.set("X-CSRF-Token", options.csrfToken);
  }

  return headers;
}

async function readJson(response: Response): Promise<unknown> {
  return response.json();
}

function errorCode(body: unknown): string | undefined {
  return (body as { error?: { code?: string } } | undefined)?.error?.code;
}

const harness = await startHarness();

after(async () => {
  await harness.close();
});

test("[mocked] admin routes reject unauthenticated, inactive, and non-admin callers", async () => {
  const passengerId = seedUser(harness, "passenger");
  const operatorUserId = seedUser(harness, "operator", {
    operatorId: "operator-1",
  });
  const inactiveAdminId = seedUser(harness, "admin", { active: false });

  const passengerAuth = harness.issueSession(passengerId);
  const operatorAuth = harness.issueSession(operatorUserId);
  const inactiveAdminAuth = harness.issueSession(inactiveAdminId);

  const anonymousGet = await fetch(`${harness.url}/admin/users`);
  assert.equal(anonymousGet.status, 401);
  assert.equal(anonymousGet.headers.get("Cache-Control"), "no-store");
  assert.equal(errorCode(await readJson(anonymousGet)), "UNAUTHENTICATED");

  const inactiveGet = await fetch(`${harness.url}/admin/users`, {
    headers: requestHeaders({ cookie: inactiveAdminAuth.cookie }),
  });
  assert.equal(inactiveGet.status, 401);
  assert.equal(errorCode(await readJson(inactiveGet)), "UNAUTHENTICATED");

  for (const auth of [passengerAuth, operatorAuth]) {
    const listUsers = await fetch(`${harness.url}/admin/users`, {
      headers: requestHeaders({ cookie: auth.cookie }),
    });
    assert.equal(listUsers.status, 403);
    assert.equal(errorCode(await readJson(listUsers)), "FORBIDDEN");

    const listOperators = await fetch(`${harness.url}/admin/operators`, {
      headers: requestHeaders({ cookie: auth.cookie }),
    });
    assert.equal(listOperators.status, 403);

    const promote = await fetch(`${harness.url}/admin/operators`, {
      method: "POST",
      headers: requestHeaders({
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
      }),
      body: JSON.stringify({ userId: passengerId, companyName: "Bus Co" }),
    });
    assert.equal(promote.status, 403);

    const patchUser = await fetch(`${harness.url}/admin/users/${passengerId}`, {
      method: "PATCH",
      headers: requestHeaders({
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
      }),
      body: JSON.stringify({ active: false }),
    });
    assert.equal(patchUser.status, 403);

    const patchOperator = await fetch(`${harness.url}/admin/operators/op-1`, {
      method: "PATCH",
      headers: requestHeaders({
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
      }),
      body: JSON.stringify({ active: false }),
    });
    assert.equal(patchOperator.status, 403);
  }
});

test("[mocked] admin mutations require trusted Origin and valid session-bound X-CSRF-Token", async () => {
  const adminId = seedUser(harness, "admin");
  const passengerId = seedUser(harness, "passenger");
  const otherAdminId = seedUser(harness, "admin");
  const adminAuth = harness.issueSession(adminId);
  const otherAuth = harness.issueSession(otherAdminId);

  const untrustedOrigin = await fetch(
    `${harness.url}/admin/users/${passengerId}`,
    {
      method: "PATCH",
      headers: requestHeaders({
        origin: UNTRUSTED_ORIGIN,
        cookie: adminAuth.cookie,
        csrfToken: adminAuth.csrfToken,
      }),
      body: JSON.stringify({ active: false }),
    },
  );
  assert.equal(untrustedOrigin.status, 403);
  assert.equal(errorCode(await readJson(untrustedOrigin)), "FORBIDDEN");

  const missingOrigin = await fetch(
    `${harness.url}/admin/operators`,
    {
      method: "POST",
      headers: requestHeaders({
        origin: null,
        cookie: adminAuth.cookie,
        csrfToken: adminAuth.csrfToken,
      }),
      body: JSON.stringify({ userId: passengerId, companyName: "Bus Co" }),
    },
  );
  assert.equal(missingOrigin.status, 403);

  const missingCsrf = await fetch(`${harness.url}/admin/operators`, {
    method: "POST",
    headers: requestHeaders({ cookie: adminAuth.cookie }),
    body: JSON.stringify({ userId: passengerId, companyName: "Bus Co" }),
  });
  assert.equal(missingCsrf.status, 403);

  const wrongSessionCsrf = await fetch(
    `${harness.url}/admin/users/${passengerId}`,
    {
      method: "PATCH",
      headers: requestHeaders({
        cookie: adminAuth.cookie,
        csrfToken: otherAuth.csrfToken,
      }),
      body: JSON.stringify({ active: false }),
    },
  );
  assert.equal(wrongSessionCsrf.status, 403);
});

test("[mocked] admin routes enforce validation, JSON syntax errors, and 404 envelopes", async () => {
  const adminId = seedUser(harness, "admin");
  const passengerId = seedUser(harness, "passenger");
  const adminAuth = harness.issueSession(adminId);

  const malformedJson = await fetch(
    `${harness.url}/admin/users/${passengerId}`,
    {
      method: "PATCH",
      headers: requestHeaders({
        cookie: adminAuth.cookie,
        csrfToken: adminAuth.csrfToken,
      }),
      body: "{bad-json",
    },
  );
  assert.equal(malformedJson.status, 400);
  assert.equal(errorCode(await readJson(malformedJson)), "VALIDATION_ERROR");

  const unknownKey = await fetch(
    `${harness.url}/admin/users/${passengerId}`,
    {
      method: "PATCH",
      headers: requestHeaders({
        cookie: adminAuth.cookie,
        csrfToken: adminAuth.csrfToken,
      }),
      body: JSON.stringify({ active: false, role: "admin" }),
    },
  );
  assert.equal(unknownKey.status, 400);
  assert.equal(errorCode(await readJson(unknownKey)), "VALIDATION_ERROR");

  const emptyPatch = await fetch(`${harness.url}/admin/operators/op-1`, {
    method: "PATCH",
    headers: requestHeaders({
      cookie: adminAuth.cookie,
      csrfToken: adminAuth.csrfToken,
    }),
    body: JSON.stringify({}),
  });
  assert.equal(emptyPatch.status, 400);
  assert.equal(errorCode(await readJson(emptyPatch)), "VALIDATION_ERROR");

  const missingUser = await fetch(`${harness.url}/admin/users/does-not-exist`, {
    method: "PATCH",
    headers: requestHeaders({
      cookie: adminAuth.cookie,
      csrfToken: adminAuth.csrfToken,
    }),
    body: JSON.stringify({ active: false }),
  });
  assert.equal(missingUser.status, 404);
  assert.equal(errorCode(await readJson(missingUser)), "NOT_FOUND");

  const unknownEndpoint = await fetch(`${harness.url}/nonexistent-route`);
  assert.equal(unknownEndpoint.status, 404);
  assert.equal(unknownEndpoint.headers.get("Cache-Control"), "no-store");
  assert.equal(errorCode(await readJson(unknownEndpoint)), "NOT_FOUND");
});

test("[mocked] admin routes support listing, operator promotion, linked deactivation, and immediate session invalidation", async () => {
  const adminId = seedUser(harness, "admin");
  const passengerId = seedUser(harness, "passenger");
  const adminAuth = harness.issueSession(adminId);
  const passengerAuth = harness.issueSession(passengerId);
  const bookingsSnapshot = structuredClone(harness.data.bookings);
  const ticketsSnapshot = structuredClone(harness.data.tickets);

  const usersResponse = await fetch(`${harness.url}/admin/users`, {
    headers: requestHeaders({ cookie: adminAuth.cookie }),
  });
  assert.equal(usersResponse.status, 200);
  assert.equal(usersResponse.headers.get("Cache-Control"), "no-store");
  const usersBody = (await readJson(usersResponse)) as Array<
    Record<string, unknown>
  >;
  const listedPassenger = usersBody.find((user) => user.id === passengerId);
  assert.ok(listedPassenger);
  assert.equal("operatorId" in listedPassenger, false);

  const promoteResponse = await fetch(`${harness.url}/admin/operators`, {
    method: "POST",
    headers: requestHeaders({
      cookie: adminAuth.cookie,
      csrfToken: adminAuth.csrfToken,
    }),
    body: JSON.stringify({
      userId: passengerId,
      companyName: "Desh Travels",
    }),
  });
  assert.equal(promoteResponse.status, 201);
  const promotedOperator = (await readJson(promoteResponse)) as Record<
    string,
    unknown
  >;
  const operatorId = String(promotedOperator.id);
  assert.equal(promotedOperator.userId, passengerId);
  assert.equal(promotedOperator.companyName, "Desh Travels");
  assert.equal(promotedOperator.active, true);

  // Old passenger session was revoked on promotion.
  assert.equal(
    harness.data.sessions.some((session) => session.userId === passengerId),
    false,
  );
  void passengerAuth;

  const operatorsList = await fetch(`${harness.url}/admin/operators`, {
    headers: requestHeaders({ cookie: adminAuth.cookie }),
  });
  assert.equal(operatorsList.status, 200);
  const operatorsBody = (await readJson(operatorsList)) as Array<
    Record<string, unknown>
  >;
  assert.ok(operatorsBody.some((operator) => operator.id === operatorId));

  // Deactivate via operator endpoint; linked user is deactivated and sessions deleted.
  harness.issueSession(passengerId);
  const deactivateOperator = await fetch(
    `${harness.url}/admin/operators/${operatorId}`,
    {
      method: "PATCH",
      headers: requestHeaders({
        cookie: adminAuth.cookie,
        csrfToken: adminAuth.csrfToken,
      }),
      body: JSON.stringify({ active: false }),
    },
  );
  assert.equal(deactivateOperator.status, 200);
  const deactivatedBody = (await readJson(deactivateOperator)) as Record<
    string,
    unknown
  >;
  assert.equal(deactivatedBody.active, false);
  assert.equal(
    (await harness.store.findUserById(passengerId))?.active,
    false,
  );
  assert.equal(
    harness.data.sessions.some((session) => session.userId === passengerId),
    false,
  );
  assert.deepEqual(harness.data.bookings, bookingsSnapshot);
  assert.deepEqual(harness.data.tickets, ticketsSnapshot);

  // Reactivate via user endpoint.
  const reactivateUser = await fetch(
    `${harness.url}/admin/users/${passengerId}`,
    {
      method: "PATCH",
      headers: requestHeaders({
        cookie: adminAuth.cookie,
        csrfToken: adminAuth.csrfToken,
      }),
      body: JSON.stringify({ active: true }),
    },
  );
  assert.equal(reactivateUser.status, 200);
  const reactivatedBody = (await readJson(reactivateUser)) as Record<
    string,
    unknown
  >;
  assert.equal(reactivatedBody.active, true);
  assert.equal(reactivatedBody.operatorId, operatorId);
  assert.equal((await harness.store.findOperatorById(operatorId))?.active, true);
});

test("[mocked] admin routes reject self-deactivation and last-active-admin deactivation with 409 CONFLICT", async () => {
  const exclusiveHarness = await startHarness();

  try {
    const soleAdminId = seedUser(exclusiveHarness, "admin");
    const soleAdminAuth = exclusiveHarness.issueSession(soleAdminId);

    // Self-deactivation rejected with 409 CONFLICT.
    const selfDeactivate = await fetch(
      `${exclusiveHarness.url}/admin/users/${soleAdminId}`,
      {
        method: "PATCH",
        headers: requestHeaders({
          cookie: soleAdminAuth.cookie,
          csrfToken: soleAdminAuth.csrfToken,
        }),
        body: JSON.stringify({ active: false }),
      },
    );
    assert.equal(selfDeactivate.status, 409);
    assert.equal(errorCode(await readJson(selfDeactivate)), "CONFLICT");

    // Existing session still works because deactivation did not happen.
    const stillWorks = await fetch(`${exclusiveHarness.url}/admin/users`, {
      headers: requestHeaders({ cookie: soleAdminAuth.cookie }),
    });
    assert.equal(stillWorks.status, 200);

    // Second admin can be deactivated while soleAdmin remains active.
    const secondAdminId = seedUser(exclusiveHarness, "admin");
    const secondAdminAuth = exclusiveHarness.issueSession(secondAdminId);

    const deactivateSecond = await fetch(
      `${exclusiveHarness.url}/admin/users/${secondAdminId}`,
      {
        method: "PATCH",
        headers: requestHeaders({
          cookie: soleAdminAuth.cookie,
          csrfToken: soleAdminAuth.csrfToken,
        }),
        body: JSON.stringify({ active: false }),
      },
    );
    assert.equal(deactivateSecond.status, 200);

    // Second admin's existing session is immediately rejected.
    const secondAfterDeactivate = await fetch(
      `${exclusiveHarness.url}/admin/users`,
      {
        headers: requestHeaders({ cookie: secondAdminAuth.cookie }),
      },
    );
    assert.equal(secondAfterDeactivate.status, 401);
  } finally {
    await exclusiveHarness.close();
  }
});

test("[mocked] createApp enforces auth readiness before delegating to authHandler and skips readiness for /health and /auth/ok", async () => {
  let readinessCalls = 0;
  let authHandlerCalls = 0;
  let readinessShouldFail = true;
  let authRequest: { baseUrl: string; url: string; originalUrl: string } | null = null;

  function reconstructUrl(captured: {
    baseUrl: string;
    url: string;
    originalUrl: string;
  }): string {
    const base = captured.baseUrl;
    const original = captured.originalUrl;

    if (!base || !original) {
      return base ? base + captured.url : captured.url;
    }

    if (base + captured.url === original) {
      return base + captured.url;
    }

    const pathPart = original.split("?")[0] ?? "";

    return pathPart.slice(-1) === "/" ? base + captured.url : base;
  }

  const app = createApp({
    adminRouter: {
      service: harness.service,
      sessionGuard: createRequireSession(async () => null),
      csrfGuard: createRequireCsrfToken(undefined, SECRET),
      originGuard: createRequireTrustedOrigin(
        [TRUSTED_ORIGIN],
        "http://localhost:4000",
      ),
    },
    ensureAuthReady: async () => {
      readinessCalls += 1;
      if (readinessShouldFail) {
        throw new Error("simulated MongoDB outage");
      }
    },
    authHandler: (request, response) => {
      authHandlerCalls += 1;
      authRequest = {
        baseUrl: request.baseUrl,
        url: request.url,
        originalUrl: request.originalUrl,
      };
      response.status(200).json({ ok: true });
    },
  });

  const server: Server = app.listen(0);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.equal(readinessCalls, 0);
    assert.equal(authHandlerCalls, 0);

    const okSmoke = await fetch(`${baseUrl}/auth/ok`);
    assert.equal(okSmoke.status, 200);
    assert.equal(readinessCalls, 0);
    assert.equal(authHandlerCalls, 1);

    const unavailable = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({ email: "a@b.test", password: "password123" }),
    });
    assert.equal(unavailable.status, 503);
    assert.equal(errorCode(await readJson(unavailable)), "SERVICE_UNAVAILABLE");
    assert.equal(readinessCalls, 1);
    assert.equal(authHandlerCalls, 1);

    readinessShouldFail = false;
    const ready = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({ email: "a@b.test", password: "password123" }),
    });
    assert.equal(ready.status, 200);
    assert.equal(readinessCalls, 2);
    assert.equal(authHandlerCalls, 2);

    const callback = await fetch(
      `${baseUrl}/auth/callback/google?code=test-code&state=test-state`,
      { redirect: "manual" },
    );
    assert.equal(callback.status, 200);
    assert.equal(authHandlerCalls, 3);
    assert.ok(authRequest);

    const reconstructed = reconstructUrl(authRequest);

    assert.ok(reconstructed.includes("/api/v1/auth/callback/google"));
    assert.ok(reconstructed.includes("code=test-code"));
    assert.ok(reconstructed.includes("state=test-state"));
  } finally {
    server.close();
    await once(server, "close");
  }
});
