import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONFIG, providerIdForMode, resolveMode } from "./config.ts";

const config = { ...DEFAULT_CONFIG };

test("auto picks exe on a VM and local elsewhere", () => {
  assert.equal(resolveMode("auto", true), "exe");
  assert.equal(resolveMode("auto", false), "local");
});

test("an explicit mode wins over the marker", () => {
  assert.equal(resolveMode("local", true), "local");
  assert.equal(resolveMode("exe", false), "exe");
});

test("each mode maps to its own provider id", () => {
  assert.equal(providerIdForMode(config, "local"), "ollama-cloud");
  assert.equal(providerIdForMode(config, "exe"), "exe-dev-ollama-cloud");
  assert.equal(config.gatewayProviderId, "ollama-cloud-gateway");
});
