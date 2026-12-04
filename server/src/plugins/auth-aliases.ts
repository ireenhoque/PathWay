import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  dispatchAuthEndpoint,
  formCsrfMiddleware,
  getSession,
  isAPIError,
  signInEmail,
  signOut,
  signUpEmail,
} from "better-auth/api";
import type { BetterAuthPlugin } from "better-auth/types";

import {
  issueCsrfToken,
  verifyCsrfToken,
} from "../config/csrf-token.js";
import {
  isMongoAvailabilityError,
  isMongoDuplicateKeyError,
} from "../config/mongo.js";

interface AuthAliasPluginOptions {
  basePath: string;
  allowedNativePaths?: readonly string[];
}

interface NormalizedUser {
  id: string;
  email: string;
  role: "passenger" | "operator" | "admin";
  displayName: string;
  active: boolean;
  phone: string | null;
  operatorId?: string;
}

interface AuthSessionResult {
  token: string | null;
  user: Record<string, unknown>;
}

interface CurrentSessionResult {
  token: string;
  user: Record<string, unknown>;
  active: boolean;
}

interface SignInLookupContext {
  internalAdapter: {
    findUserByEmail(email: string): PromiseLike<unknown>;
  };
}

type ContractStatus =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_SERVER_ERROR";

type HeaderDispatchResult = {
  response: unknown;
  headers?: Headers | undefined;
  status?: number | undefined;
};

const nativeSignUp = signUpEmail();
const nativeSignIn = signInEmail();
const nativeGetSession = getSession();

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function asHeaderDispatchResult(value: unknown): HeaderDispatchResult {
  const record = asRecord(value);

  if (record === null) {
    throw internalError();
  }

  const headers = record.headers instanceof Headers ? record.headers : undefined;
  const status = typeof record.status === "number" ? record.status : undefined;

  return {
    response: record.response,
    ...(headers === undefined ? {} : { headers }),
    ...(status === undefined ? {} : { status }),
  };
}

function contractError(
  status: ContractStatus,
  code: string,
  message: string,
): APIError {
  return APIError.fromStatus(status, { code, message });
}

function badRequest(): APIError {
  return contractError(
    "BAD_REQUEST",
    "VALIDATION_ERROR",
    "Validation failed",
  );
}

function unauthorized(): APIError {
  return contractError("UNAUTHORIZED", "UNAUTHENTICATED", "Authentication required");
}

function forbidden(): APIError {
  return contractError("FORBIDDEN", "FORBIDDEN", "Request rejected");
}

function conflict(): APIError {
  return contractError("CONFLICT", "CONFLICT", "Account already exists");
}

function serviceUnavailable(): APIError {
  return contractError(
    "SERVICE_UNAVAILABLE",
    "SERVICE_UNAVAILABLE",
    "Authentication service unavailable",
  );
}

function internalError(): APIError {
  return contractError(
    "INTERNAL_SERVER_ERROR",
    "INTERNAL_SERVER_ERROR",
    "Internal server error",
  );
}

function mapStatus(status: number): APIError {
  if (status === 400 || status === 422) {
    return badRequest();
  }

  if (status === 401) {
    return unauthorized();
  }

  if (status === 403) {
    return forbidden();
  }

  if (status === 404) {
    return contractError("NOT_FOUND", "NOT_FOUND", "Not found");
  }

  if (status === 409) {
    return conflict();
  }

  if (status === 503) {
    return serviceUnavailable();
  }

  return internalError();
}

function mapError(error: unknown): APIError {
  if (isMongoDuplicateKeyError(error)) {
    return conflict();
  }

  if (isMongoAvailabilityError(error)) {
    return serviceUnavailable();
  }

  if (isAPIError(error)) {
    const code =
      typeof error.body?.code === "string" ? error.body.code : "";

    if (
      (error.statusCode === 409 || error.statusCode === 422) &&
      (code.includes("ALREADY_EXISTS") || code.includes("DUPLICATE"))
    ) {
      return conflict();
    }

    return mapStatus(error.statusCode);
  }

  return internalError();
}

function unwrapDispatch(result: HeaderDispatchResult): unknown {
  if (isAPIError(result.response)) {
    throw mapError(result.response);
  }

  if (
    typeof result.status === "number" &&
    result.status >= 400
  ) {
    throw mapStatus(result.status);
  }

  return result.response;
}

function copySetCookies(source: Headers | undefined, target: Headers): void {
  for (const value of source?.getSetCookie() ?? []) {
    target.append("set-cookie", value);
  }
}

