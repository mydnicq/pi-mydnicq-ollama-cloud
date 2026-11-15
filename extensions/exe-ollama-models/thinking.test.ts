import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildThinkingLevelMap,
  enabledThinkingLevels,
  thinkingVocabularyFromModelsDev,
  thinkingVocabularyFromOllamaShow,
} from "./thinking.ts";

test("effort model with an off value maps every shared level", () => {
  const vocabulary = thinkingVocabularyFromOllamaShow({ values: [false, "low", "high", "max"] });
  assert.ok(vocabulary);
  const map = buildThinkingLevelMap(vocabulary);
  assert.deepEqual(enabledThinkingLevels(map), ["off", "low", "high", "max"]);
  assert.equal(map.off, "none");
  assert.equal(map.max, "max");
  assert.equal(map.medium, null);
});

test("model without an off value hides off", () => {
  const vocabulary = thinkingVocabularyFromOllamaShow({ values: ["low", "medium", "high", "xhigh", "max"] });
  assert.ok(vocabulary);
  const map = buildThinkingLevelMap(vocabulary);
  assert.equal(map.off, null);
  assert.deepEqual(enabledThinkingLevels(map), ["low", "medium", "high", "xhigh", "max"]);
});

test("toggle-only model exposes off and high", () => {
  const vocabulary = thinkingVocabularyFromOllamaShow({ values: [false, true] });
  assert.ok(vocabulary);
  const map = buildThinkingLevelMap(vocabulary);
  assert.equal(map.high, "high");
  assert.equal(map.off, "none");
  assert.deepEqual(enabledThinkingLevels(map), ["off", "high"]);
});

test("toggle that cannot be disabled leaves off hidden", () => {
  const vocabulary = thinkingVocabularyFromOllamaShow({ values: [true] });
  assert.ok(vocabulary);
  const map = buildThinkingLevelMap(vocabulary);
  assert.equal(map.off, null);
  assert.deepEqual(enabledThinkingLevels(map), ["high"]);
});

test("missing thinking block yields no vocabulary", () => {
  assert.equal(thinkingVocabularyFromOllamaShow({ values: [] }), undefined);
  assert.equal(thinkingVocabularyFromOllamaShow(undefined), undefined);
});

test("models.dev reasoning options produce the same map", () => {
  const vocabulary = thinkingVocabularyFromModelsDev([
    { type: "toggle" },
    { type: "effort", values: ["low", "high", "max"] },
  ]);
  assert.ok(vocabulary);
  assert.deepEqual(enabledThinkingLevels(buildThinkingLevelMap(vocabulary)), ["off", "low", "high", "max"]);
});

test("models.dev options without effort or toggle yield nothing", () => {
  assert.equal(thinkingVocabularyFromModelsDev([]), undefined);
  assert.equal(thinkingVocabularyFromModelsDev([{ type: "effort", values: [] }]), undefined);
});
