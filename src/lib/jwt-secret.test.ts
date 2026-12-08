import test from "node:test";
import assert from "node:assert/strict";
import { DEV_FALLBACK_SECRET, resolveJwtSecret } from "./jwt-secret.ts";

test("production без AUTH_SECRET бросает ошибку", () => {
  assert.throws(() => resolveJwtSecret(undefined, "production"), /AUTH_SECRET/);
  assert.throws(() => resolveJwtSecret("", "production"), /AUTH_SECRET/);
});

test("production с dev-значением секрета бросает ошибку", () => {
  assert.throws(() => resolveJwtSecret(DEV_FALLBACK_SECRET, "production"), /AUTH_SECRET/);
});

test("production с заданным секретом возвращает его", () => {
  assert.equal(resolveJwtSecret("real-secret", "production"), "real-secret");
});

test("dev без AUTH_SECRET использует dev-значение", () => {
  assert.equal(resolveJwtSecret(undefined, "development"), DEV_FALLBACK_SECRET);
  assert.equal(resolveJwtSecret("", "test"), DEV_FALLBACK_SECRET);
});

test("dev с заданным секретом возвращает его", () => {
  assert.equal(resolveJwtSecret("custom", "development"), "custom");
});
