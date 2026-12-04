import { toNodeHandler } from "better-auth/node";
import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";

import { getAuth } from "./config/auth.js";
import { env } from "./config/env.js";
import { ensureMongoReady } from "./config/mongo.js";
import { createAdminRouter, type AdminRouterOptions } from "./routes/admin.js";

const AUTH_BASE_PATH = `${env.apiBasePath}/auth`;
// A normal prefix mount keeps Express' `baseUrl + url` aligned with
// `originalUrl`, so the Better Auth Node adapter preserves OAuth query params.
const AUTH_MOUNT_PATH = AUTH_BASE_PATH;
const HANDLER_OK_PATH = `${AUTH_BASE_PATH}/ok`;

type NodeRequestHandler = (
  request: Request,
  response: Response,
) => Promise<void> | void;

export interface AppOptions {
  readonly adminRouter?: AdminRouterOptions;
  readonly authHandler?: RequestHandler;
  readonly ensureAuthReady?: () => Promise<void>;
}

function requestPath(request: Request): string {
  return request.originalUrl.split("?", 1)[0] ?? "";
}

function isJsonSyntaxError(error: unknown): boolean {
  if (error === null || typeof error !== "object") {
    return false;
  }

  const record = error as { type?: unknown; status?: unknown };

  return (
    record.type === "entity.parse.failed" ||
    (error instanceof SyntaxError &&
      "body" in error &&
      record.status === 400)
  );
}

const apiErrorHandler: ErrorRequestHandler = (
  error: unknown,
  _request: Request,
  response: Response,
  _next: NextFunction,
) => {
  // Express requires all 4 parameters to recognize error-handling middleware.
  void _next;

  if (isJsonSyntaxError(error)) {
    response.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid JSON request body",
      },
    });
    return;
  }

  console.error(
    "API request failed:",
    error instanceof Error ? error.name : "unknown error",
  );
  response.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "Internal server error",
    },
  });
};

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const ensureAuthReady = options.ensureAuthReady ?? ensureMongoReady;
  let defaultAuthHandler: NodeRequestHandler | undefined;

  const handleAuthRequest: RequestHandler = (request, response, next) => {
    if (options.authHandler !== undefined) {
      return options.authHandler(request, response, next);
    }

    defaultAuthHandler ??= toNodeHandler(getAuth());
    return Promise.resolve(defaultAuthHandler(request, response)).catch(next);
  };

  app.disable("x-powered-by");

  app.use(env.apiBasePath, (_request: Request, response: Response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  app.use(
    AUTH_MOUNT_PATH,
    async (request: Request, response: Response, next) => {
      if (requestPath(request) === HANDLER_OK_PATH) {
        next();
        return;
      }

      try {
        await ensureAuthReady();
        next();
      } catch (error) {
        console.error(
          "Authentication readiness failed:",
          error instanceof Error ? error.message : "unknown error",
        );
        response.status(503).json({
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Authentication service unavailable",
          },
        });
      }
    },
  );

  app.use(AUTH_MOUNT_PATH, handleAuthRequest);

  app.use(express.json());

  app.use(`${env.apiBasePath}/admin`, createAdminRouter(options.adminRouter));

  app.get(`${env.apiBasePath}/health`, (_request: Request, response: Response) => {
    response.status(200).json({
      status: "ok",
      service: "bus-ticket-booking-api",
      apiBasePath: env.apiBasePath,
    });
  });

  app.use(env.apiBasePath, (_request: Request, response: Response) => {
    response.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "Not found",
      },
    });
  });

  app.use(env.apiBasePath, apiErrorHandler);

  return app;
}
