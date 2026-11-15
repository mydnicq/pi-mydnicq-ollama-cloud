/**
 * Turn one gateway model plus its metadata sources into a models.json
 * `modelOverrides` entry.
 *
 * Resolution order, highest priority first:
 *   context window  Ollama /api/show  ->  models.dev limit.context
 *   output limit    models.dev limit.output  ->  config.defaultMaxTokens
 *   reasoning       Ollama capabilities  ->  models.dev reasoning flag
 *   thinking levels Ollama thinking.values  ->  models.dev reasoning_options
 *   input modes     Ollama vision capability (config.syncInput)
 *   cost            models.dev cost (config.syncCost)
 *
 * The gateway itself reports none of these. See README.md for the measurements.
 */

import type { ExeOllamaModelsConfig } from "./config.ts";
import type { ModelsDevModel } from "./models-dev.ts";
import type { OllamaShowInfo } from "./ollama-show.ts";
import {
  buildThinkingLevelMap,
  thinkingVocabularyFromModelsDev,
  thinkingVocabularyFromOllamaShow,
  type ThinkingLevelMap,
} from "./thinking.ts";

export interface ModelCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** The fields this extension owns in a `modelOverrides` entry. */
export interface OllamaModelOverride {
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  thinkingLevelMap?: ThinkingLevelMap;
  input?: Array<"text" | "image">;
  cost?: ModelCost;
}

export type ContextWindowSource = "ollama-show" | "models-dev" | "unresolved";
export type ThinkingSource = "ollama-show" | "models-dev" | "none";

export interface ResolveOllamaModelOverrideInput {
  nativeId: string;
  show?: OllamaShowInfo;
  modelsDevModel?: ModelsDevModel;
  config: ExeOllamaModelsConfig;
}

export interface ResolvedOllamaModelOverride {
  override: OllamaModelOverride;
  contextWindowSource: ContextWindowSource;
  thinkingSource: ThinkingSource;
}

/** Build the override fields for one model. Never throws. */
export function resolveOllamaModelOverride(
  input: ResolveOllamaModelOverrideInput,
): ResolvedOllamaModelOverride {
  const { show, modelsDevModel, config } = input;

  const contextWindow = show?.contextWindow ?? modelsDevModel?.contextWindow;
  const contextWindowSource: ContextWindowSource =
    show?.contextWindow !== undefined ? "ollama-show" : contextWindow !== undefined ? "models-dev" : "unresolved";

  const override: OllamaModelOverride = {};
  if (contextWindow !== undefined) override.contextWindow = contextWindow;
  override.maxTokens = modelsDevModel?.maxOutput ?? config.defaultMaxTokens;

  const reasoning = show
    ? show.capabilities.includes("thinking")
    : modelsDevModel?.reasoning === true;
  override.reasoning = reasoning;

  const thinking = resolveThinkingLevelMap(input);
  if (thinking.source !== "none" && reasoning) {
    override.thinkingLevelMap = thinking.map;
  }

  if (config.syncInput) {
    const inputModes = resolveInputModes(show, modelsDevModel);
    if (inputModes) override.input = inputModes;
  }

  if (config.syncCost && modelsDevModel?.cost) {
    override.cost = { ...modelsDevModel.cost };
  }

  return { override, contextWindowSource, thinkingSource: thinking.source };
}

function resolveThinkingLevelMap(input: ResolveOllamaModelOverrideInput): {
  map?: ThinkingLevelMap;
  source: ThinkingSource;
} {
  const fromOllama = thinkingVocabularyFromOllamaShow(input.show?.thinking);
  if (fromOllama) return { map: buildThinkingLevelMap(fromOllama), source: "ollama-show" };

  const fromModelsDev = thinkingVocabularyFromModelsDev(input.modelsDevModel?.reasoningOptions);
  if (fromModelsDev) return { map: buildThinkingLevelMap(fromModelsDev), source: "models-dev" };

  return { source: "none" };
}

function resolveInputModes(
  show: OllamaShowInfo | undefined,
  modelsDevModel: ModelsDevModel | undefined,
): Array<"text" | "image"> | undefined {
  if (show) {
    return show.capabilities.includes("vision") ? ["text", "image"] : ["text"];
  }
  const modalities = modelsDevModel?.inputModalities;
  if (!modalities || modalities.length === 0) return undefined;
  return modalities.includes("image") ? ["text", "image"] : ["text"];
}
