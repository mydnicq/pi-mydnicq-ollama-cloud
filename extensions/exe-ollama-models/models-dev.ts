/**
 * Client for https://models.dev/api.json, section `ollama-cloud`.
 *
 * models.dev supplies what Ollama omits: the output-token limit and per-million
 * cost. It also repeats the context window and the reasoning options, which
 * serve as a fallback when `/api/show` is unreachable.
 */

import { fetchJson } from "./http.ts";

export interface ModelsDevCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelsDevReasoningOption {
  type: string;
  values?: string[];
}

export interface ModelsDevModel {
  id: string;
  contextWindow?: number;
  maxOutput?: number;
  reasoning?: boolean;
  reasoningOptions?: ModelsDevReasoningOption[];
  inputModalities?: string[];
  cost?: ModelsDevCost;
}

export interface FetchModelsDevOptions {
  url: string;
  providerSection: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Fetch every model that models.dev lists for one provider section. */
export async function fetchModelsDevModels(options: FetchModelsDevOptions): Promise<Map<string, ModelsDevModel>> {
  const { url, providerSection, timeoutMs = 10_000, signal } = options;
  const response = await fetchJson(url, { timeoutMs, signal });
  if (!response.ok) return new Map();
  return parseModelsDevPayload(response.json, providerSection);
}

/** Parse a models.dev payload into a lookup keyed by model id. Exported for tests. */
export function parseModelsDevPayload(payload: unknown, providerSection: string): Map<string, ModelsDevModel> {
  const out = new Map<string, ModelsDevModel>();
  if (!payload || typeof payload !== "object") return out;
  const section = (payload as Record<string, unknown>)[providerSection];
  if (!section || typeof section !== "object") return out;
  const models = (section as { models?: unknown }).models;
  if (!models || typeof models !== "object") return out;

  for (const [id, value] of Object.entries(models as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const record = value as {
      limit?: { context?: unknown; output?: unknown };
      cost?: { input?: unknown; output?: unknown; cache_read?: unknown; cache_write?: unknown };
      reasoning?: unknown;
      reasoning_options?: unknown;
      modalities?: { input?: unknown };
    };
    out.set(id, {
      id,
      contextWindow: toPositiveNumber(record.limit?.context),
      maxOutput: toPositiveNumber(record.limit?.output),
      reasoning: record.reasoning === true,
      reasoningOptions: readReasoningOptions(record.reasoning_options),
      inputModalities: Array.isArray(record.modalities?.input)
        ? record.modalities.input.filter((value): value is string => typeof value === "string")
        : undefined,
      cost: readCost(record.cost),
    });
  }
  return out;
}

function readReasoningOptions(options: unknown): ModelsDevReasoningOption[] | undefined {
  if (!Array.isArray(options)) return undefined;
  const out: ModelsDevReasoningOption[] = [];
  for (const option of options) {
    if (!option || typeof option !== "object") continue;
    const record = option as { type?: unknown; values?: unknown };
    if (typeof record.type !== "string") continue;
    out.push({
      type: record.type,
      values: Array.isArray(record.values)
        ? record.values.filter((value): value is string => typeof value === "string")
        : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

function readCost(cost: unknown): ModelsDevCost | undefined {
  if (!cost || typeof cost !== "object") return undefined;
  const record = cost as { input?: unknown; output?: unknown; cache_read?: unknown; cache_write?: unknown };
  const input = toNumber(record.input);
  const output = toNumber(record.output);
  if (input === undefined || output === undefined) return undefined;
  return {
    input,
    output,
    cacheRead: toNumber(record.cache_read) ?? 0,
    cacheWrite: toNumber(record.cache_write) ?? 0,
  };
}

/**
 * Candidate ids for one model, most specific first.
 *
 * The exe.dev extension sometimes appends an integration alias, for example
 * `deepseek-v4.1-flash:1017@llm`, and routing variants such as `:1017` may have
 * no models.dev entry of their own.
 */
export function modelIdCandidates(modelId: string): string[] {
  const candidates: string[] = [];
  const add = (value: string) => {
    if (value.length > 0 && !candidates.includes(value)) candidates.push(value);
  };

  add(modelId);
  const withoutAlias = modelId.split("@")[0];
  add(withoutAlias);
  const withoutRoutingVariant = stripRoutingVariant(withoutAlias);
  add(withoutRoutingVariant);
  add(stripRoutingVariant(modelId.split("@")[0]));

  return candidates;
}

/** Drop a trailing `:<digits>` routing variant, keeping named tags like `:20b`. */
function stripRoutingVariant(modelId: string): string {
  const match = /^(.*):(\d+)$/.exec(modelId);
  return match ? match[1] : modelId;
}

export function lookupModelsDevModel(
  models: Map<string, ModelsDevModel>,
  modelId: string,
): ModelsDevModel | undefined {
  for (const candidate of modelIdCandidates(modelId)) {
    const found = models.get(candidate);
    if (found) return found;
  }
  return undefined;
}

function toNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toPositiveNumber(value: unknown): number | undefined {
  const parsed = toNumber(value);
  return parsed !== undefined && parsed > 0 ? Math.trunc(parsed) : undefined;
}
