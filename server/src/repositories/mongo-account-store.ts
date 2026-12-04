import {
  MongoServerError,
  ObjectId,
  type ClientSession,
  type Collection,
  type Db,
  type Document,
  type MongoClient,
} from "mongodb";

import {
  type AccountStore,
  type CreateAdminInput,
  type CreateOperatorInput,
  type OperatorProfile,
  ProductUser,
  type UpdateOperatorInput,
  UserRole,
} from "../domain/accounts.js";

const DUPLICATE_KEY = 11000;
const ADMIN_BOOTSTRAP_GUARD_ID = "admin-bootstrap";
const ADMIN_LIFECYCLE_GUARD_ID = "admin-lifecycle-guard";
const SHARED_GUARD_IDS = [
  ADMIN_BOOTSTRAP_GUARD_ID,
  ADMIN_LIFECYCLE_GUARD_ID,
] as const;
const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

/** Raised when an existing MongoDB admin document cannot be parsed safely. */
export class MalformedAdminDocumentError extends Error {
  constructor(
    message = "Existing admin user document is malformed and cannot be parsed",
  ) {
    super(message);
    this.name = "MalformedAdminDocumentError";
  }
}

function toObjectIdOrString(value: string): ObjectId | string {
  return OBJECT_ID_PATTERN.test(value) ? new ObjectId(value) : value;
}

