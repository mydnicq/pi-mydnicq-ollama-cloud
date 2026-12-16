/**
 * exe mode: fill `modelOverrides` for the gateway provider AND register a
 * native-id provider on the same gateway route.
 *
 * The exe.dev extension owns `exe-dev-ollama-cloud`, whose model ids carry an
 * `id@integration` alias. Normal requests rewrite that alias through the
 * `before_provider_request` hook, but compaction/branch-summary requests do not
 * run that hook, so they send the alias verbatim and the gateway answers 404.
 * Registering a second provider on the gateway route with the native ids gives
 * both modes a model id the gateway accepts as-is.
 */

import { join } from "node:path";
import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { cacheFilePath, cacheIsFresh, readCacheFile, writeCacheFile } from "./cache.ts";
import { providerIdForMode, type ExeOllamaModelsConfig } from "./config.ts";
import {
  discoverGatewayIntegrations,
  type GatewayCatalogModel,
  type GatewayIntegration,
} from "./gateway-catalog.ts";
import {
  listOverrideIds,
  mergeModelOverrides,
  readModelsJson,
  writeModelsJsonFile,
  type ModelsJson,
  type OllamaModelOverride,
} from "./models-json.ts";
import { toProviderModel, trimTrailingSlash } from "./provider-models.ts";
import { resolveOllamaModelMetadata } from "./resolve.ts";
import { loadShows } from "./show-cache.ts";
import type { SyncSummary } from "./summary.ts";

export interface SyncOptions {
  agentDir: string;
  config: ExeOllamaModelsConfig;
  now?: number;
  force?: boolean;
  log?: (message: string) => void;
  /** When supplied, the native-id gateway provider is registered. */
  pi?: ExtensionAPI;
}

export function modelsJsonPath(agentDir: string): string {
  return join(agentDir, "models.json");
}

/** Run one gateway sync. Never throws for network or file problems. */
export async function syncGatewayOllamaModelOverrides(options: SyncOptions): Promise<SyncSummary[]> {
  const { agentDir, config, force = false, log = () => {}, pi } = options;
  const now = options.now ?? Date.now();
  const providerId = providerIdForMode(config, "exe");

  const controller = new AbortController();
  const deadlineTimer = setTimeout(() => controller.abort(), config.syncDeadlineMs);

  try {
    const integrations = await loadIntegrations(agentDir, config, force, now, controller.signal, log);
    const routes = integrations
      .map((integration) => ({
        integration,
        models: integration.models.filter((model) => model.provider === config.upstreamProvider),
      }))
      .filter((route) => route.models.length > 0);

    if (routes.length === 0) {
      return [
        {
          mode: "exe",
          providerId,
          modelCount: 0,
          addedIds: [],
          changedIds: [],
          unresolvedIds: [],
          showCount: 0,
          skippedReason: `no ${config.upstreamProvider} models in the gateway catalogue`,
        },
      ];
    }

    const summaries: SyncSummary[] = [];
    const gatewayModels = new Map<string, ProviderModelConfig>();
    let gatewayBaseUrl: string | undefined;

    for (const route of routes) {
      const result = await syncRoute({
        agentDir,
        config,
        integrationName: route.integration.name,
        models: route.models,
        force,
        now,
        signal: controller.signal,
        log,
      });
      summaries.push(result.summary);
      if (result.models.length === 0) continue;
      gatewayBaseUrl ??= `${trimTrailingSlash(route.integration.baseUrl)}/${config.upstreamProvider}/v1`;
      for (const model of result.models) gatewayModels.set(model.id, model);
    }

    if (pi && gatewayBaseUrl && gatewayModels.size > 0) {
      pi.registerProvider(config.gatewayProviderId, {
        name: "Ollama Cloud (exe gateway)",
        baseUrl: gatewayBaseUrl,
        // Must not be "integration" or "gateway": the exe.dev extension's
        // session_start reconcile treats those as legacy routes and would
        // unregister this provider. The gateway accepts this dummy key.
        apiKey: "exe",
        api: "openai-completions",
        models: [...gatewayModels.values()],
      });
      log(`registered ${gatewayModels.size} native-id models for ${config.gatewayProviderId}`);
    }

    return summaries;
  } catch (error) {
    log(`sync failed: ${error instanceof Error ? error.message : String(error)}`);
    return [
      {
        mode: "exe",
        providerId,
        modelCount: 0,
        addedIds: [],
        changedIds: [],
        unresolvedIds: [],
        showCount: 0,
        skippedReason: error instanceof Error ? error.message : String(error),
      },
    ];
  } finally {
    clearTimeout(deadlineTimer);
  }
}

