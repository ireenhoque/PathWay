import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { test } from "node:test";

import type { Request } from "express";
import { MongoClient, ObjectId } from "mongodb";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { hashPassword } from "better-auth/crypto";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import express from "express";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/mongo-lifecycle-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.SESSION_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const { ensureCanonicalAuthIndexes } = await import("../src/config/indexes.js");
const { createRequireCsrfToken } = await import("../src/middleware/csrf.js");
const { createRequireTrustedOrigin } = await import(
  "../src/middleware/origin.js"
);
const { createRequireSession, isActiveSession } = await import(
  "../src/middleware/session.js"
);
const { authAliasPlugin } = await import("../src/plugins/auth-aliases.js");
const { MongoAccountStore } = await import(
  "../src/repositories/mongo-account-store.js"
);
const { createAdminRouter } = await import("../src/routes/admin.js");
const { AccountService, isAccountError } = await import(
  "../src/services/account-service.js"
);

const SECRET = process.env.SESSION_SECRET;
const TRUSTED_ORIGIN = "http://localhost:3000";
const AUTH_BASE_PATH = "/api/v1/auth";

function sessionCookie(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("session="));

  assert.ok(cookie, "response did not set session cookie");

  return cookie.split(";", 1)[0] ?? "";
}

function headers(options: { cookie?: string; csrfToken?: string } = {}): Headers {
  const result = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json",
    Origin: TRUSTED_ORIGIN,
  });

  if (options.cookie !== undefined) {
    result.set("Cookie", options.cookie);
  }

  if (options.csrfToken !== undefined) {
    result.set("X-CSRF-Token", options.csrfToken);
  }

  return result;
}

