import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, test } from "node:test";

import { verifyPassword } from "better-auth/crypto";
import { ObjectId, type Db, type Document, type MongoClient } from "mongodb";

const {
  AdminBootstrapConfigError,
  readAdminBootstrapConfig,
} = await import("../src/config/admin-bootstrap.js");
const {
  MalformedAdminDocumentError,
  MongoAccountStore,
} = await import("../src/repositories/mongo-account-store.js");
const { AccountService } = await import("../src/services/account-service.js");
const {
  MemoryAccountStore,
  createMemoryAccountData,
} = await import("./support/memory-account-store.js");

const BOOTSTRAP_KEYS = [
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD",
  "ADMIN_DISPLAY_NAME",
] as const;

const originalValues = new Map(
  BOOTSTRAP_KEYS.map((key) => [key, process.env[key]]),
);

function setBootstrapConfig(
  email: string,
  password: string,
  displayName: string,
): void {
  process.env.ADMIN_EMAIL = email;
  process.env.ADMIN_PASSWORD = password;
  process.env.ADMIN_DISPLAY_NAME = displayName;
}

function clearBootstrapConfig(): void {
  for (const key of BOOTSTRAP_KEYS) {
    delete process.env[key];
  }
}

afterEach(() => {
  for (const [key, value] of originalValues) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

test("[mocked] bootstrap configuration is lazy, complete, and sanitized", () => {
  clearBootstrapConfig();
  assert.equal(readAdminBootstrapConfig(), undefined);

  process.env.ADMIN_EMAIL = "admin@example.test";
  assert.throws(
    () => readAdminBootstrapConfig(),
    (error: unknown) => {
      assert.ok(error instanceof AdminBootstrapConfigError);
      assert.equal(error.message.includes("admin@example.test"), false);
      return true;
    },
  );

  setBootstrapConfig("not-an-email", "password123", "Admin");
  assert.throws(
    () => readAdminBootstrapConfig(),
    (error: unknown) => {
      assert.ok(error instanceof AdminBootstrapConfigError);
      assert.equal(error.message.includes("not-an-email"), false);
      return true;
    },
  );

  setBootstrapConfig("admin@example.test", "short", "Admin");
  assert.throws(
    () => readAdminBootstrapConfig(),
    (error: unknown) => {
      assert.ok(error instanceof AdminBootstrapConfigError);
      assert.equal(error.message.includes("short"), false);
      return true;
    },
  );

  setBootstrapConfig("Admin@Example.test", "password123", "Admin User");
  assert.deepEqual(readAdminBootstrapConfig(), {
    email: "admin@example.test",
    password: "password123",
    displayName: "Admin User",
  });
});

test("[mocked] bootstrap creates one admin and is safe to rerun", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const email = `bootstrap-${randomUUID()}@example.test`;
  const password = "bootstrap-password-123";

  clearBootstrapConfig();
  await assert.rejects(
    () => service.bootstrapAdmin(),
    (error: unknown) => error instanceof AdminBootstrapConfigError,
  );
  assert.equal(data.users.length, 0);

  setBootstrapConfig(email, password, "Initial Admin");
  const first = await service.bootstrapAdmin();
  const second = await service.bootstrapAdmin();

  assert.equal(first.status, "created");
  assert.equal(second.status, "existing");
  assert.equal(second.user.id, first.user.id);
  assert.equal(data.users.length, 1);
  assert.equal(data.accounts.length, 1);
  assert.equal(data.users[0]?.role, "admin");
  assert.equal(data.users[0]?.active, true);
  assert.equal(data.users[0]?.operatorId, null);
  assert.equal(data.accounts[0]?.providerId, "credential");
  assert.equal(data.accounts[0]?.userId, first.user.id);
  assert.ok(typeof data.accounts[0]?.passwordHash === "string");
  assert.equal(
    String(data.accounts[0]?.passwordHash).includes(password),
    false,
  );

  setBootstrapConfig(
    `different-${randomUUID()}@example.test`,
    "different-password",
    "Different Admin",
  );
  const third = await service.bootstrapAdmin();

  assert.equal(third.status, "existing");
  assert.equal(third.user.id, first.user.id);
  assert.equal(data.users.length, 1);
  assert.equal(data.accounts.length, 1);
});

test("[mocked] bootstrap never overwrites an existing account", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const email = `existing-${randomUUID()}@example.test`;

  clearBootstrapConfig();
  await store.createAdmin({
    email,
    displayName: "Original User",
    passwordHash: "original-hash",
  });
  data.users[0]!.role = "passenger";
  data.users[0]!.name = "Original User";
  data.accounts[0]!.passwordHash = "original-hash";

  setBootstrapConfig(email, "replacement-password", "Replacement Admin");

  await assert.rejects(
    () => service.bootstrapAdmin(),
    (error: unknown) => {
      const record = error as { status?: number; code?: string; message?: string };

      assert.equal(record.status, 409);
      assert.equal(record.code, "CONFLICT");
      assert.equal(record.message?.includes(email), false);
      return true;
    },
  );

  assert.equal(data.users.length, 1);
  assert.equal(data.users[0]?.role, "passenger");
  assert.equal(data.users[0]?.name, "Original User");
  assert.equal(data.accounts.length, 1);
  assert.equal(data.accounts[0]?.passwordHash, "original-hash");
});

