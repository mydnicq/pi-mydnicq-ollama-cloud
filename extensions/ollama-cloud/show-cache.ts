/**
 * Cached `/api/show` answers, shared by local and exe modes.
 *
 * One entry per native model id. A fresh cache is used as-is. A stale cache is
 * still used when the network fails, so a bad connection never empties the
 * model list.
 */

import { cacheFilePath, cacheIsFresh, readCacheFile, writeCacheFile } from "./cache.ts";
import type { ExeOllamaModelsConfig } from "./config.ts";
import { mapWithConcurrency } from "./http.ts";
import { fetchOllamaShow, type OllamaShowInfo } from "./ollama-show.ts";

export type OllamaShowCache = Record<string, OllamaShowInfo>;

const SHOW_CONCURRENCY = 4;
const SHOW_TIMEOUT_MS = 8_000;

export interface LoadShowsOptions {
  ids: string[];
  agentDir: string;
  config: ExeOllamaModelsConfig;
  force: boolean;
  now: number;
  signal: AbortSignal;
}

export interface LoadedShows {
  shows: Map<string, OllamaShowInfo | undefined>;
  showCount: number;
  fetchedShowCount: number;
}

/** Read or fetch metadata for every id. Never throws. */
export async function loadShows(options: LoadShowsOptions): Promise<LoadedShows> {
  const { ids, agentDir, config, force, now, signal } = options;
  const path = cacheFilePath(agentDir, "ollama-show");
  const cached = readCacheFile<OllamaShowCache>(path);
  const usable: OllamaShowCache =
    !force && cacheIsFresh(cached, config.ollamaShowCacheTtlMs, now) ? { ...cached!.value } : {};
  const stale: OllamaShowCache = cached ? { ...cached.value } : {};

  const updates = await mapWithConcurrency(ids, SHOW_CONCURRENCY, async (id) => {
    const known = usable[id];
    if (known) return { id, show: known, fetched: false };

    if (signal.aborted) return { id, show: stale[id], fetched: false };

    const fetched = await fetchOllamaShow({
      modelId: id,
      baseUrl: config.ollamaBaseUrl,
      timeoutMs: SHOW_TIMEOUT_MS,
      signal,
    });
    if (fetched) return { id, show: fetched, fetched: true };
    return { id, show: stale[id], fetched: false };
  });

  const shows = new Map<string, OllamaShowInfo | undefined>();
  const next: OllamaShowCache = { ...stale };
  let fetchedShowCount = 0;

  for (const update of updates) {
    shows.set(update.id, update.show);
    if (!update.fetched || !update.show) continue;
    next[update.id] = update.show;
    fetchedShowCount += 1;
  }

  if (fetchedShowCount > 0) writeCacheFile(path, next, now);

  const showCount = updates.filter((update) => update.show !== undefined).length;
  return { shows, showCount, fetchedShowCount };
}
