import assert from "node:assert/strict";
import { test } from "node:test";
import { flattenCatalogModels, readIntegrationList } from "./gateway-catalog.ts";

test("integration list keeps only llm integrations", () => {
  const list = readIntegrationList({
    integrations: [
      { name: "notify", type: "notify" },
      { name: "llm", type: "llm" },
      { name: "team-llm", type: "llm", team: true },
      { type: "llm" },
    ],
  });
  assert.deepEqual(list, [
    { name: "llm", isTeam: false },
    { name: "team-llm", isTeam: true },
  ]);
});

test("flat catalogue models keep native ids and providers", () => {
  const models = flattenCatalogModels({
    models: [
      { id: "ollama-cloud/deepseek-v4.1-flash", native_id: "deepseek-v4.1-flash", provider: "ollama-cloud", apis: ["openai_chat"] },
      { id: "openai/gpt-6.1-sol", provider: "openai", apis: ["openai_responses"] },
    ],
  });
  assert.equal(models.length, 2);
  assert.equal(models[0].nativeId, "deepseek-v4.1-flash");
  assert.deepEqual(models[0].apis, ["openai_chat"]);
  // Without native_id, the provider prefix is stripped from the gateway id.
  assert.equal(models[1].nativeId, "gpt-6.1-sol");
});

test("provider-shaped catalogues flatten into the same list", () => {
  const models = flattenCatalogModels({
    schema_version: 1,
    providers: [
      {
        id: "ollama-cloud",
        models: [{ id: "glm-5.3", native_id: "glm-5.3", apis: ["openai_chat"] }],
      },
    ],
  });
  assert.deepEqual(models.map((model) => `${model.provider}/${model.nativeId}`), ["ollama-cloud/glm-5.3"]);
});

test("duplicate provider and native pairs collapse", () => {
  const models = flattenCatalogModels({
    models: [
      { id: "a/glm", native_id: "glm", provider: "a" },
      { id: "a/glm", native_id: "glm", provider: "a" },
    ],
  });
  assert.equal(models.length, 1);
});