test(
  "live MongoDB concurrent admin bootstrap: shared guard serialization, failure recovery, and untrimmed password login",
  { skip: process.env.LIVE_MONGODB_URI === undefined },
  async () => {
    const uri = process.env.LIVE_MONGODB_URI;

    assert.ok(uri);

    const client = new MongoClient(uri);
    await client.connect();

    const database = client.db();
    const store = new MongoAccountStore(database, client);
    const service = new AccountService(store);
    const createdUserIds: ObjectId[] = [];
    let createdAdmin = false;

    const auth = betterAuth({
      baseURL: "http://localhost:4000",
      basePath: AUTH_BASE_PATH,
      secret: SECRET,
      database: mongodbAdapter(database, { client }),
      plugins: [authAliasPlugin({ basePath: AUTH_BASE_PATH })],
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
      trustedOrigins: [TRUSTED_ORIGIN],
      disabledPaths: ["/sign-up/email", "/sign-in/email"],
    });

    const app = express();
    app.use(`${AUTH_BASE_PATH}/*splat`, toNodeHandler(auth));

    const server: Server = app.listen(0);
    await once(server, "listening");
    const address = server.address();

    assert.ok(address !== null && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    const prevEmail = process.env.ADMIN_EMAIL;
    const prevPass = process.env.ADMIN_PASSWORD;
    const prevName = process.env.ADMIN_DISPLAY_NAME;

    try {
      await ensureCanonicalAuthIndexes(database);

      // Only run full concurrent bootstrap creation when the isolated test DB has no existing Admin.
      if ((await store.findAnyAdmin()) === null) {
        const conflictUserId = new ObjectId();
        const conflictEmail = `live-conflict-${randomUUID()}@example.test`;
        createdUserIds.push(conflictUserId);

        await database.collection("user").insertOne({
          _id: conflictUserId,
          name: "Existing Passenger",
          email: conflictEmail,
          emailVerified: false,
          image: null,
          role: "passenger",
          active: true,
          operatorId: null,
          phone: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        // 1. Failed bootstrap must roll back without permanently blocking retries.
        process.env.ADMIN_EMAIL = conflictEmail;
        process.env.ADMIN_PASSWORD = "  live-admin-pass  ";
        process.env.ADMIN_DISPLAY_NAME = "Live Concurrent Admin";

        await assert.rejects(
          () => service.bootstrapAdmin(),
          (error: unknown) =>
            isAccountError(error) &&
            error.status === 409 &&
            error.code === "CONFLICT",
        );
        assert.equal(await store.findAnyAdmin(), null);

        // 2. Concurrent bootstrap attempts serialize via shared guard and create one Admin only.
        const adminEmail = `live-concurrent-admin-${randomUUID()}@example.test`;
        const spacedPassword = "  live-admin-pass  ";
        process.env.ADMIN_EMAIL = adminEmail;
        process.env.ADMIN_PASSWORD = spacedPassword;
        process.env.ADMIN_DISPLAY_NAME = "Live Concurrent Admin";

        const results = await Promise.all([
          new AccountService(new MongoAccountStore(database, client)).bootstrapAdmin(),
          new AccountService(new MongoAccountStore(database, client)).bootstrapAdmin(),
          new AccountService(new MongoAccountStore(database, client)).bootstrapAdmin(),
        ]);

        const created = results.filter((item) => item.status === "created");
        const existing = results.filter((item) => item.status === "existing");

        assert.equal(created.length, 1);
        assert.equal(existing.length, 2);
        assert.equal(new Set(results.map((item) => item.user.id)).size, 1);

        createdAdmin = true;
        const adminObjectId = new ObjectId(created[0]!.user.id);
        createdUserIds.push(adminObjectId);

        assert.equal(
          await database.collection("user").countDocuments({ role: "admin" }),
          1,
        );
        assert.equal(
          await database
            .collection("account")
            .countDocuments({ userId: adminObjectId }),
          1,
        );

        // 3. Exact untrimmed password logs in; trimmed password fails.
        const exactLogin = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            email: adminEmail,
            password: spacedPassword,
          }),
        });
        assert.equal(exactLogin.status, 200);

        const trimmedLogin = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            email: adminEmail,
            password: spacedPassword.trim(),
          }),
        });
        assert.equal(trimmedLogin.status, 401);
      }
    } finally {
      if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = prevEmail;
      if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prevPass;
      if (prevName === undefined) delete process.env.ADMIN_DISPLAY_NAME;
      else process.env.ADMIN_DISPLAY_NAME = prevName;

      await new Promise<void>((resolve) => server.close(() => resolve()));

      if (createdUserIds.length > 0) {
        await database
          .collection("session")
          .deleteMany({ userId: { $in: createdUserIds } })
          .catch(() => undefined);
        await database
          .collection("account")
          .deleteMany({ userId: { $in: createdUserIds } })
          .catch(() => undefined);
        await database
          .collection("user")
          .deleteMany({ _id: { $in: createdUserIds } })
          .catch(() => undefined);
      }

      if (createdAdmin) {
        await database
          .collection("bootstrapLocks")
          .deleteMany({
            _id: { $in: ["admin-bootstrap", "admin-lifecycle-guard"] } as never,
          })
          .catch(() => undefined);
      }

      await client.close();
    }
  },
);

