import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONFIG } from "./config.ts";
import { resolveOllamaModelOverride } from "./resolve.ts";

const config = { ...DEFAULT_CONFIG };

test("ollama show wins over models.dev for the context window", () => {
  const resolved = resolveOllamaModelOverride({
    nativeId: "deepseek-v4.1-flash",
    show: { capabilities: ["completion", "thinking", "vision"], contextWindow: 1_048_576 },
    modelsDevModel: { id: "deepseek-v4.1-flash", contextWindow: 999, maxOutput: 384_000 },
    config,
  });
  assert.equal(resolved.override.contextWindow, 1_048_576);
  assert.equal(resolved.contextWindowSource, "ollama-show");
  assert.equal(resolved.override.maxTokens, 384_000);
  assert.equal(resolved.override.reasoning, true);
  assert.deepEqual(resolved.override.input, ["text", "image"]);
});

test("models.dev fills the gap when /api/show is unavailable", () => {
  const resolved = resolveOllamaModelOverride({
    nativeId: "glm-5.3",
    modelsDevModel: {
      id: "glm-5.3",
      contextWindow: 1_048_576,
      maxOutput: 131_072,
      reasoning: true,
      reasoningOptions: [{ type: "toggle" }, { type: "effort", values: ["low", "high", "max"] }],
      inputModalities: ["text"],
    },
    config,
  });
  assert.equal(resolved.contextWindowSource, "models-dev");
  assert.equal(resolved.override.contextWindow, 1_048_576);
  assert.equal(resolved.thinkingSource, "models-dev");
  assert.equal(resolved.override.thinkingLevelMap?.off, "none");
  assert.equal(resolved.override.thinkingLevelMap?.medium, null);
});

test("no context window anywhere marks the model unresolved", () => {
  const resolved = resolveOllamaModelOverride({ nativeId: "unknown-model", config });
  assert.equal(resolved.contextWindowSource, "unresolved");
  assert.equal(resolved.override.contextWindow, undefined);
});

test("output limit falls back to the configured default", () => {
  const resolved = resolveOllamaModelOverride({
    nativeId: "clef:27b",
    show: { capabilities: ["completion", "vision"], contextWindow: 65_536 },
    config,
  });
  assert.equal(resolved.override.maxTokens, config.defaultMaxTokens);
  assert.equal(resolved.override.reasoning, false);
  assert.equal(resolved.override.thinkingLevelMap, undefined);
});

test("a non-thinking model gets no thinking map", () => {
  const resolved = resolveOllamaModelOverride({
    nativeId: "gemma4:31b",
    show: { capabilities: ["completion", "thinking"], contextWindow: 262_144, thinking: { values: [false, true] } },
    config,
  });
  assert.equal(resolved.override.reasoning, true);
  assert.equal(resolved.override.thinkingLevelMap?.high, "high");
  assert.equal(resolved.override.thinkingLevelMap?.max, null);
});

test("cost and input sync are gated by config", () => {
  const disabled = resolveOllamaModelOverride({
    nativeId: "kimi-k3",
    show: { capabilities: ["completion", "thinking", "vision"], contextWindow: 1_048_576 },
    modelsDevModel: {
      id: "kimi-k3",
      maxOutput: 131_072,
      cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
    },
    config: { ...config, syncCost: false, syncInput: false },
  });
  assert.equal(disabled.override.cost, undefined);
  assert.equal(disabled.override.input, undefined);

  const enabled = resolveOllamaModelOverride({
    nativeId: "kimi-k3",
    show: { capabilities: ["completion", "thinking", "vision"], contextWindow: 1_048_576 },
    modelsDevModel: {
      id: "kimi-k3",
      maxOutput: 131_072,
      cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
    },
    config,
  });
  assert.deepEqual(enabled.override.cost, { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 });
  assert.deepEqual(enabled.override.input, ["text", "image"]);
});
