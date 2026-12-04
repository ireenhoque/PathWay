import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";

import {
  getMongoClient,
  getMongoDatabase,
  isMongoAvailabilityError,
  isMongoDuplicateKeyError,
} from "../config/mongo.js";
import {
  badRequest,
  type OperatorProfile,
  type ProductUser,
} from "../domain/accounts.js";
import { createRequireTrustedOrigin } from "../middleware/origin.js";
import { requireAdmin } from "../middleware/rbac.js";
import { requireCsrfToken } from "../middleware/csrf.js";
import { requireSession } from "../middleware/session.js";
import { MongoAccountStore } from "../repositories/mongo-account-store.js";
import {
  AccountService,
  createAccountService,
  isAccountError,
  type UpdateOperatorServiceInput,
} from "../services/account-service.js";

export interface AdminRouterOptions {
  readonly service?: AccountService;
  readonly sessionGuard?: RequestHandler;
  readonly csrfGuard?: RequestHandler;
  readonly originGuard?: RequestHandler;
}

function defaultAccountService(): AccountService {
  return createAccountService(
    new MongoAccountStore(getMongoDatabase(), getMongoClient()),
  );
}

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void>,
): RequestHandler {
  return (request, response, next: NextFunction) => {
    handler(request, response).catch(next);
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function validateAllowedKeys(
  value: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  const record = asRecord(value);
  const allowedKeys = new Set(allowed);

  if (record === null) {
    throw badRequest();
  }

  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      throw badRequest();
    }
  }

  return record;
}

function pathParameter(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function userResponse(user: ProductUser): Record<string, unknown> {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    displayName: user.displayName,
    active: user.active,
    phone: user.phone,
    ...(user.role === "operator" && user.operatorId !== undefined
      ? { operatorId: user.operatorId }
      : {}),
  };
}

function operatorResponse(operator: OperatorProfile): Record<string, unknown> {
  return {
    id: operator.id,
    userId: operator.userId,
    companyName: operator.companyName,
    active: operator.active,
  };
}

const adminErrorHandler: ErrorRequestHandler = (
  error: unknown,
  _request: Request,
  response: Response,
  _next: NextFunction,
) => {
  // Express requires all 4 parameters to recognize error-handling middleware.
  void _next;

  if (isAccountError(error)) {
    response.status(error.status).json({
      error: { code: error.code, message: error.message },
    });
    return;
  }

  if (isMongoDuplicateKeyError(error)) {
    response.status(409).json({
      error: { code: "CONFLICT", message: "Conflict" },
    });
    return;
  }

  if (isMongoAvailabilityError(error)) {
    response.status(503).json({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Authentication service unavailable",
      },
    });
    return;
  }

  console.error(
    "Admin request failed:",
    error instanceof Error ? error.name : "unknown error",
  );
  response.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
    },
  });
};

export function createAdminRouter(options: AdminRouterOptions = {}): Router {
  const service = options.service ?? defaultAccountService();
  const sessionGuard = options.sessionGuard ?? requireSession;
  const csrfGuard = options.csrfGuard ?? requireCsrfToken;
  const originGuard = options.originGuard ?? createRequireTrustedOrigin();

  const router = express.Router();

  router.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(sessionGuard);
  router.use(requireAdmin);

  router.get(
    "/users",
    asyncRoute(async (_request, response) => {
      const users = await service.listUsers();
      response.status(200).json(users.map(userResponse));
    }),
  );

  router.patch(
    "/users/:userId",
    originGuard,
    csrfGuard,
    asyncRoute(async (request, response) => {
      const body = validateAllowedKeys(request.body, ["active"]);
      const user = await service.updateUserActive(
        pathParameter(request.params.userId),
        body.active,
        request.auth?.user.id,
      );
      response.status(200).json(userResponse(user));
    }),
  );

  router.get(
    "/operators",
    asyncRoute(async (_request, response) => {
      const operators = await service.listOperators();
      response.status(200).json(operators.map(operatorResponse));
    }),
  );

  router.post(
    "/operators",
    originGuard,
    csrfGuard,
    asyncRoute(async (request, response) => {
      const body = validateAllowedKeys(request.body, ["userId", "companyName"]);
      const operator = await service.promoteOperator({
        userId: typeof body.userId === "string" ? body.userId : "",
        companyName:
          typeof body.companyName === "string" ? body.companyName : "",
      });
      response.status(201).json(operatorResponse(operator));
    }),
  );

  router.patch(
    "/operators/:operatorId",
    originGuard,
    csrfGuard,
    asyncRoute(async (request, response) => {
      const body = validateAllowedKeys(request.body, [
        "companyName",
        "active",
      ]);
      const patch: UpdateOperatorServiceInput = {};

      if (body.companyName !== undefined) {
        if (typeof body.companyName !== "string" || body.companyName === "") {
          throw badRequest("companyName must be a non-empty string");
        }

        patch.companyName = body.companyName;
      }

      if (body.active !== undefined) {
        if (typeof body.active !== "boolean") {
          throw badRequest("active must be a boolean");
        }

        patch.active = body.active;
      }

      const operator = await service.updateOperator(
        pathParameter(request.params.operatorId),
        patch,
      );
      response.status(200).json(operatorResponse(operator));
    }),
  );

  router.use(adminErrorHandler);

  return router;
}
