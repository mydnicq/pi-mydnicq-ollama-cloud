import assert from "node:assert/strict";
import { test } from "node:test";
import { listOverrideIds, mergeModelOverrides, type ModelsJson } from "./models-json.ts";

const providerId = "exe-dev-ollama-cloud";

test("new overrides are added and reported", () => {
  const result = mergeModelOverrides({
    modelsJson: {},
    providerId,
    overrides: { "deepseek-v4.1-flash": { contextWindow: 1_048_576, maxTokens: 384_000 } },
  });
  assert.deepEqual(result.addedIds, ["deepseek-v4.1-flash"]);
  assert.deepEqual(result.changedIds, []);
  assert.deepEqual(listOverrideIds(result.next, providerId), ["deepseek-v4.1-flash"]);
});

test("unchanged overrides report no work", () => {
  const first = mergeModelOverrides({
    modelsJson: {},
    providerId,
    overrides: { "deepseek-v4.1-flash": { contextWindow: 1_048_576, maxTokens: 384_000 } },
  });
  const second = mergeModelOverrides({
    modelsJson: first.next,
    providerId,
    overrides: { "deepseek-v4.1-flash": { contextWindow: 1_048_576, maxTokens: 384_000 } },
  });
  assert.deepEqual(second.addedIds, []);
  assert.deepEqual(second.changedIds, []);
});

test("changed context window is reported", () => {
  const before: ModelsJson = {
    providers: { [providerId]: { modelOverrides: { glm: { contextWindow: 128_000 } } } },
  };
  const result = mergeModelOverrides({
    modelsJson: before,
    providerId,
    overrides: { glm: { contextWindow: 1_048_576 } },
  });
  assert.deepEqual(result.changedIds, ["glm"]);
  assert.equal(result.next.providers?.[providerId]?.modelOverrides?.glm.contextWindow, 1_048_576);
});

test("user fields outside the managed set survive", () => {
  const before: ModelsJson = {
    providers: {
      [providerId]: {
        apiKey: "keep-me",
        modelOverrides: {
          glm: { contextWindow: 1, samplingParams: { temperature: 0.5 }, thinkingLevelMap: { off: null } },
        },
      },
    },
  };
  const result = mergeModelOverrides({
    modelsJson: before,
    providerId,
    overrides: { glm: { contextWindow: 1_048_576, thinkingLevelMap: { off: "none" } } },
    preserveUserThinkingLevelMap: true,
  });
  const entry = result.next.providers?.[providerId]?.modelOverrides?.glm as Record<string, unknown>;
  assert.equal(entry.contextWindow, 1_048_576);
  assert.deepEqual(entry.samplingParams, { temperature: 0.5 });
  assert.deepEqual(entry.thinkingLevelMap, { off: null });
  assert.equal(result.next.providers?.[providerId]?.apiKey, "keep-me");
});

test("other providers and top-level keys are untouched", () => {
  const before: ModelsJson = {
    $schema: "https://pi.dev/schemas/models.schema.json",
    providers: { nvidia: { models: [{ id: "keep" }] } },
  };
  const result = mergeModelOverrides({
    modelsJson: before,
    providerId,
    overrides: { glm: { contextWindow: 1_048_576 } },
  });
  assert.equal(result.next.$schema, before.$schema);
  assert.deepEqual(result.next.providers?.nvidia, { models: [{ id: "keep" }] });
});

test("alias and bare ids are separate override keys", () => {
  const result = mergeModelOverrides({
    modelsJson: {},
    providerId,
    overrides: {
      "deepseek-v4.1-flash:1017": { contextWindow: 1_048_576 },
      "deepseek-v4.1-flash:1017@llm": { contextWindow: 1_048_576 },
    },
  });
  assert.deepEqual(listOverrideIds(result.next, providerId), [
    "deepseek-v4.1-flash:1017",
    "deepseek-v4.1-flash:1017@llm",
  ]);
});
