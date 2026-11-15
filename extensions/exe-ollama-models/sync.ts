/**
 * Orchestration: gateway catalogue -> Ollama /api/show -> models.dev ->
 * models.json modelOverrides.
 *
 * Caches keep startup cheap: one file per source, each with its own TTL. A
 * failed fetch falls back to stale cache and then to other sources, so the sync
 * degrades instead of failing.
 */

import { join } from "node:path";
import { cacheFilePath, cacheIsFresh, readCacheFile, writeCacheFile } from "./cache.ts";
import {
  providerIdForUpstream,
  shouldSkipSync,
  type ExeOllamaModelsConfig,
} from "./config.ts";
import {
  discoverGatewayIntegrations,
  type GatewayCatalogModel,
  type GatewayIntegration,
} from "./gateway-catalog.ts";
import { mapWithConcurrency } from "./http.ts";
import { listOverrideIds, mergeModelOverrides, readModelsJson, writeModelsJsonFile, type ModelsJson } from "./models-json.ts";
import { fetchModelsDevModels, lookupModelsDevModel, type ModelsDevModel } from "./models-dev.ts";
import { fetchOllamaShow, type OllamaShowInfo } from "./ollama-show.ts";
import { resolveOllamaModelOverride, type OllamaModelOverride } from "./resolve.ts";

export interface SyncSummary {
  providerId: string;
  integrationName?: string;
  gatewayModelCount: number;
  writtenModelIdCount: number;
  addedIds: string[];
  changedIds: string[];
  unresolvedIds: string[];
  ollamaShowCount: number;
  modelsDevOnlyCount: number;
  skippedReason?: string;
}

export interface SyncOptions {
  agentDir: string;
  config: ExeOllamaModelsConfig;
  now?: number;
  force?: boolean;
  log?: (message: string) => void;
}

type OllamaShowCache = Record<string, OllamaShowInfo>;
type ModelsDevCache = Record<string, ModelsDevModel>;

export function modelsJsonPath(agentDir: string): string {
  return join(agentDir, "models.json");
}

