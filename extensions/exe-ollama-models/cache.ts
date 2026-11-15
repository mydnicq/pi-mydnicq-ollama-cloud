/** TTL cache files under `<agentDir>/cache/exe-ollama-models`. */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface CacheFileEntry<T> {
  savedAt: number;
  value: T;
}

export function cacheDirectory(agentDir: string): string {
  return join(agentDir, "cache", "exe-ollama-models");
}

export function cacheFilePath(agentDir: string, name: string): string {
  return join(cacheDirectory(agentDir), `${name}.json`);
}

export function readCacheFile<T>(path: string): CacheFileEntry<T> | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return undefined;
    const entry = parsed as CacheFileEntry<T>;
    if (typeof entry.savedAt !== "number" || entry.value === undefined) return undefined;
    return entry;
  } catch {
    return undefined;
  }
}

export function writeCacheFile<T>(path: string, value: T, now = Date.now()): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const temporaryPath = `${path}.${process.pid}.tmp`;
    writeFileSync(temporaryPath, `${JSON.stringify({ savedAt: now, value }, null, 2)}\n`);
    renameSync(temporaryPath, path);
  } catch {
    // A cache write failure must never break Pi.
  }
}

export function cacheIsFresh(entry: CacheFileEntry<unknown> | undefined, ttlMs: number, now = Date.now()): boolean {
  return entry !== undefined && now - entry.savedAt >= 0 && now - entry.savedAt < ttlMs;
}
