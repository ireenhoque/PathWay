import { randomUUID } from "node:crypto";

import {
  type AccountStore,
  type CreateAdminInput,
  type CreateOperatorInput,
  type OperatorProfile,
  type ProductUser,
  type UpdateOperatorInput,
  type UserRole,
} from "../../src/domain/accounts.js";

interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  phone: string | null;
  operatorId: string | null;
}

interface OperatorRecord {
  id: string;
  userId: string;
  companyName: string;
  active: boolean;
}

interface SessionRecord {
  token: string;
  userId: string;
}

export interface MemoryAccountData {
  users: UserRecord[];
  operators: OperatorRecord[];
  accounts: Array<Record<string, unknown>>;
  sessions: SessionRecord[];
  bootstrapLocks: Set<string>;
  /** Historical records that lifecycle mutations must never touch. */
  bookings: Array<Record<string, unknown>>;
  tickets: Array<Record<string, unknown>>;
}

export function createMemoryAccountData(): MemoryAccountData {
  return {
    users: [],
    operators: [],
    accounts: [],
    sessions: [],
    bootstrapLocks: new Set<string>(),
    bookings: [{ reference: "BOOKING-HISTORICAL-1", status: "confirmed" }],
    tickets: [{ id: "TICKET-HISTORICAL-1", seatNumber: "A1" }],
  };
}

function userResponse(record: UserRecord): ProductUser {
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

function operatorResponse(record: OperatorRecord): OperatorProfile {
  return {
    id: record.id,
    userId: record.userId,
    companyName: record.companyName,
    active: record.active,
  };
}

/** Deterministic, serialized fixture for mocked account tests. */
export class MemoryAccountStore implements AccountStore {
  private transactionQueue: Promise<void> = Promise.resolve();

  constructor(readonly data: MemoryAccountData = createMemoryAccountData()) {}

  async findAnyAdmin(): Promise<ProductUser | null> {
    const record = this.data.users.find((user) => user.role === "admin");

    return record === undefined ? null : userResponse(record);
  }

  async findUserByEmail(email: string): Promise<ProductUser | null> {
    const record = this.data.users.find(
      (user) => user.email === email.toLowerCase(),
    );

    return record === undefined ? null : userResponse(record);
  }

  async findUserById(userId: string): Promise<ProductUser | null> {
    const record = this.data.users.find((user) => user.id === userId);

    return record === undefined ? null : userResponse(record);
  }

  async listUsers(): Promise<ProductUser[]> {
    return this.data.users.map(userResponse);
  }

  async listOperators(): Promise<OperatorProfile[]> {
    return this.data.operators.map(operatorResponse);
  }

  async findOperatorById(operatorId: string): Promise<OperatorProfile | null> {
    const record = this.data.operators.find(
      (operator) => operator.id === operatorId,
    );

    return record === undefined ? null : operatorResponse(record);
  }

  async findOperatorByUserId(userId: string): Promise<OperatorProfile | null> {
    const record = this.data.operators.find(
      (operator) => operator.userId === userId,
    );

    return record === undefined ? null : operatorResponse(record);
  }

  async acquireAdminBootstrapGuard(): Promise<void> {
    this.data.bootstrapLocks.add("admin-bootstrap");
  }

  async acquireAdminLifecycleGuard(): Promise<void> {
    this.data.bootstrapLocks.add("admin-lifecycle-guard");
  }

  async countActiveAdmins(): Promise<number> {
    return this.data.users.filter(
      (user) => user.role === "admin" && user.active,
    ).length;
  }

  async createAdmin(input: CreateAdminInput): Promise<ProductUser> {
    const record: UserRecord = {
      id: randomUUID(),
      email: input.email,
      name: input.displayName,
      role: "admin",
      active: true,
      phone: null,
      operatorId: null,
    };

    this.data.users.push(record);
    this.data.accounts.push({
      userId: record.id,
      providerId: "credential",
      accountId: record.id,
      passwordHash: input.passwordHash,
    });

    return userResponse(record);
  }

  async promoteUser(
    userId: string,
    operatorId: string,
  ): Promise<ProductUser | null> {
    const record = this.data.users.find((user) => user.id === userId);

    if (record === undefined) {
      return null;
    }

    record.role = "operator";
    record.operatorId = operatorId;

    return userResponse(record);
  }

  async createOperator(input: CreateOperatorInput): Promise<OperatorProfile> {
    const record: OperatorRecord = {
      id: randomUUID(),
      userId: input.userId,
      companyName: input.companyName,
      active: input.active,
    };

    this.data.operators.push(record);
    return operatorResponse(record);
  }

  async updateUserActive(
    userId: string,
    active: boolean,
  ): Promise<ProductUser | null> {
    const record = this.data.users.find((user) => user.id === userId);

    if (record === undefined) {
      return null;
    }

    record.active = active;
    return userResponse(record);
  }

  async updateOperator(
    operatorId: string,
    input: UpdateOperatorInput,
  ): Promise<OperatorProfile | null> {
    const record = this.data.operators.find(
      (operator) => operator.id === operatorId,
    );

    if (record === undefined) {
      return null;
    }

    if (input.companyName !== undefined) {
      record.companyName = input.companyName;
    }

    if (input.active !== undefined) {
      record.active = input.active;
    }

    return operatorResponse(record);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    this.data.sessions = this.data.sessions.filter(
      (session) => session.userId !== userId,
    );
  }

  async withTransaction<T>(fn: (store: AccountStore) => Promise<T>): Promise<T> {
    const previous = this.transactionQueue;
    let release: () => void = () => undefined;

    this.transactionQueue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;

    const snapshot = structuredClone(this.data);

    try {
      return await fn(this);
    } catch (error) {
      this.data.users = snapshot.users;
      this.data.operators = snapshot.operators;
      this.data.accounts = snapshot.accounts;
      this.data.sessions = snapshot.sessions;
      this.data.bootstrapLocks = snapshot.bootstrapLocks;
      this.data.bookings = snapshot.bookings;
      this.data.tickets = snapshot.tickets;
      throw error;
    } finally {
      release();
    }
  }
}