function idFilter(value: string): Document {
  return { _id: toObjectIdOrString(value) } as Document;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function booleanValue(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function roleValue(value: unknown): UserRole | null {
  return value === "passenger" || value === "operator" || value === "admin"
    ? value
    : null;
}

function readUser(document: Document): ProductUser | null {
  const id = stringValue(document._id?.toHexString?.() ?? document._id);
  const email = stringValue(document.email);
  const displayName = stringValue(document.name);
  const role = roleValue(document.role);
  const active = booleanValue(document.active);

  if (
    id === null ||
    email === null ||
    displayName === null ||
    role === null ||
    active === null
  ) {
    return null;
  }

  const operatorId = stringValue(document.operatorId);
  const phone = stringValue(document.phone);

  return {
    id,
    email,
    displayName,
    role,
    active,
    phone: phone ?? null,
    ...(role === "operator" && operatorId !== null
      ? { operatorId }
      : {}),
  };
}

function readOperator(document: Document): OperatorProfile | null {
  const id = stringValue(document._id?.toHexString?.() ?? document._id);
  const userId = stringValue(document.userId?.toHexString?.() ?? document.userId);
  const companyName = stringValue(document.companyName);
  const active = booleanValue(document.active);

  if (
    id === null ||
    userId === null ||
    companyName === null ||
    active === null
  ) {
    return null;
  }

  return { id, userId, companyName, active };
}

/** MongoDB-backed implementation using Better Auth's `user` documents. */
export class MongoAccountStore implements AccountStore {
  constructor(
    private readonly database: Db,
    private readonly client: MongoClient,
    private readonly session?: ClientSession,
  ) {}

  private users(): Collection<Document> {
    return this.database.collection("user");
  }

  private accounts(): Collection<Document> {
    return this.database.collection("account");
  }

  private operators(): Collection<Document> {
    return this.database.collection("operators");
  }

  private bootstrapLocks(): Collection<Document> {
    return this.database.collection("bootstrapLocks");
  }

  private options(): { session?: ClientSession } {
    return this.session === undefined ? {} : { session: this.session };
  }

  async findAnyAdmin(): Promise<ProductUser | null> {
    const document = await this.users().findOne(
      { role: "admin" },
      this.options(),
    );

    if (document === null) {
      return null;
    }

    const user = readUser(document);

    if (user === null) {
      throw new MalformedAdminDocumentError();
    }

    return user;
  }

  async findUserByEmail(email: string): Promise<ProductUser | null> {
    const document = await this.users().findOne(
      { email: email.toLowerCase() },
      this.options(),
    );

    return document === null ? null : readUser(document);
  }

  async findUserById(userId: string): Promise<ProductUser | null> {
    const document = await this.users().findOne(
      idFilter(userId),
      this.options(),
    );

    return document === null ? null : readUser(document);
  }

  async listUsers(): Promise<ProductUser[]> {
    const documents = await this.users().find({}, this.options()).toArray();

    return documents
      .map((document) => readUser(document))
      .filter((user): user is ProductUser => user !== null);
  }

  async listOperators(): Promise<OperatorProfile[]> {
    const documents = await this.operators().find({}, this.options()).toArray();

    return documents
      .map((document) => readOperator(document))
      .filter((operator): operator is OperatorProfile => operator !== null);
  }

  async findOperatorById(operatorId: string): Promise<OperatorProfile | null> {
    const document = await this.operators().findOne(
      idFilter(operatorId),
      this.options(),
    );

    return document === null ? null : readOperator(document);
  }

  async findOperatorByUserId(userId: string): Promise<OperatorProfile | null> {
    const document = await this.operators().findOne(
      { userId: toObjectIdOrString(userId) },
      this.options(),
    );

    return document === null ? null : readOperator(document);
  }

  private async ensureGuardDocument(guardId: string): Promise<void> {
    try {
      await this.bootstrapLocks().updateOne(
        { _id: guardId } as Document,
        { $setOnInsert: { seq: 0, createdAt: new Date() } },
        { upsert: true },
      );
    } catch (error) {
      if (!(error instanceof MongoServerError && error.code === DUPLICATE_KEY)) {
        throw error;
      }
    }
  }

  private async ensureGuardDocuments(): Promise<void> {
    for (const guardId of SHARED_GUARD_IDS) {
      await this.ensureGuardDocument(guardId);
    }
  }

  private async acquireSharedGuard(guardId: string): Promise<void> {
    // When called outside `withTransaction`, ensure the guard exists first.
    if (this.session === undefined) {
      await this.ensureGuardDocument(guardId);
    }

    const updated = await this.bootstrapLocks().findOneAndUpdate(
      { _id: guardId } as Document,
      { $inc: { seq: 1 }, $set: { updatedAt: new Date() } },
      this.options(),
    );

    if (updated === null) {
      throw new Error(`Required MongoDB guard "${guardId}" is missing`);
    }
  }

  acquireAdminBootstrapGuard(): Promise<void> {
    return this.acquireSharedGuard(ADMIN_BOOTSTRAP_GUARD_ID);
  }

  acquireAdminLifecycleGuard(): Promise<void> {
    return this.acquireSharedGuard(ADMIN_LIFECYCLE_GUARD_ID);
  }

  countActiveAdmins(): Promise<number> {
    return this.users().countDocuments(
      { role: "admin", active: true },
      this.options(),
    );
  }

  async createAdmin(input: CreateAdminInput): Promise<ProductUser> {
    const userId = new ObjectId();
    const now = new Date();
    const user: ProductUser = {
      id: userId.toHexString(),
      email: input.email,
      displayName: input.displayName,
      role: "admin",
      active: true,
      phone: null,
    };

    await this.users().insertOne(
      {
        _id: userId,
        name: input.displayName,
        email: input.email,
        emailVerified: false,
        image: null,
        role: "admin",
        active: true,
        operatorId: null,
        phone: null,
        createdAt: now,
        updatedAt: now,
      },
      this.options(),
    );

    await this.accounts().insertOne(
      {
        _id: new ObjectId(),
        userId,
        accountId: userId.toHexString(),
        providerId: "credential",
        password: input.passwordHash,
        createdAt: now,
        updatedAt: now,
      },
      this.options(),
    );

    return user;
  }

  async promoteUser(
    userId: string,
    operatorId: string,
  ): Promise<ProductUser | null> {
    const result = await this.users().findOneAndUpdate(
      idFilter(userId),
      { $set: { role: "operator", operatorId, updatedAt: new Date() } },
      { ...this.options(), returnDocument: "after" },
    );

    return result === null ? null : readUser(result);
  }

  async createOperator(input: CreateOperatorInput): Promise<OperatorProfile> {
    const operatorId = new ObjectId();
    const now = new Date();

    await this.operators().insertOne(
      {
        _id: operatorId,
        userId: toObjectIdOrString(input.userId),
        companyName: input.companyName,
        active: input.active,
        createdAt: now,
        updatedAt: now,
      },
      this.options(),
    );

    return {
      id: operatorId.toHexString(),
      userId: input.userId,
      companyName: input.companyName,
      active: input.active,
    };
  }

  async updateUserActive(
    userId: string,
    active: boolean,
  ): Promise<ProductUser | null> {
    const result = await this.users().findOneAndUpdate(
      idFilter(userId),
      { $set: { active, updatedAt: new Date() } },
      { ...this.options(), returnDocument: "after" },
    );

    return result === null ? null : readUser(result);
  }

  async updateOperator(
    operatorId: string,
    input: UpdateOperatorInput,
  ): Promise<OperatorProfile | null> {
    const changes: Document = { updatedAt: new Date() };

    if (input.companyName !== undefined) {
      changes.companyName = input.companyName;
    }

    if (input.active !== undefined) {
      changes.active = input.active;
    }

    const result = await this.operators().findOneAndUpdate(
      idFilter(operatorId),
      { $set: changes },
      { ...this.options(), returnDocument: "after" },
    );

    return result === null ? null : readOperator(result);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.sessions().deleteMany(
      { userId: toObjectIdOrString(userId) },
      this.options(),
    );
  }

  private sessions(): Collection<Document> {
    return this.database.collection("session");
  }

  async withTransaction<T>(fn: (store: AccountStore) => Promise<T>): Promise<T> {
    if (this.session !== undefined) {
      return fn(this);
    }

    // Seed shared guard records before opening a snapshot so `findOneAndUpdate`
    // inside the transaction always sees them and never risks E11000.
    await this.ensureGuardDocuments();
    const session = this.client.startSession();

    try {
      return await session.withTransaction(async () =>
        fn(new MongoAccountStore(this.database, this.client, session)),
      );
    } finally {
      await session.endSession();
    }
  }
}
