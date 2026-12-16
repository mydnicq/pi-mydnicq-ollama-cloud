/**
 * Local mode: register the Ollama Cloud provider with real metadata.
 *
 * Flow: `/v1/models` ids -> `/api/show` per model -> provider model configs.
 * Both requests are public for Ollama Cloud names. The API key stays in Pi's
 * auth store; this module only names it as `$OLLAMA_CLOUD_API_KEY`.
 */

import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { cacheFilePath, cacheIsFresh, readCacheFile, writeCacheFile } from "./cache.ts";
import type { ExeOllamaModelsConfig } from "./config.ts";
import { fetchJson } from "./http.ts";
import { resolveOllamaModelMetadata, type ResolvedModelMetadata } from "./resolve.ts";
import { loadShows } from "./show-cache.ts";
import type { SyncSummary } from "./summary.ts";

interface OllamaIdsCache {
  ids: string[];
}

const IDS_TIMEOUT_MS = 8_000;

export interface DiscoverLocalOptions {
  agentDir: string;
  config: ExeOllamaModelsConfig;
  force?: boolean;
  now?: number;
}

export interface LocalDiscovery {
  ids: string[];
  models: ProviderModelConfig[];
  unresolvedIds: string[];
  showCount: number;
  fetchedShowCount: number;
  idsSource: "cache" | "network" | "stale" | "empty";
}

/** Read the served model ids. Returns an empty list on any failure. */
export async function fetchOllamaModelIds(
  baseUrl: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string[]> {
  const response = await fetchJson(`${trimTrailingSlash(baseUrl)}/v1/models`, {
    timeoutMs: options.timeoutMs ?? IDS_TIMEOUT_MS,
    signal: options.signal,
  });
  if (!response.ok) return [];
  return parseOllamaModelIds(response.json);
}

/** Accept both the OpenAI list shape and a flat models array. Exported for tests. */
export function parseOllamaModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as { data?: unknown; models?: unknown };
  const list = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];
  const ids: string[] = [];
  for (const item of list) {
    const id =
      typeof item === "string"
        ? item
        : item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
          ? (item as { id: string }).id
          : undefined;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Discover the local model list and build provider configs.
 * New snapshot ids are picked up after the id cache TTL or a forced sync.
 */
export async function discoverLocalModels(options: DiscoverLocalOptions): Promise<LocalDiscovery> {
  const { agentDir, config, force = false } = options;
  const now = options.now ?? Date.now();
  const controller = new AbortController();
  const deadlineTimer = setTimeout(() => controller.abort(), config.syncDeadlineMs);

  try {
    const { ids, idsSource } = await loadModelIds(agentDir, config, force, now, controller.signal);
    const { shows, showCount, fetchedShowCount } = await loadShows({
      ids,
      agentDir,
      config,
      force,
      now,
      signal: controller.signal,
    });

    const models: ProviderModelConfig[] = [];
    const unresolvedIds: string[] = [];
    for (const id of ids) {
      const metadata = resolveOllamaModelMetadata({ nativeId: id, show: shows.get(id), config });
      if (metadata.contextWindow === undefined) {
        unresolvedIds.push(id);
        continue;
      }
      models.push(toProviderModel(id, metadata));
    }

    return { ids, models, unresolvedIds, showCount, fetchedShowCount, idsSource };
  } finally {
    clearTimeout(deadlineTimer);
  }
}

/** Register the provider. Called during startup and after a manual sync. */
export function registerLocalProvider(
  pi: ExtensionAPI,
  config: ExeOllamaModelsConfig,
  models: ProviderModelConfig[],
): void {
  pi.registerProvider(config.localProviderId, {
    name: "Ollama Cloud",
    baseUrl: `${trimTrailingSlash(config.ollamaBaseUrl)}/v1`,
    apiKey: "$OLLAMA_CLOUD_API_KEY",
    api: "openai-completions",
    models,
  });
}

/** Sync and register the local provider. Never throws for network problems. */
export async function syncLocalModels(
  pi: ExtensionAPI,
  options: DiscoverLocalOptions,
): Promise<SyncSummary> {
  const discovery = await discoverLocalModels(options);

  if (discovery.models.length === 0) {
    return {
      mode: "local",
      providerId: options.config.localProviderId,
      modelCount: 0,
      addedIds: [],
      changedIds: [],
      unresolvedIds: discovery.unresolvedIds,
      showCount: 0,
      skippedReason:
        discovery.ids.length === 0
          ? "no Ollama model ids were available"
          : "no model had a context window from /api/show",
    };
  }

  registerLocalProvider(pi, options.config, discovery.models);

  return {
    mode: "local",
    providerId: options.config.localProviderId,
    modelCount: discovery.models.length,
    addedIds: discovery.models.map((model) => model.id),
    changedIds: [],
    unresolvedIds: discovery.unresolvedIds,
    showCount: discovery.showCount,
  };
}

async function loadModelIds(
  agentDir: string,
  config: ExeOllamaModelsConfig,
  force: boolean,
  now: number,
  signal: AbortSignal,
): Promise<{ ids: string[]; idsSource: LocalDiscovery["idsSource"] }> {
  const path = cacheFilePath(agentDir, "ollama-ids");
  const cached = readCacheFile<OllamaIdsCache>(path);

  if (!force && cacheIsFresh(cached, config.ollamaIdsCacheTtlMs, now)) {
    return { ids: cached!.value.ids, idsSource: "cache" };
  }

  const fetched = await fetchOllamaModelIds(config.ollamaBaseUrl, { signal });
  if (fetched.length > 0) {
    writeCacheFile(path, { ids: fetched }, now);
    return { ids: fetched, idsSource: "network" };
  }

  if (cached) return { ids: cached.value.ids, idsSource: "stale" };
  return { ids: [], idsSource: "empty" };
}

function toProviderModel(nativeId: string, metadata: ResolvedModelMetadata): ProviderModelConfig {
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

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
