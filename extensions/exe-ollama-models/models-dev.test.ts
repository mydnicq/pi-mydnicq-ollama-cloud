import assert from "node:assert/strict";
import { test } from "node:test";
import { lookupModelsDevModel, modelIdCandidates, parseModelsDevPayload } from "./models-dev.ts";

const payload = {
  "ollama-cloud": {
    models: {
      "deepseek-v4.1-flash": {
        limit: { context: 1048576, output: 384000 },
        cost: { input: 0.15, output: 0.6, cache_read: 0.003 },
        reasoning: true,
        reasoning_options: [{ type: "toggle" }, { type: "effort", values: ["low", "high", "max"] }],
        modalities: { input: ["text", "image"] },
      },
      "gpt-oss:20b": { limit: { context: 131072, output: 32768 }, reasoning: true },
    },
  },
};

test("payload parsing reads limits, cost, and options", () => {
  const models = parseModelsDevPayload(payload, "ollama-cloud");
  const model = models.get("deepseek-v4.1-flash");
  assert.ok(model);
  assert.equal(model.contextWindow, 1_048_576);
  assert.equal(model.maxOutput, 384_000);
  assert.deepEqual(model.cost, { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 });
  assert.deepEqual(model.reasoningOptions?.[1].values, ["low", "high", "max"]);
  assert.deepEqual(model.inputModalities, ["text", "image"]);
});

test("a missing provider section yields an empty map", () => {
  assert.equal(parseModelsDevPayload(payload, "nope").size, 0);
});

test("candidates strip integration alias and numeric routing variant", () => {
  assert.deepEqual(modelIdCandidates("deepseek-v4.1-flash:1017@llm"), [
    "deepseek-v4.1-flash:1017@llm",
    "deepseek-v4.1-flash:1017",
    "deepseek-v4.1-flash",
  ]);
});

test("named tags survive candidate generation", () => {
  assert.deepEqual(modelIdCandidates("gpt-oss:20b"), ["gpt-oss:20b"]);
});

test("lookup finds the base model behind a routed alias", () => {
  const models = parseModelsDevPayload(payload, "ollama-cloud");
  assert.equal(lookupModelsDevModel(models, "deepseek-v4.1-flash:1017@llm")?.id, "deepseek-v4.1-flash");
  assert.equal(lookupModelsDevModel(models, "gpt-oss:20b")?.id, "gpt-oss:20b");
  assert.equal(lookupModelsDevModel(models, "missing"), undefined);
});
