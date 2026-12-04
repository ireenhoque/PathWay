import assert from "node:assert/strict";
import { test } from "node:test";

import {
  issueCsrfToken,
  verifyCsrfToken,
} from "../src/config/csrf-token.js";

const SECRET = "test-secret-with-at-least-32-characters";
const SESSION_TOKEN = "session-token-one";

test("[mocked] CSRF token verifies for the issuing session", () => {
  const token = issueCsrfToken(SESSION_TOKEN, SECRET);

  assert.equal(verifyCsrfToken(token, SESSION_TOKEN, SECRET), true);
  assert.equal(token.split(".").length, 3);
  assert.ok(!token.includes(SESSION_TOKEN));
});

test("[mocked] CSRF token rejects missing, tampered, and wrong-session tokens", () => {
  const token = issueCsrfToken(SESSION_TOKEN, SECRET);
  const [version, expiresAt, providedSignature] = token.split(".") as [
    string,
    string,
    string,
  ];
  const firstCharacter = providedSignature.slice(0, 1);
  const replacement = firstCharacter === "A" ? "B" : "A";
  const tampered = [
    version,
    expiresAt,
    `${replacement}${providedSignature.slice(1)}`,
  ].join(".");

  assert.equal(verifyCsrfToken(undefined, SESSION_TOKEN, SECRET), false);
  assert.equal(verifyCsrfToken("", SESSION_TOKEN, SECRET), false);
  assert.equal(verifyCsrfToken(tampered, SESSION_TOKEN, SECRET), false);
  assert.equal(
    verifyCsrfToken(token, "a-different-session-token", SECRET),
    false,
  );
  assert.equal(
    verifyCsrfToken(token, SESSION_TOKEN, "a-different-test-secret"),
    false,
  );
});

test("[mocked] CSRF token rejects expired tokens", () => {
  const token = issueCsrfToken(SESSION_TOKEN, SECRET, -1);

  assert.equal(verifyCsrfToken(token, SESSION_TOKEN, SECRET), false);
});