test("[mocked] bootstrap never silently reactivates an inactive admin", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const email = `inactive-admin-${randomUUID()}@example.test`;

  const created = await store.createAdmin({
    email,
    displayName: "Inactive Admin",
    passwordHash: "original-hash",
  });
  await store.updateUserActive(created.id, false);

  setBootstrapConfig(email, "new-bootstrap-password", "Reactivated Admin");
  const result = await service.bootstrapAdmin();

  assert.equal(result.status, "existing");
  assert.equal(result.user.id, created.id);
  assert.equal(result.user.active, false);
  assert.equal(data.users.length, 1);
  assert.equal(data.users[0]?.active, false);
  assert.equal(data.users[0]?.name, "Inactive Admin");
  assert.equal(data.accounts[0]?.passwordHash, "original-hash");
});

function createStubMongoStore(adminDocument: Document | null): {
  store: InstanceType<typeof MongoAccountStore>;
  counts: { insertCalls: number; updateCalls: number; sessionStarts: number };
} {
  const counts = { insertCalls: 0, updateCalls: 0, sessionStarts: 0 };

  const fakeDatabase = {
    collection(name: string) {
      return {
        async findOne(filter: Document) {
          if (name === "user" && filter.role === "admin") {
            return adminDocument;
          }

          return null;
        },
        async insertOne() {
          counts.insertCalls += 1;
          return { acknowledged: true };
        },
        async updateOne() {
          counts.updateCalls += 1;
          return { acknowledged: true };
        },
        async findOneAndUpdate() {
          counts.updateCalls += 1;
          return null;
        },
      };
    },
  } as unknown as Db;

  const fakeClient = {
    startSession() {
      counts.sessionStarts += 1;
      throw new Error("startSession must not be called");
    },
  } as unknown as MongoClient;

  return {
    store: new MongoAccountStore(fakeDatabase, fakeClient),
    counts,
  };
}

test("[mocked] malformed MongoDB admin document fails safely and blocks bootstrap", async () => {
  const sensitiveEmail = `malformed-${randomUUID()}@example.test`;
  const malformedDocuments: Document[] = [
    {
      _id: new ObjectId(),
      role: "admin",
      email: sensitiveEmail,
      active: true,
    },
    {
      _id: new ObjectId(),
      role: "admin",
      email: sensitiveEmail,
      name: "Admin Missing Bool",
      active: "true",
    },
    {
      _id: new ObjectId(),
      role: "admin",
      name: "Admin Missing Email",
      active: false,
    },
  ];

  setBootstrapConfig(
    `replacement-${randomUUID()}@example.test`,
    "replacement-password-123",
    "Replacement Admin",
  );

  for (const document of malformedDocuments) {
    const { store, counts } = createStubMongoStore(document);
    const service = new AccountService(store);

    await assert.rejects(
      () => store.findAnyAdmin(),
      (error: unknown) => {
        assert.ok(error instanceof MalformedAdminDocumentError);
        assert.equal(error.message.includes(sensitiveEmail), false);
        return true;
      },
    );

    await assert.rejects(
      () => service.bootstrapAdmin(),
      (error: unknown) => error instanceof MalformedAdminDocumentError,
    );

    assert.equal(counts.insertCalls, 0);
    assert.equal(counts.updateCalls, 0);
    assert.equal(counts.sessionStarts, 0);
  }
});

