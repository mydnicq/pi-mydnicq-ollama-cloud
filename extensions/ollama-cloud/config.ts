/**
 * Configuration for the Ollama model metadata extension.
 *
 * One package serves two environments:
 *   - local: Pi talks to Ollama Cloud directly and the extension registers the
 *     `ollama-cloud` provider with real metadata.
 *   - exe:   Pi talks through the exe.dev LLM gateway. That extension owns the
 *     route, so this one only writes `modelOverrides` into models.json.
 *
 * Mode `auto` picks exe on a VM (the `/exe.dev` marker) and local elsewhere.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CONFIG_FILE_NAME = "ollama-cloud.json";

export type ModelsMode = "auto" | "local" | "exe";
export type ResolvedMode = Exclude<ModelsMode, "auto">;

export interface ExeOllamaModelsConfig {
  /** `auto` follows the `/exe.dev` marker. `local` and `exe` force one path. */
  mode: ModelsMode;
  /** Run the sync before Pi finishes startup, so this start already has metadata. */
  startupSync: boolean;
  /** Hard deadline for one sync run, in milliseconds. */
  syncDeadlineMs: number;
  /** Optional override for the gateway integration name. Discovered by default. */
  integrationName?: string;
  /** Provider id registered in local mode. */
  localProviderId: string;
  /**
   * Provider id registered in exe mode with native model ids on the gateway.
   * The exe.dev extension's own provider uses `id@integration` aliases, which
   * compaction requests cannot rewrite; the native-id route avoids that.
   */
  gatewayProviderId: string;
  /** Gateway route to read in exe mode, for example "ollama-cloud". */
  upstreamProvider: string;
  /** Prefix that the exe.dev extension uses for provider ids. */
  providerIdPrefix: string;
  /**
   * One footer label for every provider id this package owns, in any mode.
   * The ids differ per environment, so the footer reads one name everywhere.
   */
  providerLabel: string;
  /** Ollama metadata endpoint. `/api/show` is public for Ollama Cloud names. */
  ollamaBaseUrl: string;
  /** exe.dev integration discovery endpoint. */
  reflectionUrl: string;
  /** Output budget when no per-model value is configured. */
  defaultMaxTokens: number;
  /** Per-model output budget, keyed by native model id. */
  modelMaxTokens: Record<string, number>;
  /** Copy Ollama's vision capability into the model `input` field. */
  syncInput: boolean;
  /** Keep a hand-edited thinkingLevelMap instead of overwriting it. */
  preserveUserThinkingLevelMap: boolean;
  /** Reuse the `/v1/models` id list for this long. */
  ollamaIdsCacheTtlMs: number;
  /** Reuse `/api/show` answers for this long. */
  ollamaShowCacheTtlMs: number;
  /** Reuse the gateway catalogue for this long. */
  gatewayCatalogCacheTtlMs: number;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The output budget is a request budget, not a model fact. No metadata source
 * publishes a trustworthy output cap for a new snapshot id. An overestimate is
 * a hard HTTP 400; an underestimate only shortens an answer. 32768 is above
 * every published cap on Ollama Cloud today, so it is safe here.
 */
export const DEFAULT_MAX_TOKENS = 32_768;

export const DEFAULT_CONFIG: ExeOllamaModelsConfig = {
  mode: "auto",
  startupSync: true,
  syncDeadlineMs: 20_000,
  localProviderId: "ollama-cloud",
  gatewayProviderId: "ollama-cloud-gateway",
  providerLabel: "pi-mydnicq-ollama-cloud",
  upstreamProvider: "ollama-cloud",
  providerIdPrefix: "exe-dev-",
  ollamaBaseUrl: "https://ollama.com",
  reflectionUrl: "https://reflection.int.exe.xyz/integrations",
  defaultMaxTokens: DEFAULT_MAX_TOKENS,
  modelMaxTokens: {},
  syncInput: true,
  preserveUserThinkingLevelMap: true,
  ollamaIdsCacheTtlMs: HOUR_MS,
  ollamaShowCacheTtlMs: DAY_MS,
  gatewayCatalogCacheTtlMs: HOUR_MS,
};

export function isExeDevVm(): boolean {
  return existsSync("/exe.dev");
}

/** Pick the effective mode. `auto` follows the exe.dev marker. */
export function resolveMode(configured: ModelsMode, onExeDevVm: boolean): ResolvedMode {
  if (configured === "local" || configured === "exe") return configured;
  return onExeDevVm ? "exe" : "local";
}

/** Provider id this package owns or patches in one mode. */
export function providerIdForMode(config: ExeOllamaModelsConfig, mode: ResolvedMode): string {
  return mode === "local" ? config.localProviderId : `${config.providerIdPrefix}${config.upstreamProvider}`;
}

/** Every provider id this package owns or patches, across both modes. */
export function ownedProviderIds(config: ExeOllamaModelsConfig): string[] {
  return [
    config.localProviderId,
    config.gatewayProviderId,
    `${config.providerIdPrefix}${config.upstreamProvider}`,
  ];
}

/**
 * One footer label for the ids above, so local and exe read the same.
 * Any other provider id stays raw, for example `claude-bridge`.
 */
export function providerDisplayLabel(config: ExeOllamaModelsConfig, providerId: string): string {
  return ownedProviderIds(config).includes(providerId) ? config.providerLabel : providerId;
}

/**
 * Read the optional user config file and merge it over the defaults.
 * A missing or invalid file is not an error.
 */
export function loadConfig(
  agentDir: string,
  overrides: Partial<ExeOllamaModelsConfig> = {},
): ExeOllamaModelsConfig {
  const fileConfig = readConfigFile(join(agentDir, CONFIG_FILE_NAME));
  const merged = { ...DEFAULT_CONFIG, ...fileConfig, ...overrides };
  return {
    ...merged,
    mode: isModelsMode(merged.mode) ? merged.mode : DEFAULT_CONFIG.mode,
    providerLabel: nonEmptyString(merged.providerLabel) ?? DEFAULT_CONFIG.providerLabel,
    defaultMaxTokens: positiveInteger(merged.defaultMaxTokens) ?? DEFAULT_CONFIG.defaultMaxTokens,
    modelMaxTokens: readModelMaxTokens(merged.modelMaxTokens),
  };
}

export function readConfigFile(path: string): Partial<ExeOllamaModelsConfig> {
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Partial<ExeOllamaModelsConfig>;
  } catch {
    return {};
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function isModelsMode(value: unknown): value is ModelsMode {
  return value === "auto" || value === "local" || value === "exe";
}

function readModelMaxTokens(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [id, limit] of Object.entries(value as Record<string, unknown>)) {
    const positive = positiveInteger(limit);
    if (positive !== undefined) out[id] = positive;
  }
  return out;
}

function positiveInteger(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : undefined;
}
