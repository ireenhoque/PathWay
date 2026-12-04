import type { NextFunction, Request, Response } from "express";

import { verifyCsrfToken } from "../config/csrf-token.js";
import { env } from "../config/env.js";

type CsrfVerifier = (
  token: string | null | undefined,
  sessionToken: string,
  secret: string,
) => boolean;

function sendUnauthenticated(response: Response): void {
  response.status(401).json({
    error: {
      code: "UNAUTHENTICATED",
      message: "Authentication required",
    },
  });
}

function sendForbidden(response: Response): void {
  response.status(403).json({
    error: {
      code: "FORBIDDEN",
      message: "Invalid CSRF token",
    },
  });
}

/**
 * Express-side CSRF guard for future state-changing `/api/v1` routes.
 *
 * It must be mounted after session resolution so the token can be bound to
 * the current database session. Auth logout validates the same token inside
 * its Better Auth plugin endpoint before invalidating the session.
 */
export function createRequireCsrfToken(
  verify: CsrfVerifier = verifyCsrfToken,
  secret: string = env.sessionSecret,
) {
  return function requireCsrfToken(
    request: Request,
    response: Response,
    next: NextFunction,
  ): void {
    if (!request.auth) {
      sendUnauthenticated(response);
      return;
    }

    const token = request.header("X-CSRF-Token");

    if (!verify(token, request.auth.session.token, secret)) {
      sendForbidden(response);
      return;
    }

    next();
  };
}

export const requireCsrfToken = createRequireCsrfToken();
