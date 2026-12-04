import assert from "node:assert/strict";
import { test } from "node:test";
import { MongoNetworkError, MongoServerError } from "mongodb";

process.env.BETTER_AUTH_URL ??= "http://localhost:4000";
process.env.AUTH_TRUSTED_ORIGINS ??= "http://localhost:3000";
process.env.MONGODB_URI ??=
  "mongodb://127.0.0.1:1/mongo-error-classification-test?serverSelectionTimeoutMS=1&connectTimeoutMS=1";
process.env.BETTER_AUTH_SECRET ??= "test-secret-with-at-least-32-characters";
process.env.MONGODB_DB_NAME ??= "bus_ticket_booking_test";
process.env.GOOGLE_CLIENT_ID ??= "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET ??= "test-google-client-secret";

const {
  isMongoAvailabilityError,
  isMongoDuplicateKeyError,
  MongoAvailabilityError,
} = await import("../src/config/mongo.js");
const { MongoIndexReadinessError } = await import("../src/config/indexes.js");
const { classifySessionError } = await import("../src/middleware/session.js");

function serverError(code: number): MongoServerError {
  return new MongoServerError({ code, errmsg: "classification test" });
}

test("[mocked] duplicate-key errors are conflicts, not availability failures", () => {
  assert.equal(isMongoAvailabilityError(serverError(11000)), false);
  assert.equal(
    isMongoAvailabilityError({ name: "MongoBulkWriteError", code: 11000 }),
    false,
  );
});

test("[mocked] duplicate-key helper recognizes only code 11000", () => {
  assert.equal(isMongoDuplicateKeyError(serverError(11000)), true);
  assert.equal(isMongoDuplicateKeyError(serverError(85)), false);
  assert.equal(
    isMongoDuplicateKeyError(new Error("wrapped", { cause: serverError(11000) })),
    true,
  );
});

test("[mocked] index option and key conflicts are not availability failures", () => {
  assert.equal(isMongoAvailabilityError(serverError(85)), false);
  assert.equal(isMongoAvailabilityError(serverError(86)), false);
  assert.equal(isMongoAvailabilityError(new MongoIndexReadinessError("x")), false);
});

test("[mocked] wrapped conflict errors remain non-availability", () => {
  const wrapped = new Error("wrapped", { cause: serverError(11000) });

  assert.equal(isMongoAvailabilityError(wrapped), false);

  const deep = new Error("outer", {
    cause: new Error("inner", { cause: serverError(86) }),
  });

  assert.equal(isMongoAvailabilityError(deep), false);
});

test("[mocked] MongoDB authentication and authorization failures remain availability failures", () => {
  assert.equal(isMongoAvailabilityError(serverError(13)), true);
  assert.equal(isMongoAvailabilityError(serverError(18)), true);
});

test("[mocked] genuine connectivity and readiness failures remain availability failures", () => {
  assert.equal(isMongoAvailabilityError(new MongoNetworkError("offline")), true);
  assert.equal(
    isMongoAvailabilityError(new MongoAvailabilityError("not ready")),
    true,
  );
});

test("[mocked] unrelated errors remain non-availability", () => {
  assert.equal(isMongoAvailabilityError(new Error("bug")), false);
  assert.equal(isMongoAvailabilityError(null), false);
});

test("[mocked] session classification maps conflicts to internal and outages to infrastructure", () => {
  assert.equal(classifySessionError(serverError(11000)), "internal");
  assert.equal(classifySessionError(serverError(85)), "internal");
  assert.equal(
    classifySessionError(new MongoNetworkError("offline")),
    "infrastructure",
  );
});
