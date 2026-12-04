import type { NextFunction, Request, RequestHandler, Response } from "express";

import type { UserRole } from "../domain/accounts.js";
import { requireSession } from "./session.js";

function currentRole(request: Request): UserRole | null {
  const role = request.auth?.user.role;

  return role === "passenger" || role === "operator" || role === "admin"
    ? role
    : null;
}

function sendForbidden(response: Response, notFound: boolean): void {
  response.status(notFound ? 404 : 403).json({
    error: {
      code: notFound ? "NOT_FOUND" : "FORBIDDEN",
      message: notFound ? "Not found" : "Request rejected",
    },
  });
}

/** The session guard already rejects missing sessions and inactive users. */
export const requireActiveUser: RequestHandler = (
  request,
  response,
  next: NextFunction,
) => {
  requireSession(request, response, next);
};

export function createRequireRole(
  roles: readonly UserRole[],
): RequestHandler {
  const allowed = new Set<UserRole>(roles);

  return (request, response, next: NextFunction) => {
    const role = currentRole(request);

    if (role === null || !allowed.has(role)) {
      sendForbidden(response, false);
      return;
    }

    next();
  };
}

export const requirePassenger = createRequireRole(["passenger"]);

/**
 * Operator routes require both the `operator` role and a linked `operatorId`.
 * Admin is intentionally excluded from operator-owned trip management.
 */
export const requireOperator: RequestHandler = (
  request,
  response,
  next: NextFunction,
) => {
  const role = currentRole(request);
  const operatorId = request.auth?.user.operatorId;

  if (
    role !== "operator" ||
    typeof operatorId !== "string" ||
    operatorId.trim() === ""
  ) {
    sendForbidden(response, false);
    return;
  }

  next();
};

/**
 * Admin is intentionally absent: the approved rules reserve trip management
 * for Operators, so an Admin must not be silently treated as an Operator.
 */
export const requireAdmin = createRequireRole(["admin"]);

export interface RequireOwnershipOptions {
  readonly owner: "user" | "operator";
  readonly resolveOwnerId: (request: Request) => string | null | undefined;
  /** Use only for platform-wide reads that the contract explicitly allows. */
  readonly allowAdmin?: boolean;
  /** Return 404 instead of 403 so protected resources are not enumerated. */
  readonly denyAsNotFound?: boolean;
}

/**
 * Reusable ownership guard for future trip/booking routes. Owner IDs are
 * always resolved from the authenticated server-side identity.
 */
export function createRequireOwnership(
  options: RequireOwnershipOptions,
): RequestHandler {
  const denyAsNotFound = options.denyAsNotFound === true;
  const allowAdmin = options.allowAdmin === true;

  return (request, response, next: NextFunction) => {
    const role = currentRole(request);

    if (role === null) {
      response.status(401).json({
        error: {
          code: "UNAUTHENTICATED",
          message: "Authentication required",
        },
      });
      return;
    }

    if (role === "admin" && allowAdmin) {
      next();
      return;
    }

    const expectedRole =
      options.owner === "operator" ? "operator" : "passenger";

    if (role !== expectedRole) {
      sendForbidden(response, denyAsNotFound);
      return;
    }

    const callerOwnerId =
      options.owner === "operator"
        ? request.auth?.user.operatorId
        : request.auth?.user.id;
    const resourceOwnerId = options.resolveOwnerId(request);

    if (
      typeof callerOwnerId !== "string" ||
      callerOwnerId === "" ||
      typeof resourceOwnerId !== "string" ||
      resourceOwnerId === "" ||
      callerOwnerId !== resourceOwnerId
    ) {
      sendForbidden(response, denyAsNotFound);
      return;
    }

    next();
  };
}
