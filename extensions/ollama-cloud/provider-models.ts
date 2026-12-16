/**
 * Shared mapping from resolved Ollama metadata to a Pi provider model config.
 *
 * Used by both modes: local mode registers `ollama-cloud`, and exe mode
 * registers the native-id gateway provider. Keeping one helper means the
 * metadata on both providers stays identical.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import type { ResolvedModelMetadata } from "./resolve.ts";

export function toProviderModel(nativeId: string, metadata: ResolvedModelMetadata): ProviderModelConfig {
  return {
    id: nativeId,
    name: nativeId,
    reasoning: metadata.reasoning,
    ...(metadata.thinkingLevelMap ? { thinkingLevelMap: metadata.thinkingLevelMap } : {}),
    input: metadata.input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: metadata.contextWindow!,
    maxTokens: metadata.maxTokens,
    compat: { supportsDeveloperRole: false, supportsReasoningEffort: true },
  };
}

export function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
