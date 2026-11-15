/**
 * Configuration for the exe.dev Ollama model metadata sync.
 *
 * Pi writes nothing to models.json by itself. This extension reads the exe.dev
 * gateway catalog, looks up the real model metadata, and writes `modelOverrides`
 * entries so Pi reports the right context window, output limit, reasoning
 * support, thinking levels, and cost.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CONFIG_FILE_NAME = "exe-ollama-models.json";

export interface ExeOllamaModelsConfig {
  /** Only run inside an exe.dev VM. A VM has the `/exe.dev` marker file. */
  requireExeDevVm: boolean;
  /** Run the sync before Pi finishes startup, so the next start is correct. */
  startupSync: boolean;
  /** Hard deadline for one sync run, in milliseconds. */
  syncDeadlineMs: number;
  /** Gateway route to read, for example "ollama-cloud". */
  upstreamProvider: string;
  /** Prefix that the exe.dev extension uses for provider ids. */
  providerIdPrefix: string;
  /** Optional override for the gateway integration name. Discovered by default. */
  integrationName?: string;
  /** Ollama metadata endpoint. */
  ollamaBaseUrl: string;
  /** Aggregated model metadata with published limits, output caps, and cost. */
  modelsDevUrl: string;
  /** exe.dev integration discovery endpoint. */
  reflectionUrl: string;
  /** Output cap used when models.dev has no entry for a model. */
  defaultMaxTokens: number;
  /** Copy Ollama's vision capability into the model `input` field. */
  syncInput: boolean;
  /** Copy models.dev cost into the model `cost` field. */
  syncCost: boolean;
  /** Keep a hand-edited thinkingLevelMap instead of overwriting it. */
  preserveUserThinkingLevelMap: boolean;
  /** Reuse `/api/show` answers for this long. */
  ollamaShowCacheTtlMs: number;
  /** Reuse the models.dev catalogue for this long. */
  modelsDevCacheTtlMs: number;
  /** Reuse the gateway catalogue for this long. */
  gatewayCatalogCacheTtlMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_CONFIG: ExeOllamaModelsConfig = {
  requireExeDevVm: true,
  startupSync: true,
  syncDeadlineMs: 20_000,
  upstreamProvider: "ollama-cloud",
  providerIdPrefix: "exe-dev-",
  ollamaBaseUrl: "https://ollama.com",
  modelsDevUrl: "https://models.dev/api.json",
  reflectionUrl: "https://reflection.int.exe.xyz/integrations",
  defaultMaxTokens: 32_768,
  syncInput: true,
  syncCost: true,
  preserveUserThinkingLevelMap: true,
  ollamaShowCacheTtlMs: DAY_MS,
  modelsDevCacheTtlMs: 7 * DAY_MS,
  gatewayCatalogCacheTtlMs: 60 * 60 * 1000,
};

export function isExeDevVm(): boolean {
  return existsSync("/exe.dev");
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
  return { ...DEFAULT_CONFIG, ...fileConfig, ...overrides };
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

/** Provider id that the exe.dev extension registers, for example `exe-dev-ollama-cloud`. */
export function providerIdForUpstream(config: ExeOllamaModelsConfig): string {
  return `${config.providerIdPrefix}${config.upstreamProvider}`;
}

/** True when the sync should stay quiet and do nothing on this machine. */
export function shouldSkipSync(config: ExeOllamaModelsConfig): boolean {
  return config.requireExeDevVm && !isExeDevVm();
}
