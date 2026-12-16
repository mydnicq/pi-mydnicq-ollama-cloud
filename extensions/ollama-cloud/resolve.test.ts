import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONFIG } from "./config.ts";
import { resolveOllamaModelMetadata } from "./resolve.ts";

const config = { ...DEFAULT_CONFIG };

test("show supplies context, vision and thinking levels", () => {
  const resolved = resolveOllamaModelMetadata({
    nativeId: "deepseek-v4.1-flash",
    show: {
      contextWindow: 1_048_576,
      capabilities: ["completion", "thinking", "vision"],
      thinking: { values: [false, "low", "high", "max"], default: "high" },
    },
    config,
  });

  assert.equal(resolved.contextWindow, 1_048_576);
  assert.equal(resolved.maxTokens, 32_768);
  assert.equal(resolved.reasoning, true);
  assert.deepEqual(resolved.input, ["text", "image"]);
  assert.equal(resolved.thinkingLevelMap?.off, "none");
  assert.equal(resolved.thinkingLevelMap?.low, "low");
  assert.equal(resolved.thinkingLevelMap?.medium, null);
  assert.equal(resolved.thinkingLevelMap?.high, "high");
  assert.equal(resolved.thinkingLevelMap?.max, "max");
});

test("no show answer marks the model unresolved", () => {
  const resolved = resolveOllamaModelMetadata({ nativeId: "unknown-model", config });
  assert.equal(resolved.contextWindow, undefined);
  assert.equal(resolved.reasoning, false);
  assert.equal(resolved.thinkingLevelMap, undefined);
});

test("a per-model budget overrides the default", () => {
  const resolved = resolveOllamaModelMetadata({
    nativeId: "deepseek-v4.1-flash:1214",
    show: { contextWindow: 1_048_576, capabilities: ["completion"] },
    config: { ...config, modelMaxTokens: { "deepseek-v4.1-flash:1214": 65_536 } },
  });
  assert.equal(resolved.maxTokens, 65_536);
});

test("a non-thinking model gets no thinking map", () => {
  const resolved = resolveOllamaModelMetadata({
    nativeId: "gemma4:31b",
    show: { contextWindow: 262_144, capabilities: ["completion", "thinking"], thinking: { values: [false, true] } },
    config,
  });
  assert.equal(resolved.reasoning, true);
  assert.equal(resolved.thinkingLevelMap?.high, "high");
  assert.equal(resolved.thinkingLevelMap?.max, null);
});

test("syncInput false keeps the text input mode", () => {
  const resolved = resolveOllamaModelMetadata({
    nativeId: "kimi-k3",
    show: { contextWindow: 1_048_576, capabilities: ["completion", "vision"] },
    config: { ...config, syncInput: false },
  });
  assert.deepEqual(resolved.input, ["text"]);
});
