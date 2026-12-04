import { hashPassword } from "better-auth/crypto";

import {
  readAdminBootstrapConfig,
  AdminBootstrapConfigError,
} from "../config/admin-bootstrap.js";
import {
  AccountError,
  badRequest,
  conflict,
  notFound,
  type AccountStore,
  type OperatorProfile,
  type ProductUser,
} from "../domain/accounts.js";

export interface AdminBootstrapResult {
  readonly status: "created" | "existing";
  readonly user: ProductUser;
}

export interface PromoteOperatorInput {
  readonly userId: string;
  readonly companyName: string;
}

export interface UpdateOperatorServiceInput {
  companyName?: string;
  active?: boolean;
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw badRequest(`${field} must be a non-empty string`);
  }

  return value.trim();
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw badRequest(`${field} must be a boolean`);
  }

  return value;
}

/**
 * Server-owned account lifecycle operations.
 *
 * Role, active state, and operator linkage are written only here. Every
 * mutation runs through the store's transaction seam so linked user/operator
 * state and session revocation cannot partially apply.
 */
export class AccountService {
  constructor(private readonly store: AccountStore) {}

  async bootstrapAdmin(): Promise<AdminBootstrapResult> {
    const existing = await this.store.findAnyAdmin();

    if (existing !== null) {
      return { status: "existing", user: existing };
    }

    const config = readAdminBootstrapConfig();

    if (config === undefined) {
      throw new AdminBootstrapConfigError(
        "Admin bootstrap values are required while no admin account exists",
      );
    }

    const passwordHash = await hashPassword(config.password);

    return this.store.withTransaction(async (transaction) => {
      await transaction.acquireAdminBootstrapGuard();

      const current = await transaction.findAnyAdmin();

      if (current !== null) {
        return { status: "existing", user: current };
      }

      const emailOwner = await transaction.findUserByEmail(config.email);

      if (emailOwner !== null) {
        throw conflict("Admin bootstrap email already belongs to an account");
      }

      const user = await transaction.createAdmin({
        email: config.email,
        displayName: config.displayName,
        passwordHash,
      });

      return { status: "created", user };
    });
  }

  listUsers(): Promise<ProductUser[]> {
    return this.store.listUsers();
  }

  listOperators(): Promise<OperatorProfile[]> {
    return this.store.listOperators();
  }

  async promoteOperator(input: PromoteOperatorInput): Promise<OperatorProfile> {
    const userId = requireText(input.userId, "userId");
    const companyName = requireText(input.companyName, "companyName");

    return this.store.withTransaction(async (transaction) => {
      const user = await transaction.findUserById(userId);

      if (user === null) {
        throw notFound("User not found");
      }

      if (user.role !== "passenger") {
        throw conflict("Only a passenger account can be promoted");
      }

      const existingProfile = await transaction.findOperatorByUserId(userId);

      if (existingProfile !== null) {
        throw conflict("Operator profile already exists");
      }

      const operator = await transaction.createOperator({
        userId,
        companyName,
        active: user.active,
      });
      const promoted = await transaction.promoteUser(userId, operator.id);

      if (promoted === null) {
        throw notFound("User not found");
      }

      await transaction.deleteUserSessions(userId);

      return operator;
    });
  }

  async updateUserActive(
    userId: string,
    activeInput: unknown,
    actorUserId?: string,
  ): Promise<ProductUser> {
    const id = requireText(userId, "userId");
    const active = requireBoolean(activeInput, "active");

    if (!active && actorUserId !== undefined && actorUserId.trim() === id) {
      throw conflict("Administrators cannot deactivate their own account");
    }

    return this.store.withTransaction(async (transaction) => {
      const user = await transaction.findUserById(id);

      if (user === null) {
        throw notFound("User not found");
      }

      if (user.role === "admin") {
        await transaction.acquireAdminLifecycleGuard();

        if (!active && user.active) {
          const activeAdmins = await transaction.countActiveAdmins();

          if (activeAdmins <= 1) {
            throw conflict("Cannot deactivate the last active administrator");
          }
        }
      }

      const updated = await transaction.updateUserActive(id, active);

      if (updated === null) {
        throw notFound("User not found");
      }

      if (user.role === "operator") {
        const operatorId =
          user.operatorId ?? (await transaction.findOperatorByUserId(id))?.id;

        if (operatorId === undefined) {
          throw notFound("Linked operator profile not found");
        }

        const updatedOperator = await transaction.updateOperator(operatorId, {
          active,
        });

        if (updatedOperator === null) {
          throw notFound("Linked operator profile not found");
        }
      }

      await transaction.deleteUserSessions(id);

      return updated;
    });
  }

  async updateOperator(
    operatorId: string,
    input: UpdateOperatorServiceInput,
  ): Promise<OperatorProfile> {
    const id = requireText(operatorId, "operatorId");
    const changes: UpdateOperatorServiceInput = {};

    if (input.companyName !== undefined) {
      changes.companyName = requireText(input.companyName, "companyName");
    }

    if (input.active !== undefined) {
      changes.active = requireBoolean(input.active, "active");
    }

    if (changes.companyName === undefined && changes.active === undefined) {
      throw badRequest("At least one editable field is required");
    }

    return this.store.withTransaction(async (transaction) => {
      const current = await transaction.findOperatorById(id);

      if (current === null) {
        throw notFound("Operator not found");
      }

      const updated = await transaction.updateOperator(id, changes);

      if (updated === null) {
        throw notFound("Operator not found");
      }

      if (changes.active !== undefined) {
        const updatedUser = await transaction.updateUserActive(
          current.userId,
          changes.active,
        );

        if (updatedUser === null) {
          throw notFound("Linked user not found");
        }

        await transaction.deleteUserSessions(current.userId);
      }

      return updated;
    });
  }
}

export function createAccountService(store: AccountStore): AccountService {
  return new AccountService(store);
}

export function isAccountError(error: unknown): error is AccountError {
  return error instanceof AccountError;
}
