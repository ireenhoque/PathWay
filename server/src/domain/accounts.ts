export type UserRole = "passenger" | "operator" | "admin";

export interface ProductUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly active: boolean;
  readonly phone: string | null;
  readonly operatorId?: string;
}

export interface OperatorProfile {
  readonly id: string;
  readonly userId: string;
  readonly companyName: string;
  readonly active: boolean;
}

export interface CreateAdminInput {
  readonly email: string;
  readonly displayName: string;
  readonly passwordHash: string;
}

export interface CreateOperatorInput {
  readonly userId: string;
  readonly companyName: string;
  readonly active: boolean;
}

export interface UpdateOperatorInput {
  readonly companyName?: string;
  readonly active?: boolean;
}

export type AccountErrorStatus = 400 | 403 | 404 | 409;

/** A safe, intentionally public application error. */
export class AccountError extends Error {
  constructor(
    readonly status: AccountErrorStatus,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AccountError";
  }
}

export function badRequest(message = "Validation failed"): AccountError {
  return new AccountError(400, "VALIDATION_ERROR", message);
}

export function forbidden(message = "Request rejected"): AccountError {
  return new AccountError(403, "FORBIDDEN", message);
}

export function notFound(message = "Not found"): AccountError {
  return new AccountError(404, "NOT_FOUND", message);
}

export function conflict(message = "Conflict"): AccountError {
  return new AccountError(409, "CONFLICT", message);
}

/**
 * Persistence seam for the single Better Auth user identity and the linked
 * operator profiles. Every method returns only product-shaped data; credential
 * hashes and session tokens never leave the store.
 */
export interface AccountStore {
  findAnyAdmin(): Promise<ProductUser | null>;
  findUserByEmail(email: string): Promise<ProductUser | null>;
  findUserById(userId: string): Promise<ProductUser | null>;
  listUsers(): Promise<ProductUser[]>;
  listOperators(): Promise<OperatorProfile[]>;
  findOperatorById(operatorId: string): Promise<OperatorProfile | null>;
  findOperatorByUserId(userId: string): Promise<OperatorProfile | null>;

  /**
   * Acquires a transactional write lock on a shared bootstrap guard record so
   * concurrent bootstrap attempts serialize cleanly under snapshot isolation.
   */
  acquireAdminBootstrapGuard(): Promise<void>;
  /**
   * Acquires a transactional write lock on a shared guard record so concurrent
   * admin active-state checks cannot both pass under snapshot isolation.
   */
  acquireAdminLifecycleGuard(): Promise<void>;
  countActiveAdmins(): Promise<number>;
  createAdmin(input: CreateAdminInput): Promise<ProductUser>;
  promoteUser(userId: string, operatorId: string): Promise<ProductUser | null>;
  createOperator(input: CreateOperatorInput): Promise<OperatorProfile>;
  updateUserActive(userId: string, active: boolean): Promise<ProductUser | null>;
  updateOperator(
    operatorId: string,
    input: UpdateOperatorInput,
  ): Promise<OperatorProfile | null>;
  deleteUserSessions(userId: string): Promise<void>;

  withTransaction<T>(fn: (store: AccountStore) => Promise<T>): Promise<T>;
}
