/**
 * Reading, merging, and writing Pi's `models.json`.
 *
 * The extension owns exactly one thing in that file: the `modelOverrides` map of
 * one provider. Everything else in the file is preserved byte for byte in
 * meaning, so hand-written providers, models, and comments in other keys survive.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ThinkingLevelMap } from "./thinking.ts";

/** The fields this extension owns in a `modelOverrides` entry. */
export interface OllamaModelOverride {
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  thinkingLevelMap?: ThinkingLevelMap;
  input?: Array<"text" | "image">;
}

export interface ProviderEntry {
  modelOverrides?: Record<string, OllamaModelOverride>;
  [key: string]: unknown;
}

export interface ModelsJson {
  providers?: Record<string, ProviderEntry>;
  $schema?: string;
  [key: string]: unknown;
}

export interface MergeModelOverridesOptions {
  modelsJson: ModelsJson;
  providerId: string;
  overrides: Record<string, OllamaModelOverride>;
  /** Keep a thinkingLevelMap that already exists, so hand edits win. */
  preserveUserThinkingLevelMap?: boolean;
}

export interface MergeModelOverridesResult {
  next: ModelsJson;
  changedIds: string[];
  addedIds: string[];
}

export function readModelsJson(path: string): ModelsJson {
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as ModelsJson;
  } catch {
    return {};
  }
}

/** Write the file atomically, so a crash never leaves a half-written config. */
export function writeModelsJsonFile(path: string, modelsJson: ModelsJson): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(modelsJson, null, 2)}\n`);
  renameSync(temporaryPath, path);
}

/** Merge fresh metadata into one provider's overrides. */
export function mergeModelOverrides(options: MergeModelOverridesOptions): MergeModelOverridesResult {
  const { modelsJson, providerId, overrides, preserveUserThinkingLevelMap = true } = options;
  const next = cloneJson(modelsJson);
  const providers = (next.providers ??= {});
  const provider: ProviderEntry = { ...(providers[providerId] ?? {}) };
  const existingOverrides: Record<string, OllamaModelOverride> = { ...(provider.modelOverrides ?? {}) };

  const changedIds: string[] = [];
  const addedIds: string[] = [];

  for (const [modelId, fresh] of Object.entries(overrides)) {
    const previous = existingOverrides[modelId];
    const merged: OllamaModelOverride = {
      ...(previous ?? {}),
      ...dropUndefined(fresh),
    };

    if (preserveUserThinkingLevelMap && previous?.thinkingLevelMap && fresh.thinkingLevelMap) {
      merged.thinkingLevelMap = previous.thinkingLevelMap;
    }

    if (!previous) addedIds.push(modelId);
    else if (JSON.stringify(sortKeys(previous)) !== JSON.stringify(sortKeys(merged))) changedIds.push(modelId);

    existingOverrides[modelId] = sortNestedKeys(merged);
  }

  provider.modelOverrides = sortObjectKeys(existingOverrides) as Record<string, OllamaModelOverride>;
  providers[providerId] = provider;
  return { next, changedIds, addedIds };
}

/** Model ids currently covered by one provider's overrides. */
export function listOverrideIds(modelsJson: ModelsJson, providerId: string): string[] {
  return Object.keys(modelsJson.providers?.[providerId]?.modelOverrides ?? {}).sort();
}

function dropUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = entry;
  }
  return out as Partial<T>;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sortObjectKeys(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) out[key] = value[key];
  return out;
}

function sortNestedKeys(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const entry = value[key];
    out[key] =
      entry && typeof entry === "object" && !Array.isArray(entry)
        ? sortNestedKeys(entry as Record<string, unknown>)
        : entry;
  }
  return out;
}

function sortKeys(value: Record<string, unknown>): Record<string, unknown> {
  return sortNestedKeys(value);
}
