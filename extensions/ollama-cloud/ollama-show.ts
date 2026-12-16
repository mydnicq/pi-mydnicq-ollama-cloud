/**
 * Client for Ollama's metadata endpoint `POST /api/show`.
 *
 * The endpoint is public for Ollama Cloud model names, so no credential is
 * needed. It reports the served model truth:
 *   - `model_info.<architecture>.context_length` -> context window
 *   - `capabilities` -> includes "thinking", "vision", "tools"
 *   - `thinking.values` -> the reasoning efforts the model accepts, for example
 *     [false, "low", "high", "max"], and `thinking.default`
 *
 * It reports no output-token limit. The output budget is a configured value,
 * never a guess from an external catalogue. See config.ts.
 */

import { fetchJson } from "./http.ts";

export interface OllamaThinkingSupport {
  values?: Array<string | boolean>;
  default?: string | boolean;
}

export interface OllamaShowInfo {
  contextWindow?: number;
  capabilities: string[];
  thinking?: OllamaThinkingSupport;
}

export interface FetchOllamaShowOptions {
  modelId: string;
  baseUrl: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Read one model's served metadata. Returns undefined for unknown model ids. */
export async function fetchOllamaShow(options: FetchOllamaShowOptions): Promise<OllamaShowInfo | undefined> {
  const { modelId, baseUrl, timeoutMs = 8000, signal } = options;
  const response = await fetchJson(`${trimTrailingSlash(baseUrl)}/api/show`, {
    method: "POST",
    body: { model: modelId },
    timeoutMs,
    signal,
  });
  if (!response.ok) return undefined;
  return parseOllamaShowResponse(response.json);
}

/** Parse the served metadata payload. Exported for tests. */
export function parseOllamaShowResponse(payload: unknown): OllamaShowInfo | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const record = payload as {
    model_info?: unknown;
    capabilities?: unknown;
    thinking?: unknown;
  };

  const contextWindow = readContextLength(record.model_info);
  const capabilities = Array.isArray(record.capabilities)
    ? record.capabilities.filter((capability): capability is string => typeof capability === "string")
    : [];
  const thinking = readThinkingSupport(record.thinking);

  if (contextWindow === undefined && capabilities.length === 0 && thinking === undefined) return undefined;
  return { contextWindow, capabilities, thinking };
}

export function readContextLength(modelInfo: unknown): number | undefined {
  if (!modelInfo || typeof modelInfo !== "object") return undefined;
  for (const [key, value] of Object.entries(modelInfo as Record<string, unknown>)) {
    if (!key.endsWith(".context_length")) continue;
    const parsed = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
  }
  return undefined;
}

export function readThinkingSupport(thinking: unknown): OllamaThinkingSupport | undefined {
  if (!thinking || typeof thinking !== "object") return undefined;
  const record = thinking as { values?: unknown; default?: unknown };
  const values = Array.isArray(record.values)
    ? record.values.filter(
        (value): value is string | boolean => typeof value === "string" || typeof value === "boolean",
      )
    : undefined;
  const defaultValue =
    typeof record.default === "string" || typeof record.default === "boolean" ? record.default : undefined;
  if (values === undefined && defaultValue === undefined) return undefined;
  return { values, default: defaultValue };
}

export function hasCapability(info: OllamaShowInfo | undefined, capability: string): boolean {
  return info?.capabilities.includes(capability) ?? false;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