interface SyncRouteOptions {
  agentDir: string;
  config: ExeOllamaModelsConfig;
  integrationName: string;
  models: GatewayCatalogModel[];
  force: boolean;
  now: number;
  signal: AbortSignal;
  log: (message: string) => void;
}

interface SyncRouteResult {
  summary: SyncSummary;
  models: ProviderModelConfig[];
}

async function syncRoute(options: SyncRouteOptions): Promise<SyncRouteResult> {
  const { agentDir, config, integrationName, models, force, now, signal, log } = options;
  const providerId = providerIdForMode(config, "exe");
  const nativeIds = models.map((model) => model.nativeId);

  const { shows, showCount } = await loadShows({
    ids: nativeIds,
    agentDir,
    config,
    force,
    now,
    signal,
  });

  const overrides: Record<string, OllamaModelOverride> = {};
  const unresolvedIds: string[] = [];
  const providerModels: ProviderModelConfig[] = [];

  for (const nativeId of nativeIds) {
    const metadata = resolveOllamaModelMetadata({ nativeId, show: shows.get(nativeId), config });
    if (metadata.contextWindow === undefined) {
      unresolvedIds.push(nativeId);
      continue;
    }

    providerModels.push(toProviderModel(nativeId, metadata));

    const override: OllamaModelOverride = {
      contextWindow: metadata.contextWindow,
      maxTokens: metadata.maxTokens,
      reasoning: metadata.reasoning,
      ...(metadata.thinkingLevelMap ? { thinkingLevelMap: metadata.thinkingLevelMap } : {}),
      ...(config.syncInput ? { input: metadata.input } : {}),
    };

    overrides[nativeId] = override;
    overrides[`${nativeId}@${integrationName}`] = override;
  }

  const path = modelsJsonPath(agentDir);
  const before: ModelsJson = readModelsJson(path);
  const merged = mergeModelOverrides({
    modelsJson: before,
    providerId,
    overrides,
    preserveUserThinkingLevelMap: config.preserveUserThinkingLevelMap,
  });

  if (merged.addedIds.length > 0 || merged.changedIds.length > 0) {
    writeModelsJsonFile(path, merged.next);
    log(`wrote ${merged.addedIds.length + merged.changedIds.length} overrides for ${providerId}`);
  }

  return {
    summary: {
      mode: "exe",
      providerId,
      modelCount: listOverrideIds(merged.next, providerId).length,
      addedIds: merged.addedIds.sort(),
      changedIds: merged.changedIds.sort(),
      unresolvedIds,
      showCount,
    },
    models: providerModels,
  };
}

async function loadIntegrations(
  agentDir: string,
  config: ExeOllamaModelsConfig,
  force: boolean,
  now: number,
  signal: AbortSignal,
  log: (message: string) => void,
): Promise<GatewayIntegration[]> {
  const path = cacheFilePath(agentDir, "gateway-catalog");
  const cached = readCacheFile<GatewayIntegration[]>(path);
  if (!force && cacheIsFresh(cached, config.gatewayCatalogCacheTtlMs, now)) {
    return cached!.value;
  }
  const discovered = await discoverGatewayIntegrations({
    reflectionUrl: config.reflectionUrl,
    signal,
  });
  if (discovered.length > 0) {
    writeCacheFile(path, discovered, now);
    return discovered;
  }
  if (cached) {
    log("gateway discovery failed, using stale catalogue");
    return cached.value;
  }
  return [];
}
