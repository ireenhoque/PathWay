import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  type AccountStore,
  type ProductUser,
} from "../src/domain/accounts.js";
import {
  AccountService,
  isAccountError,
} from "../src/services/account-service.js";
import {
  MemoryAccountStore,
  createMemoryAccountData,
} from "./support/memory-account-store.js";

function seedUser(
  store: MemoryAccountStore,
  overrides: Partial<{
    id: string;
    email: string;
    name: string;
    role: "passenger" | "operator" | "admin";
    active: boolean;
    phone: string | null;
    operatorId: string | null;
  }> = {},
): ProductUser {
  const id = overrides.id ?? randomUUID();
  const role = overrides.role ?? "passenger";
  const record = {
    id,
    email: overrides.email ?? `${role}-${id}@example.test`,
    name: overrides.name ?? `User ${id.slice(0, 6)}`,
    role,
    active: overrides.active ?? true,
    phone: overrides.phone ?? null,
    operatorId: overrides.operatorId ?? null,
  };

  store.data.users.push(record);

  return {
    id: record.id,
    email: record.email,
    displayName: record.name,
    role: record.role,
    active: record.active,
    phone: record.phone,
    ...(record.role === "operator" && record.operatorId !== null
      ? { operatorId: record.operatorId }
      : {}),
  };
}

function assertAccountError(
  error: unknown,
  status: number,
  code: string,
): boolean {
  assert.ok(isAccountError(error));
  assert.equal(error.status, status);
  assert.equal(error.code, code);
  return true;
}

test("[mocked] promoteOperator creates profile, sets role/operatorId, and revokes sessions", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const passenger = seedUser(store, { role: "passenger", active: true });
  const other = seedUser(store, { role: "passenger", active: true });

  data.sessions.push(
    { token: "p-session-1", userId: passenger.id },
    { token: "p-session-2", userId: passenger.id },
    { token: "other-session", userId: other.id },
  );

  const operator = await service.promoteOperator({
    userId: passenger.id,
    companyName: "  Green Line Express  ",
  });

  assert.equal(operator.userId, passenger.id);
  assert.equal(operator.companyName, "Green Line Express");
  assert.equal(operator.active, true);

  const updated = await store.findUserById(passenger.id);
  assert.equal(updated?.role, "operator");
  assert.equal(updated?.operatorId, operator.id);
  assert.deepEqual(
    data.sessions.map((session) => session.userId),
    [other.id],
  );
});

test("[mocked] promoteOperator rejects missing users, non-passengers, duplicates, and invalid input", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const admin = seedUser(store, { role: "admin" });
  const passenger = seedUser(store, { role: "passenger" });

  await service.promoteOperator({
    userId: passenger.id,
    companyName: "Hanif Enterprise",
  });

  await assert.rejects(
    () =>
      service.promoteOperator({
        userId: "missing-user",
        companyName: "Company",
      }),
    (error: unknown) => assertAccountError(error, 404, "NOT_FOUND"),
  );
  await assert.rejects(
    () =>
      service.promoteOperator({
        userId: admin.id,
        companyName: "Admin Bus",
      }),
    (error: unknown) => assertAccountError(error, 409, "CONFLICT"),
  );
  await assert.rejects(
    () =>
      service.promoteOperator({
        userId: passenger.id,
        companyName: "Duplicate Promotion",
      }),
    (error: unknown) => assertAccountError(error, 409, "CONFLICT"),
  );
  await assert.rejects(
    () =>
      service.promoteOperator({
        userId: passenger.id,
        companyName: "   ",
      }),
    (error: unknown) => assertAccountError(error, 400, "VALIDATION_ERROR"),
  );
});

test("[mocked] deactivating and reactivating an operator syncs linked flags, revokes sessions, and preserves records", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const admin = seedUser(store, { role: "admin" });
  const user = seedUser(store, { role: "passenger" });
  const operator = await service.promoteOperator({
    userId: user.id,
    companyName: "Shohagh Paribahan",
  });
  const bookingsSnapshot = structuredClone(data.bookings);
  const ticketsSnapshot = structuredClone(data.tickets);

  data.sessions.push(
    { token: "op-session-1", userId: user.id },
    { token: "admin-session", userId: admin.id },
  );

  const deactivatedUser = await service.updateUserActive(
    user.id,
    false,
    admin.id,
  );

  assert.equal(deactivatedUser.active, false);
  assert.equal((await store.findOperatorById(operator.id))?.active, false);
  assert.deepEqual(
    data.sessions.map((session) => session.userId),
    [admin.id],
  );
  assert.deepEqual(data.bookings, bookingsSnapshot);
  assert.deepEqual(data.tickets, ticketsSnapshot);

  // Reactivation via operator endpoint also updates user.active and keeps sessions cleared.
  data.sessions.push({ token: "stale-session", userId: user.id });

  const reactivatedOperator = await service.updateOperator(operator.id, {
    companyName: "  Shohagh Deluxe  ",
    active: true,
  });

  assert.equal(reactivatedOperator.active, true);
  assert.equal(reactivatedOperator.companyName, "Shohagh Deluxe");
  assert.equal((await store.findUserById(user.id))?.active, true);
  assert.deepEqual(
    data.sessions.map((session) => session.userId),
    [admin.id],
  );
  assert.deepEqual(data.bookings, bookingsSnapshot);
  assert.deepEqual(data.tickets, ticketsSnapshot);
});