test(
  "live MongoDB replica-set lifecycle: indexes, bootstrap, RBAC, promotion, deactivation, and last-admin transaction guard",
  { skip: process.env.LIVE_MONGODB_URI === undefined },
  async () => {
    const uri = process.env.LIVE_MONGODB_URI;

    assert.ok(uri);

    const client = new MongoClient(uri);
    await client.connect();

    const database = client.db();
    const store = new MongoAccountStore(database, client);
    const service = new AccountService(store);
    const createdUserIds: ObjectId[] = [];
    const createdOperatorIds: ObjectId[] = [];
    const testBookingId = new ObjectId();
    let createdBootstrapAdminId: string | undefined;

    const auth = betterAuth({
      baseURL: "http://localhost:4000",
      basePath: AUTH_BASE_PATH,
      secret: SECRET,
      database: mongodbAdapter(database, { client }),
      plugins: [authAliasPlugin({ basePath: AUTH_BASE_PATH })],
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
      trustedOrigins: [TRUSTED_ORIGIN],
      disabledPaths: ["/sign-up/email", "/sign-in/email"],
    });

    const verifyLiveSession = async (request: Request) => {
      const context = await auth.api.getSession({
        headers: fromNodeHeaders(request.headers),
        query: { disableCookieCache: true },
      });

      return isActiveSession(context) ? context : null;
    };

    const app = express();
    app.use(`${AUTH_BASE_PATH}/*splat`, toNodeHandler(auth));
    app.use(express.json());
    app.use(
      "/api/v1/admin",
      createAdminRouter({
        service,
        sessionGuard: createRequireSession(verifyLiveSession),
        csrfGuard: createRequireCsrfToken(undefined, SECRET),
        originGuard: createRequireTrustedOrigin(
          [TRUSTED_ORIGIN],
          "http://localhost:4000",
        ),
      }),
    );

    const server: Server = app.listen(0);
    await once(server, "listening");
    const address = server.address();

    assert.ok(address !== null && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    try {
      await ensureCanonicalAuthIndexes(database);

      // 1. Seed a historical booking record that must remain untouched.
      await database.collection("bookings").insertOne({
        _id: testBookingId,
        reference: `LIVE-BK-${randomUUID().slice(0, 8)}`,
        status: "confirmed",
      });

      // 2. Bootstrap Admin if none exists yet, or create an isolated test Admin.
      const prevEmail = process.env.ADMIN_EMAIL;
      const prevPass = process.env.ADMIN_PASSWORD;
      const prevName = process.env.ADMIN_DISPLAY_NAME;
      const bootstrapEmail = `live-bootstrap-${randomUUID()}@example.test`;
      const adminPassword = "live-admin-password-123";

      process.env.ADMIN_EMAIL = bootstrapEmail;
      process.env.ADMIN_PASSWORD = adminPassword;
      process.env.ADMIN_DISPLAY_NAME = "Live Bootstrap Admin";

      let adminEmail = bootstrapEmail;
      try {
        const bootstrapResult = await service.bootstrapAdmin();

        if (bootstrapResult.status === "created") {
          createdBootstrapAdminId = bootstrapResult.user.id;
          createdUserIds.push(new ObjectId(bootstrapResult.user.id));
        } else {
          const passwordHash = await hashPassword(adminPassword);
          const created = await store.createAdmin({
            email: `live-admin-${randomUUID()}@example.test`,
            displayName: "Live Test Admin",
            passwordHash,
          });
          adminEmail = created.email;
          createdUserIds.push(new ObjectId(created.id));
        }
      } finally {
        if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
        else process.env.ADMIN_EMAIL = prevEmail;
        if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
        else process.env.ADMIN_PASSWORD = prevPass;
        if (prevName === undefined) delete process.env.ADMIN_DISPLAY_NAME;
        else process.env.ADMIN_DISPLAY_NAME = prevName;
      }

      // 3. Log in as the Admin created through MongoAccountStore.
      const adminLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      });
      assert.equal(adminLogin.status, 200);
      const adminCookie = sessionCookie(adminLogin);
      const adminLoginBody = (await adminLogin.json()) as {
        user: { id: string; role: string };
        csrfToken: string;
      };
      assert.equal(adminLoginBody.user.role, "admin");

      // 4. Register a passenger and verify they are denied admin routes.
      const passengerEmail = `live-passenger-${randomUUID()}@example.test`;
      const passengerPassword = "passenger-password-123";
      const registerRes = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          email: passengerEmail,
          password: passengerPassword,
          displayName: "Live Passenger",
        }),
      });
      assert.equal(registerRes.status, 201);
      const passengerCookie = sessionCookie(registerRes);
      const passengerBody = (await registerRes.json()) as {
        user: { id: string };
      };
      createdUserIds.push(new ObjectId(passengerBody.user.id));

      const deniedAdmin = await fetch(`${baseUrl}/admin/users`, {
        headers: headers({ cookie: passengerCookie }),
      });
      assert.equal(deniedAdmin.status, 403);

      // 5. Promote passenger to operator; old passenger session is immediately invalid.
      const promoteRes = await fetch(`${baseUrl}/admin/operators`, {
        method: "POST",
        headers: headers({
          cookie: adminCookie,
          csrfToken: adminLoginBody.csrfToken,
        }),
        body: JSON.stringify({
          userId: passengerBody.user.id,
          companyName: "Live Bus Co",
        }),
      });
      assert.equal(promoteRes.status, 201);
      const promotedOperator = (await promoteRes.json()) as { id: string };
      createdOperatorIds.push(new ObjectId(promotedOperator.id));

      const oldPassengerMe = await fetch(`${baseUrl}/auth/me`, {
        headers: headers({ cookie: passengerCookie }),
      });
      assert.equal(oldPassengerMe.status, 401);

      // 6. Operator logs in, then Admin deactivates operator; session & login fail immediately.
      const opLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          email: passengerEmail,
          password: passengerPassword,
        }),
      });
      assert.equal(opLogin.status, 200);
      const opCookie = sessionCookie(opLogin);

      const deactivateOp = await fetch(
        `${baseUrl}/admin/operators/${promotedOperator.id}`,
        {
          method: "PATCH",
          headers: headers({
            cookie: adminCookie,
            csrfToken: adminLoginBody.csrfToken,
          }),
          body: JSON.stringify({ active: false }),
        },
      );
      assert.equal(deactivateOp.status, 200);

      const opMeAfterDeactivate = await fetch(`${baseUrl}/auth/me`, {
        headers: headers({ cookie: opCookie }),
      });
      assert.equal(opMeAfterDeactivate.status, 401);

      const opLoginAfterDeactivate = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({
          email: passengerEmail,
          password: passengerPassword,
        }),
      });
      assert.equal(opLoginAfterDeactivate.status, 401);

      // 7. Concurrent deactivation guard when only 2 active admins exist.
      const secondAdminHash = await hashPassword(adminPassword);
      const secondAdmin = await store.createAdmin({
        email: `live-admin2-${randomUUID()}@example.test`,
        displayName: "Second Live Admin",
        passwordHash: secondAdminHash,
      });
      createdUserIds.push(new ObjectId(secondAdmin.id));

      const activeAdminsBefore = await store.countActiveAdmins();
      if (activeAdminsBefore === 2) {
        const concurrent = await Promise.allSettled([
          service.updateUserActive(
            secondAdmin.id,
            false,
            adminLoginBody.user.id,
          ),
          service.updateUserActive(
            adminLoginBody.user.id,
            false,
            secondAdmin.id,
          ),
        ]);
        const okCount = concurrent.filter(
          (item) => item.status === "fulfilled",
        ).length;
        const conflictCount = concurrent.filter(
          (item) =>
            item.status === "rejected" &&
            isAccountError(item.reason) &&
            item.reason.status === 409 &&
            item.reason.code === "CONFLICT",
        ).length;

        assert.equal(okCount, 1);
        assert.equal(conflictCount, 1);
        assert.equal(await store.countActiveAdmins(), 1);
      }

      // 8. Historical booking record remained untouched.
      const preservedBooking = await database
        .collection("bookings")
        .findOne({ _id: testBookingId });
      assert.equal(preservedBooking?.status, "confirmed");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));

      await database
        .collection("bookings")
        .deleteOne({ _id: testBookingId })
        .catch(() => undefined);

      if (createdOperatorIds.length > 0) {
        await database
          .collection("operators")
          .deleteMany({ _id: { $in: createdOperatorIds } })
          .catch(() => undefined);
      }

      if (createdUserIds.length > 0) {
        await database
          .collection("session")
          .deleteMany({ userId: { $in: createdUserIds } })
          .catch(() => undefined);
        await database
          .collection("account")
          .deleteMany({ userId: { $in: createdUserIds } })
          .catch(() => undefined);
        await database
          .collection("user")
          .deleteMany({ _id: { $in: createdUserIds } })
          .catch(() => undefined);
      }

      if (createdBootstrapAdminId !== undefined) {
        await database
          .collection("bootstrapLocks")
          .deleteMany({ _id: { $in: ["admin-bootstrap", "admin-lifecycle-guard"] } as never })
          .catch(() => undefined);
      }

      await client.close();
    }
  },
);
