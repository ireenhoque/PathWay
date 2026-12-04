import { isAPIError } from "better-auth/api";
import { fromNodeHeaders } from "better-auth/node";
import type { NextFunction, Request, Response } from "express";

import { getAuth, type AuthInstance } from "../config/auth.js";
import {
  ensureMongoReady,
  isMongoAvailabilityError,
} from "../config/mongo.js";

export type SessionContext = NonNullable<
  Awaited<ReturnType<AuthInstance["api"]["getSession"]>>
>;

declare module "express-serve-static-core" {
  interface Request {
    auth?: SessionContext;
  }
}

/** The persistence layer failed; this is not proof that the session is invalid. */
export class SessionInfrastructureError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SessionInfrastructureError";
  }
}

/**
 * Typed failure classification for session resolution.
 *
 * - `unauthenticated`: the request has no usable session and must receive 401.
 * - `infrastructure`: MongoDB is unavailable and the session state is unknown.
 * - `internal`: an unexpected bug or unclassified failure.
 */
export type SessionFailureKind =
  | "unauthenticated"
  | "infrastructure"
  | "internal";

export function classifySessionError(error: unknown): SessionFailureKind {
  if (
    error instanceof SessionInfrastructureError ||
    isMongoAvailabilityError(error)
  ) {
    return "infrastructure";
  }

  if (
    isAPIError(error) &&
    (error.status === "UNAUTHORIZED" || error.statusCode === 401)
  ) {
    return "unauthenticated";
  }

  return "internal";
}

/** A session is usable only when it exists and the user is still active. */
export function isActiveSession(
  context: SessionContext | null,
): context is SessionContext {
  return context !== null && context.user.active === true;
}

/**
 * Resolves the current session.
 *
 * Returns `null` only for a missing, expired, revoked, or inactive session.
 * Throws `SessionInfrastructureError` when MongoDB readiness or connectivity
 * fails, so callers can distinguish an outage from an authentication failure.
 */
export async function verifySession(
  request: Request,
): Promise<SessionContext | null> {
  try {
    await ensureMongoReady();
  } catch (error) {
    // Configuration errors such as index conflicts must not be reported as
    // a transient persistence outage (503).
    if (classifySessionError(error) === "infrastructure") {
      throw new SessionInfrastructureError(
        "Authentication storage readiness failed",
        { cause: error },
      );
    }

    throw error;
  }

  let context: SessionContext | null;

  try {
    context = await getAuth().api.getSession({
      headers: fromNodeHeaders(request.headers),
      query: {
        disableCookieCache: true,
      },
    });
  } catch (error) {
    switch (classifySessionError(error)) {
      case "infrastructure":
        throw new SessionInfrastructureError(
          "Authentication storage request failed",
          { cause: error },
        );
      case "unauthenticated":
        return null;
      default:
        throw error;
    }
  }

  if (!isActiveSession(context)) {
    return null;
  }

  return context;
}

type SessionVerifier = (request: Request) => Promise<SessionContext | null>;

function sendUnauthenticated(response: Response): void {
  response.status(401).json({
    error: {
      code: "UNAUTHENTICATED",
      message: "Authentication required",
    },
  });
}

function sendUnavailable(response: Response): void {
  response.status(503).json({
    error: {
      code: "SERVICE_UNAVAILABLE",
      message: "Authentication service unavailable",
    },
  });
}

function sendInternalError(response: Response): void {
  response.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
    },
  });
}

/**
 * Builds the session guard. The verifier is injectable so the 401/503/500
 * mapping can be exercised without a live MongoDB connection.
 */
export function createRequireSession(verify: SessionVerifier = verifySession) {
  return async function requireSession(
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const context = await verify(request);

      if (context === null) {
        sendUnauthenticated(response);
        return;
      }

      request.auth = context;
      next();
    } catch (error) {
      switch (classifySessionError(error)) {
        case "infrastructure":
          console.error(
            "Session verification unavailable:",
            error instanceof Error ? error.name : "unknown error",
          );
          sendUnavailable(response);
          return;
        case "unauthenticated":
          sendUnauthenticated(response);
          return;
        default:
          console.error(
            "Session verification failed:",
            error instanceof Error ? error.name : "unknown error",
          );
          sendInternalError(response);
      }
    }
  };
}

export const requireSession = createRequireSession();