function requiredString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function validateAllowedKeys(
  body: unknown,
  allowed: readonly string[],
): Record<string, unknown> {
  const record = asRecord(body);

  if (record === null) {
    throw badRequest();
  }

  const allowedKeys = new Set(allowed);

  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      throw badRequest();
    }
  }

  return record;
}

function parseRegisterBody(body: unknown): {
  email: string;
  password: string;
  displayName: string;
  phone?: string;
} {
  const record = validateAllowedKeys(
    body,
    ["email", "password", "displayName", "phone"],
  );
  const email = requiredString(record.email);
  const password = typeof record.password === "string" ? record.password : null;
  const displayName = requiredString(record.displayName);
  const phone =
    record.phone === undefined
      ? undefined
      : requiredString(record.phone);

  if (phone === null) {
    throw badRequest();
  }

  if (
    email === null ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password === null ||
    password.length < 8 ||
    displayName === null
  ) {
    throw badRequest();
  }

  return {
    email,
    password,
    displayName,
    ...(phone === undefined ? {} : { phone }),
  };
}

function parseLoginBody(body: unknown): { email: string; password: string } {
  const record = validateAllowedKeys(body, ["email", "password"]);
  const email = requiredString(record.email);
  const password = typeof record.password === "string" ? record.password : null;

  if (email === null || password === null || password === "") {
    throw badRequest();
  }

  return { email, password };
}

function parseAuthSessionResult(value: unknown): AuthSessionResult | null {
  const record = asRecord(value);
  const user = asRecord(record?.user);

  if (record === null || user === null) {
    return null;
  }

  const token = typeof record.token === "string" ? record.token : null;

  return { token, user };
}

function parseCurrentSession(value: unknown): CurrentSessionResult | null {
  const record = asRecord(value);
  const session = asRecord(record?.session);
  const user = asRecord(record?.user);
  const token = requiredString(session?.token);

  if (record === null || session === null || user === null || token === null) {
    return null;
  }

  return {
    token,
    user,
    active: user.active === true,
  };
}

function normalizeUser(user: Record<string, unknown>): NormalizedUser {
  const id = requiredString(user.id);
  const email = requiredString(user.email);
  const displayName = requiredString(user.name);
  const roleValue = user.role;

  if (
    id === null ||
    email === null ||
    displayName === null ||
    (roleValue !== "passenger" &&
      roleValue !== "operator" &&
      roleValue !== "admin") ||
    typeof user.active !== "boolean"
  ) {
    throw internalError();
  }

  const role = roleValue as NormalizedUser["role"];
  const normalized: NormalizedUser = {
    id,
    email,
    role,
    displayName,
    active: user.active,
    phone: typeof user.phone === "string" ? user.phone : null,
  };

  if (role === "operator" && typeof user.operatorId === "string") {
    normalized.operatorId = user.operatorId;
  }

  return normalized;
}

async function assertActiveUserForContext(
  context: SignInLookupContext,
  email: string,
): Promise<void> {
  const lookup = asRecord(
    await context.internalAdapter.findUserByEmail(email.toLowerCase()),
  );
  const user = asRecord(lookup?.user);

  if (user !== null && user.active !== true) {
    throw unauthorized();
  }
}

function normalizeAuthPath(requestUrl: string, basePath: string): string {
  let pathname: string;

  try {
    pathname = new URL(requestUrl, "https://better-auth.invalid").pathname;
  } catch {
    return "/";
  }

  const normalizedBase = `/${basePath.split("/").filter(Boolean).join("/")}`;

  if (
    normalizedBase !== "/" &&
    (pathname === normalizedBase || pathname.startsWith(`${normalizedBase}/`))
  ) {
    pathname = pathname.slice(normalizedBase.length) || "/";
  }

  return pathname.replace(/\/+$/, "") || "/";
}

function contractCodeForStatus(status: number): string {
  if (status === 400 || status === 422) {
    return "VALIDATION_ERROR";
  }

  if (status === 401) {
    return "UNAUTHENTICATED";
  }

  if (status === 403) {
    return "FORBIDDEN";
  }

  if (status === 404) {
    return "NOT_FOUND";
  }

  if (status === 409) {
    return "CONFLICT";
  }

  if (status === 503) {
    return "SERVICE_UNAVAILABLE";
  }

  return "INTERNAL_SERVER_ERROR";
}

