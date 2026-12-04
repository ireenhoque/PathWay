import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";

import { env } from "./env.js";
import { getMongoClient, getMongoDatabase } from "./mongo.js";
import { authAliasPlugin } from "../plugins/auth-aliases.js";

const AUTH_BASE_PATH = `${env.apiBasePath}/auth`;

function createAuthInstance() {
  return betterAuth({
    appName: "Bus Ticket Booking",
    // Public frontend origin; the Express backend is reached through the
    // Next.js `/api/v1/:path*` rewrite configured in the client project.
    baseURL: env.authUrl,
    basePath: AUTH_BASE_PATH,
    secret: env.sessionSecret,
    database: mongodbAdapter(getMongoDatabase(), { client: getMongoClient() }),
    plugins: [authAliasPlugin({ basePath: AUTH_BASE_PATH })],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    // Google OAuth is configured here, on the Express backend. Better Auth
    // derives the callback URL as <resolved baseURL>/api/v1/auth/callback/google.
    socialProviders: {
      google: {
        clientId: env.googleClientId,
        clientSecret: env.googleClientSecret,
      },
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: true,
          defaultValue: "passenger",
          input: false,
        },
        active: {
          type: "boolean",
          required: true,
          defaultValue: true,
          input: false,
        },
        operatorId: {
          type: "string",
          required: false,
          defaultValue: null,
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: null,
        },
      },
    },
    session: {
      cookieCache: {
        enabled: false,
      },
    },
    advanced: {
      useSecureCookies: false,
      cookies: {
        session_token: {
          name: "session",
          attributes: {
            httpOnly: true,
            sameSite: "lax",
            secure: env.secureCookies,
            path: "/",
          },
        },
      },
    },
    trustedOrigins: env.trustedOrigins,
    disabledPaths: ["/sign-up/email", "/sign-in/email"],
  });
}

export type AuthInstance = ReturnType<typeof createAuthInstance>;

let authInstance: AuthInstance | undefined;

/**
 * Lazily constructs and caches the production Better Auth instance so importing
 * Express app/middleware modules during unit tests does not initialize MongoDB.
 */
export function getAuth(): AuthInstance {
  authInstance ??= createAuthInstance();
  return authInstance;
}
