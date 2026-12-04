import type { NextFunction, Request, RequestHandler, Response } from "express";

import { env } from "../config/env.js";

function normalizeCandidate(value: string | null | undefined): string | null {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    value === "null"
  ) {
    return null;
  }

  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * Express-side equivalent of the forced origin check used by the auth alias
 * plugin. It is applied to state-changing `/api/v1` routes that do not pass
 * through Better Auth's router.
 */
export function createRequireTrustedOrigin(
  trustedOrigins: readonly string[] = env.trustedOrigins,
  publicOrigin: string = env.authUrl,
): RequestHandler {
  const allowed = new Set(
    trustedOrigins.map((origin) => normalizeCandidate(origin) ?? origin),
  );

  return (request: Request, response: Response, next: NextFunction) => {
    const headerOrigin = request.get("origin") ?? null;
    const referer = request.get("referer") ?? null;
    const secFetchSite = request.get("sec-fetch-site");
    // `env.authUrl` is the public frontend origin under Approach A.
    const origin =
      headerOrigin === "null" && secFetchSite === "same-origin"
        ? publicOrigin
        : headerOrigin;
    const candidate = normalizeCandidate(origin) ?? normalizeCandidate(referer);

    if (candidate === null || !allowed.has(candidate)) {
      response.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Request rejected",
        },
      });
      return;
    }

    next();
  };
}

export const requireTrustedOrigin = createRequireTrustedOrigin();