test("[mocked] MongoAccountStore bootstrap never reactivates an existing inactive admin document", async () => {
  const id = new ObjectId();
  const email = `inactive-mongo-${randomUUID()}@example.test`;
  const { store, counts } = createStubMongoStore({
    _id: id,
    role: "admin",
    email,
    name: "Inactive Mongo Admin",
    active: false,
  });
  const service = new AccountService(store);

  setBootstrapConfig(email, "new-bootstrap-password", "Reactivated Admin");
  const result = await service.bootstrapAdmin();

  assert.equal(result.status, "existing");
  assert.equal(result.user.id, id.toHexString());
  assert.equal(result.user.active, false);
  assert.equal(counts.insertCalls, 0);
  assert.equal(counts.updateCalls, 0);
  assert.equal(counts.sessionStarts, 0);
});

test("[mocked] bootstrap preserves intentional leading/trailing spaces in password and rejects whitespace-only passwords", async () => {
  const spacedPassword = "  pass12  ";
  const shortTrimmedPassword = "      ab";

  setBootstrapConfig(
    "  Admin@Example.test  ",
    spacedPassword,
    "  Trimmed Display  ",
  );
  assert.deepEqual(readAdminBootstrapConfig(), {
    email: "admin@example.test",
    password: spacedPassword,
    displayName: "Trimmed Display",
  });

  setBootstrapConfig(
    "admin@example.test",
    shortTrimmedPassword,
    "Admin User",
  );
  assert.deepEqual(readAdminBootstrapConfig(), {
    email: "admin@example.test",
    password: shortTrimmedPassword,
    displayName: "Admin User",
  });

  for (const blankPassword of ["", "        ", "\t\n  \t  "]) {
    setBootstrapConfig("admin@example.test", blankPassword, "Admin User");
    assert.throws(
      () => readAdminBootstrapConfig(),
      (error: unknown) => {
        assert.ok(error instanceof AdminBootstrapConfigError);
        assert.equal(error.message.includes(blankPassword.trim() || "\t"), false);
        return true;
      },
    );
  }

  // Verify bootstrap passes the exact untrimmed password into hashing.
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const email = `spaced-${randomUUID()}@example.test`;

  setBootstrapConfig(email, spacedPassword, "Spaced Admin");
  const created = await service.bootstrapAdmin();

  assert.equal(created.status, "created");
  const storedHash = String(data.accounts[0]?.passwordHash ?? "");
  assert.equal(
    await verifyPassword({ hash: storedHash, password: spacedPassword }),
    true,
  );
  assert.equal(
    await verifyPassword({ hash: storedHash, password: spacedPassword.trim() }),
    false,
  );
});

test("[mocked] concurrent bootstrap creates one admin and failed bootstrap does not block retry", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const conflictEmail = `conflict-${randomUUID()}@example.test`;

  // Pre-seed a passenger using the initial bootstrap email so the first attempt fails.
  data.users.push({
    id: randomUUID(),
    email: conflictEmail,
    name: "Existing Passenger",
    role: "passenger",
    active: true,
    phone: null,
    operatorId: null,
  });

  setBootstrapConfig(conflictEmail, "bootstrap-pass-123", "Initial Admin");
  await assert.rejects(
    () => service.bootstrapAdmin(),
    (error: unknown) => {
      const record = error as { status?: number; code?: string };
      assert.equal(record.status, 409);
      assert.equal(record.code, "CONFLICT");
      return true;
    },
  );
  assert.equal(data.users.length, 1);
  assert.equal(data.accounts.length, 0);

  // Subsequent concurrent bootstrap attempts with a clean email must not be blocked.
  const adminEmail = `concurrent-${randomUUID()}@example.test`;
  setBootstrapConfig(adminEmail, "bootstrap-pass-123", "Initial Admin");

  const results = await Promise.all([
    service.bootstrapAdmin(),
    service.bootstrapAdmin(),
    service.bootstrapAdmin(),
  ]);

  const created = results.filter((result) => result.status === "created");
  const existing = results.filter((result) => result.status === "existing");

  assert.equal(created.length, 1);
  assert.equal(existing.length, 2);
  assert.equal(new Set(results.map((result) => result.user.id)).size, 1);
  assert.equal(
    data.users.filter((user) => user.role === "admin").length,
    1,
  );
  assert.equal(data.accounts.length, 1);
});