test("[mocked] Admin self-deactivation and last-active-Admin deactivation are rejected with 409 CONFLICT", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const adminA = seedUser(store, { role: "admin", active: true });
  const adminB = seedUser(store, { role: "admin", active: true });

  data.sessions.push(
    { token: "a-1", userId: adminA.id },
    { token: "b-1", userId: adminB.id },
  );

  // Admin A cannot deactivate themselves even when Admin B is active.
  await assert.rejects(
    () => service.updateUserActive(adminA.id, false, adminA.id),
    (error: unknown) => assertAccountError(error, 409, "CONFLICT"),
  );
  assert.equal((await store.findUserById(adminA.id))?.active, true);
  assert.equal(data.sessions.length, 2);

  // Admin A can deactivate Admin B while Admin A remains active.
  const deactivatedB = await service.updateUserActive(
    adminB.id,
    false,
    adminA.id,
  );
  assert.equal(deactivatedB.active, false);
  assert.deepEqual(
    data.sessions.map((session) => session.userId),
    [adminA.id],
  );

  // Now Admin A is the last active Admin; even another actor cannot deactivate Admin A.
  await assert.rejects(
    () => service.updateUserActive(adminA.id, false, "external-caller"),
    (error: unknown) => assertAccountError(error, 409, "CONFLICT"),
  );
  assert.equal((await store.findUserById(adminA.id))?.active, true);
});

test("[mocked] concurrent deactivation of the final two active Admins allows only one", async () => {
  const data = createMemoryAccountData();
  const store = new MemoryAccountStore(data);
  const service = new AccountService(store);
  const adminA = seedUser(store, { role: "admin", active: true });
  const adminB = seedUser(store, { role: "admin", active: true });

  const results = await Promise.allSettled([
    service.updateUserActive(adminB.id, false, adminA.id),
    service.updateUserActive(adminA.id, false, adminB.id),
  ]);

  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assertAccountError(rejected[0]!.reason, 409, "CONFLICT");
  assert.equal(await store.countActiveAdmins(), 1);
});

test("[mocked] linked operator or user integrity failures abort deactivation cleanly", async () => {
  const data = createMemoryAccountData();
  const baseStore = new MemoryAccountStore(data);
  const brokenOperatorUser = seedUser(baseStore, {
    role: "operator",
    active: true,
    operatorId: "missing-operator-profile",
  });
  const orphanOperator = await baseStore.createOperator({
    userId: "missing-user-id",
    companyName: "Orphan Co",
    active: true,
  });

  const service = new AccountService(baseStore);

  await assert.rejects(
    () => service.updateUserActive(brokenOperatorUser.id, false),
    (error: unknown) => assertAccountError(error, 404, "NOT_FOUND"),
  );

  await assert.rejects(
    () => service.updateOperator(orphanOperator.id, { active: false }),
    (error: unknown) => assertAccountError(error, 404, "NOT_FOUND"),
  );

  // Verify transaction wrapper rollback behavior when updateOperator throws.
  let rolledBack = false;
  const failingStore: AccountStore = {
    findAnyAdmin: () => baseStore.findAnyAdmin(),
    findUserByEmail: (email) => baseStore.findUserByEmail(email),
    findUserById: (id) => baseStore.findUserById(id),
    listUsers: () => baseStore.listUsers(),
    listOperators: () => baseStore.listOperators(),
    findOperatorById: (id) => baseStore.findOperatorById(id),
    findOperatorByUserId: (id) => baseStore.findOperatorByUserId(id),
    acquireAdminBootstrapGuard: () => baseStore.acquireAdminBootstrapGuard(),
    acquireAdminLifecycleGuard: () => baseStore.acquireAdminLifecycleGuard(),
    countActiveAdmins: () => baseStore.countActiveAdmins(),
    createAdmin: (input) => baseStore.createAdmin(input),
    promoteUser: (userId, opId) => baseStore.promoteUser(userId, opId),
    createOperator: (input) => baseStore.createOperator(input),
    updateUserActive: (userId, active) => baseStore.updateUserActive(userId, active),
    updateOperator: async () => null,
    deleteUserSessions: (userId) => baseStore.deleteUserSessions(userId),
    withTransaction: async <T>(fn: (store: AccountStore) => Promise<T>) => {
      const snapshot = structuredClone(data.users);

      try {
        return await fn(failingStore);
      } catch (error) {
        data.users = snapshot;
        rolledBack = true;
        throw error;
      }
    },
  };

  await assert.rejects(
    () => new AccountService(failingStore).updateUserActive(brokenOperatorUser.id, false),
    (error: unknown) => assertAccountError(error, 404, "NOT_FOUND"),
  );
  assert.equal(rolledBack, true);
  assert.equal((await baseStore.findUserById(brokenOperatorUser.id))?.active, true);
});
