/**
 * Turn one model's Ollama metadata into the fields both modes need.
 *
 * The only metadata source is `POST /api/show`:
 *   - context window from `<architecture>.context_length`
 *   - capabilities: "thinking" and "vision"
 *   - thinking.values: the effort names the model accepts
 *
 * No external catalogue is used. models.dev lags new snapshot ids and can
 * publish an output cap that equals the whole context window, which the server
 * rejects. The output budget is configured, not discovered. See config.ts.
 */

import type { ExeOllamaModelsConfig } from "./config.ts";
import type { OllamaShowInfo } from "./ollama-show.ts";
import {
  buildThinkingLevelMap,
  thinkingVocabularyFromOllamaShow,
  type ThinkingLevelMap,
} from "./thinking.ts";

export interface ResolvedModelMetadata {
  /** Missing when `/api/show` had no answer and no cache entry existed. */
  contextWindow?: number;
  maxTokens: number;
  reasoning: boolean;
  thinkingLevelMap?: ThinkingLevelMap;
  input: Array<"text" | "image">;
}

export interface ResolveModelMetadataInput {
  nativeId: string;
  show?: OllamaShowInfo;
  config: ExeOllamaModelsConfig;
}

/** Build the metadata fields for one model. Never throws. */
export function resolveOllamaModelMetadata(
  input: ResolveModelMetadataInput,
): ResolvedModelMetadata {
  const { nativeId, show, config } = input;
  const capabilities = show?.capabilities ?? [];
  const reasoning = capabilities.includes("thinking");

  const vocabulary = reasoning ? thinkingVocabularyFromOllamaShow(show?.thinking) : undefined;
  const thinkingLevelMap = vocabulary ? buildThinkingLevelMap(vocabulary) : undefined;

  return {
    contextWindow: show?.contextWindow,
    maxTokens: config.modelMaxTokens[nativeId] ?? config.defaultMaxTokens,
    reasoning,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
    input: config.syncInput && capabilities.includes("vision") ? ["text", "image"] : ["text"],
  };
}