function contractMessageForStatus(status: number): string {
  if (status === 400 || status === 422) {
    return "Validation failed";
  }

  if (status === 401) {
    return "Authentication required";
  }

  if (status === 403) {
    return "Request rejected";
  }

  if (status === 404) {
    return "Not found";
  }

  if (status === 409) {
    return "Conflict";
  }

  if (status === 503) {
    return "Authentication service unavailable";
  }

  return "Internal server error";
}

/**
 * Application contract aliases and native-route restriction.
 *
 * The endpoints delegate hashing, verification, sessions, and cookies to the
 * same Better Auth instance and adapter. Native HTTP routes are restricted to
 * the four aliases plus `/ok`; `disabledPaths` remains an additional guard.
 */
export function authAliasPlugin(
  options: AuthAliasPluginOptions,
): BetterAuthPlugin {
  // OAuth endpoints are part of the approved Google sign-in flow: the browser
  // starts it through `/sign-in/social` and Google returns to `/callback/google`.
  const nativePaths = new Set<string>([
    "/register",
    "/login",
    "/logout",
    "/me",
    "/sign-in/social",
    "/callback/google",
    ...(options.allowedNativePaths ?? ["/ok"]).map((path) =>
      normalizeAuthPath(path, options.basePath),
    ),
  ]);

  const forcedOrigin = createAuthMiddleware(async (ctx) => {
    const request = ctx.request;

    if (
      !request ||
      request.method === "GET" ||
      request.method === "HEAD" ||
      request.method === "OPTIONS"
    ) {
      return;
    }

    const origin = request.headers.get("origin");
    const referer = request.headers.get("referer");
    let candidate = origin;

    if (
      candidate === "null" &&
      request.headers.get("sec-fetch-site") === "same-origin"
    ) {
      candidate = ctx.context.baseURL;
    }

    if (!candidate || candidate === "null") {
      candidate = referer ?? null;
    }

    if (
      !candidate ||
      candidate === "null" ||
      !ctx.context.isTrustedOrigin(candidate, { allowRelativePaths: false })
    ) {
      throw forbidden();
    }
  });

  // The hook enforces the rule even for server-side sign-in dispatches.
  function enforceInactiveSignIn() {
    return createAuthMiddleware(async (ctx) => {
      const body = asRecord(ctx.body);
      const email = requiredString(body?.email);

      if (email === null) {
        return;
      }

      try {
        await assertActiveUserForContext(ctx.context, email);
      } catch (error) {
        throw mapError(error);
      }
    });
  }

  const register = createAuthEndpoint(
    "/register",
    {
      method: "POST",
      use: [forcedOrigin, formCsrfMiddleware],
      metadata: {
        noStore: true,
        allowedMediaTypes: ["application/json"],
      },
    },
    async (ctx) => {
      const input = parseRegisterBody(ctx.body);
      const headers = ctx.request?.headers;

      if (!headers) {
        throw internalError();
      }

      let result: HeaderDispatchResult;

      try {
        result = asHeaderDispatchResult(
          await dispatchAuthEndpoint(nativeSignUp, {
            context: ctx.context,
            headers,
            body: {
              name: input.displayName,
              email: input.email,
              password: input.password,
              ...(input.phone === undefined ? {} : { phone: input.phone }),
            },
            returnHeaders: true,
          }),
        );
      } catch (error) {
        throw mapError(error);
      }

      const value = unwrapDispatch(result);
      const authResult = parseAuthSessionResult(value);

      if (
        authResult === null ||
        authResult.token === null ||
        authResult.user.active !== true
      ) {
        throw internalError();
      }

      copySetCookies(result.headers, ctx.responseHeaders);
      ctx.setStatus(201);

      return ctx.json({
        user: normalizeUser(authResult.user),
        csrfToken: issueCsrfToken(
          authResult.token,
          ctx.context.secret,
        ),
      });
    },
  );

  const login = createAuthEndpoint(
    "/login",
    {
      method: "POST",
      use: [forcedOrigin, formCsrfMiddleware],
      metadata: {
        noStore: true,
        allowedMediaTypes: ["application/json"],
      },
    },
    async (ctx) => {
      const input = parseLoginBody(ctx.body);
      const headers = ctx.request?.headers;

      if (!headers) {
        throw internalError();
      }

      try {
        await assertActiveUserForContext(ctx.context, input.email);
      } catch (error) {
        throw mapError(error);
      }

      let result: HeaderDispatchResult;

      try {
        result = asHeaderDispatchResult(
          await dispatchAuthEndpoint(nativeSignIn, {
            context: ctx.context,
            headers,
            body: { email: input.email, password: input.password },
            returnHeaders: true,
          }),
        );
      } catch (error) {
        throw mapError(error);
      }

      const value = unwrapDispatch(result);
      const authResult = parseAuthSessionResult(value);

      if (authResult === null || authResult.token === null) {
        throw internalError();
      }

      if (authResult.user.active !== true) {
        try {
          await ctx.context.internalAdapter.deleteSession(authResult.token);
        } catch {
          // The generic 401 is preserved even if cleanup cannot run.
        }
        throw unauthorized();
      }

      copySetCookies(result.headers, ctx.responseHeaders);
      ctx.setStatus(200);

      return ctx.json({
        user: normalizeUser(authResult.user),
        csrfToken: issueCsrfToken(authResult.token, ctx.context.secret),
      });
    },
  );

  const logout = createAuthEndpoint(
    "/logout",
    {
      method: "POST",
      use: [forcedOrigin, formCsrfMiddleware],
      metadata: {
        noStore: true,
        allowedMediaTypes: ["application/json"],
      },
    },
    async (ctx) => {
      const headers = ctx.request?.headers;

      if (!headers) {
        throw internalError();
      }

      let current: CurrentSessionResult | null;

      try {
        const value = unwrapDispatch(
          asHeaderDispatchResult(
            await dispatchAuthEndpoint(nativeGetSession, {
              context: ctx.context,
              headers,
              query: { disableCookieCache: true },
              returnHeaders: true,
            }),
          ),
        );
        current = parseCurrentSession(value);
      } catch (error) {
        throw mapError(error);
      }

      if (current === null || !current.active) {
        throw unauthorized();
      }

      const csrfToken = headers.get("x-csrf-token");

      if (
        !verifyCsrfToken(csrfToken, current.token, ctx.context.secret)
      ) {
        throw forbidden();
      }

      let result: HeaderDispatchResult;

      try {
        result = asHeaderDispatchResult(
          await dispatchAuthEndpoint(signOut, {
            context: ctx.context,
            headers,
            body: {},
            returnHeaders: true,
          }),
        );
      } catch (error) {
        throw mapError(error);
      }

      unwrapDispatch(result);
      copySetCookies(result.headers, ctx.responseHeaders);
      ctx.setStatus(204);

      return new Response(null, { status: 204 });
    },
  );

  const me = createAuthEndpoint(
    "/me",
    {
      method: "GET",
      metadata: {
        noStore: true,
      },
    },
    async (ctx) => {
      const headers = ctx.request?.headers;

      if (!headers) {
        throw internalError();
      }

      let current: CurrentSessionResult | null;

      try {
        const value = unwrapDispatch(
          asHeaderDispatchResult(
            await dispatchAuthEndpoint(nativeGetSession, {
              context: ctx.context,
              headers,
              query: { disableCookieCache: true },
              returnHeaders: true,
            }),
          ),
        );
        current = parseCurrentSession(value);
      } catch (error) {
        throw mapError(error);
      }

      if (current === null || !current.active) {
        throw unauthorized();
      }

      return ctx.json({
        user: normalizeUser(current.user),
        csrfToken: issueCsrfToken(current.token, ctx.context.secret),
      });
    },
  );

  return {
    id: "auth-contract-aliases",
    endpoints: { register, login, logout, me },
    onRequest: async (request) => {
      const path = normalizeAuthPath(request.url, options.basePath);

      if (!nativePaths.has(path)) {
        return {
          response: new Response("Not Found", {
            status: 404,
            headers: { "Cache-Control": "no-store" },
          }),
        };
      }

      return;
    },
    onResponse: async (response) => {
      if (
        response.status < 400 ||
        response.status === 404 ||
        !response.headers
          .get("content-type")
          ?.toLowerCase()
          .includes("application/json")
      ) {
        return;
      }

      let payload: unknown;

      try {
        payload = await response.clone().json();
      } catch {
        return;
      }

      const body = asRecord(payload);

      if (body === null || "error" in body) {
        return;
      }

      const headers = new Headers(response.headers);
      headers.delete("content-length");

      return {
        response: new Response(
          JSON.stringify({
            error: {
              code: contractCodeForStatus(response.status),
              message: contractMessageForStatus(response.status),
            },
          }),
          { status: response.status, headers },
        ),
      };
    },
    hooks: {
      before: [
        {
          matcher: (context) => context.path === "/sign-in/email",
          handler: enforceInactiveSignIn(),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
