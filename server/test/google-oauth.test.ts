import assert from "node:assert/strict";
import { test } from "node:test";

// Synthetic frontend origin: Better Auth's public base URL is the origin the
// browser uses for /api/v1, while Express remains behind the Next.js rewrite.
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/google-oauth-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const { getAuth } = await import("../src/config/auth.js");
const { env } = await import("../src/config/env.js");

test("[mocked] Google provider uses server-only credentials and derived callback URL", () => {
  const auth = getAuth();
  const google = auth.options.socialProviders?.google;

  assert.ok(google);
  assert.equal(google.clientId, env.googleClientId);
  assert.equal(google.clientSecret, env.googleClientSecret);
  assert.equal(auth.options.secret, env.sessionSecret);
  assert.equal(auth.options.basePath, "/api/v1/auth");
  assert.equal(auth.options.baseURL, env.authUrl);
  assert.equal(env.authUrl, "http://localhost:3000");
  assert.ok(env.trustedOrigins.includes("http://localhost:3000"));
  assert.equal(env.secureCookies, false);
  assert.equal(
    env.oauthCallbackUrl,
    "http://localhost:3000/api/v1/auth/callback/google",
  );
});

test("[mocked] email/password and contract aliases remain configured with Google enabled", () => {
  const auth = getAuth();

  assert.equal(auth.options.emailAndPassword?.enabled, true);
  assert.equal(auth.options.session?.cookieCache?.enabled, false);
  assert.equal(auth.options.advanced?.useSecureCookies, false);
  assert.ok(
    auth.options.plugins?.some(
      (plugin) => plugin.id === "auth-contract-aliases",
    ),
  );
});

test("[mocked] alias router allows Google OAuth endpoints and blocks unrelated native paths", async () => {
  const { authAliasPlugin } = await import("../src/plugins/auth-aliases.js");
  const plugin = authAliasPlugin({ basePath: "/api/v1/auth" });
  const onRequest = plugin.onRequest;

  assert.ok(onRequest);
  const ctx = {} as Parameters<NonNullable<typeof onRequest>>[1];

  for (const path of [
    "/api/v1/auth/sign-in/social",
    "/api/v1/auth/callback/google",
  ]) {
    const result = await onRequest(
      new Request(`http://localhost:3000${path}`),
      ctx,
    );
    assert.equal(result, undefined);
  }

  const blocked = await onRequest(
    new Request("http://localhost:3000/api/v1/auth/get-session"),
    ctx,
  );

  assert.ok(blocked && "response" in blocked);
  assert.equal(blocked.response.status, 404);
});
