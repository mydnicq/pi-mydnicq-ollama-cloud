/**
 * Discovery of the exe.dev LLM gateway catalogue.
 *
 * Flow: the reflection endpoint lists integrations. Each integration serves a
 * `/models.json` catalogue. Every catalogue entry names an upstream provider and
 * a native model id, for example `ollama-cloud` and `deepseek-v4.1-flash:1017`.
 * The exe.dev Pi extension turns those into provider ids such as
 * `exe-dev-ollama-cloud`.
 */

import { fetchJson } from "./http.ts";

export interface GatewayCatalogModel {
  /** Model id as the gateway publishes it, for example `ollama-cloud/deepseek-v4.1-flash:1017`. */
  gatewayModelId: string;
  /** Upstream model id, for example `deepseek-v4.1-flash:1017`. */
  nativeId: string;
  /** Upstream provider name, for example `ollama-cloud`. */
  provider: string;
  /** Wire protocols advertised for this model, for example `["openai_chat"]`. */
  apis: string[];
}

export interface GatewayIntegration {
  name: string;
  baseUrl: string;
  models: GatewayCatalogModel[];
}

export interface DiscoverGatewayOptions {
  reflectionUrl: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Base URL of one integration. Team integrations use a different host. */
export function integrationBaseUrl(name: string, isTeam: boolean): string {
  return isTeam ? `https://${name}.team.exe.xyz` : `https://${name}.int.exe.xyz`;
}

/**
 * List every LLM integration and its catalogue. Integration fetch failures are
 * skipped, not fatal, so one broken route cannot block the sync.
 */
export async function discoverGatewayIntegrations(
  options: DiscoverGatewayOptions,
): Promise<GatewayIntegration[]> {
  const { reflectionUrl, timeoutMs = 8000, signal } = options;
  const reflection = await fetchJson(reflectionUrl, { timeoutMs, signal });
  if (!reflection.ok) return [];

  const integrations = readIntegrationList(reflection.json);
  const discovered: GatewayIntegration[] = [];

  for (const integration of integrations) {
    const baseUrl = integrationBaseUrl(integration.name, integration.isTeam);
    const catalog = await fetchJson(`${baseUrl}/models.json`, { timeoutMs, signal });
    if (!catalog.ok) continue;
    discovered.push({
      name: integration.name,
      baseUrl,
      models: flattenCatalogModels(catalog.json),
    });
  }

  return discovered;
}

interface IntegrationListEntry {
  name: string;
  isTeam: boolean;
}

export function readIntegrationList(payload: unknown): IntegrationListEntry[] {
  if (!payload || typeof payload !== "object") return [];
  const list = (payload as { integrations?: unknown }).integrations;
  if (!Array.isArray(list)) return [];
  const out: IntegrationListEntry[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { name?: unknown; type?: unknown; team?: unknown };
    if (typeof record.name !== "string" || record.name.length === 0) continue;
    // Only LLM integrations serve chat models.
    if (typeof record.type === "string" && record.type !== "llm") continue;
    out.push({ name: record.name, isTeam: record.team === true });
  }
  return out;
}

/**
 * Read catalogue models from either catalogue shape: a flat `models` array, or
 * a `providers` array whose providers own model arrays.
 */
export function flattenCatalogModels(payload: unknown): GatewayCatalogModel[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as { models?: unknown; providers?: unknown };
  const out: GatewayCatalogModel[] = [];

  if (Array.isArray(record.models)) {
    for (const model of record.models) addCatalogModel(out, model, undefined);
  }

  if (Array.isArray(record.providers)) {
    for (const provider of record.providers) {
      if (!provider || typeof provider !== "object") continue;
      const providerRecord = provider as { id?: unknown; models?: unknown };
      if (!Array.isArray(providerRecord.models)) continue;
      const providerId = typeof providerRecord.id === "string" ? providerRecord.id : undefined;
      for (const model of providerRecord.models) addCatalogModel(out, model, providerId);
    }
  }

  return dedupeByNativeId(out);
}

function addCatalogModel(
  out: GatewayCatalogModel[],
  model: unknown,
  fallbackProvider: string | undefined,
): void {
  if (!model || typeof model !== "object") return;
  const record = model as {
    id?: unknown;
    native_id?: unknown;
    provider?: unknown;
    apis?: unknown;
  };
  const provider = typeof record.provider === "string" ? record.provider : fallbackProvider;
  if (!provider) return;
  const nativeId = typeof record.native_id === "string" ? record.native_id : undefined;
  const gatewayModelId = typeof record.id === "string" ? record.id : undefined;
  const resolvedNativeId = nativeId ?? stripProviderPrefix(gatewayModelId, provider);
  if (!resolvedNativeId) return;
  out.push({
    gatewayModelId: gatewayModelId ?? `${provider}/${resolvedNativeId}`,
    nativeId: resolvedNativeId,
    provider,
    apis: Array.isArray(record.apis) ? record.apis.filter((api): api is string => typeof api === "string") : [],
  });
}

function stripProviderPrefix(modelId: string | undefined, provider: string): string | undefined {
  if (!modelId) return undefined;
  const prefix = `${provider}/`;
  return modelId.startsWith(prefix) ? modelId.slice(prefix.length) : modelId;
}

function dedupeByNativeId(models: GatewayCatalogModel[]): GatewayCatalogModel[] {
  const seen = new Set<string>();
  const out: GatewayCatalogModel[] = [];
  for (const model of models) {
    const key = `${model.provider}\0${model.nativeId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(model);
  }
  return out;
}