/** Run one sync. Never throws for network or file problems. */
export async function syncGatewayOllamaModelOverrides(options: SyncOptions): Promise<SyncSummary[]> {
  const { agentDir, config, force = false, log = () => {} } = options;
  const now = options.now ?? Date.now();
  const providerId = providerIdForUpstream(config);

  if (shouldSkipSync(config)) {
    return [
      {
        providerId,
        gatewayModelCount: 0,
        writtenModelIdCount: 0,
        addedIds: [],
        changedIds: [],
        unresolvedIds: [],
        ollamaShowCount: 0,
        modelsDevOnlyCount: 0,
        skippedReason: "not running inside an exe.dev VM",
      },
    ];
  }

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
          providerId,
          gatewayModelCount: 0,
          writtenModelIdCount: 0,
          addedIds: [],
          changedIds: [],
          unresolvedIds: [],
          ollamaShowCount: 0,
          modelsDevOnlyCount: 0,
          skippedReason: `no ${config.upstreamProvider} models in the gateway catalogue`,
        },
      ];
    }

    const modelsDevModels = await loadModelsDevModels(agentDir, config, force, now, controller.signal, log);

    const summaries: SyncSummary[] = [];
    for (const route of routes) {
      const summary = await syncRoute({
        agentDir,
        config,
        integrationName: route.integration.name,
        models: route.models,
        modelsDevModels,
        force,
        now,
        signal: controller.signal,
        log,
      });
      summaries.push(summary);
    }
    return summaries;
  } catch (error) {
    log(`sync failed: ${error instanceof Error ? error.message : String(error)}`);
    return [
      {
        providerId,
        gatewayModelCount: 0,
        writtenModelIdCount: 0,
        addedIds: [],
        changedIds: [],
        unresolvedIds: [],
        ollamaShowCount: 0,
        modelsDevOnlyCount: 0,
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
  modelsDevModels: Map<string, ModelsDevModel>;
  force: boolean;
  now: number;
  signal: AbortSignal;
  log: (message: string) => void;
}

async function syncRoute(options: SyncRouteOptions): Promise<SyncSummary> {
  const { agentDir, config, integrationName, models, modelsDevModels, force, now, signal } = options;
  const providerId = providerIdForUpstream(config);

  const showCachePath = cacheFilePath(agentDir, "ollama-show");
  const cachedShow = readCacheFile<OllamaShowCache>(showCachePath);
  const cachedShowIsFresh = !force && cacheIsFresh(cachedShow, config.ollamaShowCacheTtlMs, now);
  const usableShow: OllamaShowCache = cachedShowIsFresh ? { ...cachedShow!.value } : {};
  const staleShow: OllamaShowCache = cachedShow ? { ...cachedShow.value } : {};
  const nativeIds = models.map((model) => model.nativeId);

  const updates = await mapWithConcurrency(nativeIds, 4, async (nativeId) => {
    const known = usableShow[nativeId];
    if (known) return { nativeId, show: known, fromCache: true };
    if (signal.aborted) return { nativeId, show: staleShow[nativeId], fromCache: true };
    const fetched = await fetchOllamaShow({
      modelId: nativeId,
      baseUrl: config.ollamaBaseUrl,
      timeoutMs: 8000,
      signal,
    });
    if (fetched) return { nativeId, show: fetched, fromCache: false };
    return { nativeId, show: staleShow[nativeId], fromCache: true };
  });

  if (updates.some((update) => !update.fromCache && update.show)) {
    const nextShowCache: OllamaShowCache = { ...staleShow };
    for (const update of updates) if (update.show) nextShowCache[update.nativeId] = update.show;
    writeCacheFile(showCachePath, nextShowCache, now);
  }

  const showById = new Map(updates.map((update) => [update.nativeId, update.show]));
  const overrides: Record<string, OllamaModelOverride> = {};
  const unresolvedIds: string[] = [];
  let ollamaShowCount = 0;
  let modelsDevOnlyCount = 0;

  for (const nativeId of nativeIds) {
    const show = showById.get(nativeId);
    const modelsDevModel = lookupModelsDevModel(modelsDevModels, nativeId);
    const resolved = resolveOllamaModelOverride({ nativeId, show, modelsDevModel, config });

    if (resolved.contextWindowSource === "unresolved") {
      unresolvedIds.push(nativeId);
      continue;
    }
    if (resolved.contextWindowSource === "ollama-show") ollamaShowCount += 1;
    if (resolved.contextWindowSource === "models-dev") modelsDevOnlyCount += 1;

    // Override the bare id and the alias form that older exe.dev extensions use.
    overrides[nativeId] = resolved.override;
    overrides[`${nativeId}@${integrationName}`] = resolved.override;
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
    options.log(
      `wrote ${merged.addedIds.length + merged.changedIds.length} overrides for ${providerId}`,
    );
  }

  return {
    providerId,
    integrationName,
    gatewayModelCount: models.length,
    writtenModelIdCount: listOverrideIds(merged.next, providerId).length,
    addedIds: merged.addedIds.sort(),
    changedIds: merged.changedIds.sort(),
    unresolvedIds,
    ollamaShowCount,
    modelsDevOnlyCount,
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

async function loadModelsDevModels(
  agentDir: string,
  config: ExeOllamaModelsConfig,
  force: boolean,
  now: number,
  signal: AbortSignal,
  log: (message: string) => void,
): Promise<Map<string, ModelsDevModel>> {
  const path = cacheFilePath(agentDir, "models-dev");
  const cached = readCacheFile<ModelsDevCache>(path);
  if (!force && cacheIsFresh(cached, config.modelsDevCacheTtlMs, now)) {
    return new Map(Object.entries(cached!.value));
  }

  const fetched = await fetchModelsDevModels({
    url: config.modelsDevUrl,
    providerSection: config.upstreamProvider,
    signal,
  });
  if (fetched.size > 0) {
    writeCacheFile(path, Object.fromEntries(fetched), now);
    return fetched;
  }
  if (cached) {
    log("models.dev fetch failed, using stale catalogue");
    return new Map(Object.entries(cached.value));
  }
  return new Map();
}


