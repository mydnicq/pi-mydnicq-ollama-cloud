/**
 * pi-mydnicq-ollama-cloud
 *
 * One package, two environments:
 *   - local: registers the `ollama-cloud` provider with real metadata.
 *   - exe:   writes `modelOverrides` for `exe-dev-ollama-cloud`.
 *
 * Mode `auto` follows the `/exe.dev` marker. No external model catalogue is
 * used: `/api/show` supplies context, vision and thinking levels. The output
 * budget is a configured value, never a guessed model fact.
 *
 * Commands:
 *   /ollama-models                  sync now
 *   /ollama-models status           show what is currently active
 *   /ollama-models sync --force     ignore every cache
 */

import { existsSync } from "node:fs";
import {
  getAgentDir,
  type ExtensionAPI,
  type ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { cacheFilePath, readCacheFile } from "./cache.ts";
import {
  CONFIG_FILE_NAME,
  isExeDevVm,
  loadConfig,
  providerIdForMode,
  providerDisplayLabel,
  resolveMode,
  type ExeOllamaModelsConfig,
  type ResolvedMode,
} from "./config.ts";
import { registerModelFooter } from "./footer-status.ts";
import { listOverrideIds, readModelsJson } from "./models-json.ts";
import { modelsJsonPath, syncGatewayOllamaModelOverrides } from "./exe-sync.ts";
import { syncLocalModels } from "./local-provider.ts";
import type { SyncSummary } from "./summary.ts";

export default async function ollamaModelsExtension(pi: ExtensionAPI): Promise<void> {
  const agentDir = getAgentDir();
  const config = loadConfig(agentDir);
  const mode = resolveMode(config.mode, isExeDevVm());

  // One footer line with one provider label, model and thinking effort.
  registerModelFooter(pi, (providerId) => providerDisplayLabel(config, providerId));

  if (config.startupSync) {
    await runStartupSync(pi, agentDir, config, mode);
  }

  const handler = async (args: string, ctx: ExtensionCommandContext) => {
    const words = args.trim().split(/\s+/).filter(Boolean);
    const action = words[0] ?? "sync";
    const force = words.includes("--force") || words.includes("-f");

    if (action === "status") {
      ctx.ui.notify(describeStatus(agentDir, config, mode), "info");
      return;
    }

    if (action !== "sync") {
      ctx.ui.notify("Usage: /ollama-models [sync|status] [--force]", "warning");
      return;
    }

    ctx.ui.notify(
      mode === "local"
        ? "Reading Ollama model ids and metadata..."
        : "Reading gateway catalogue and Ollama metadata...",
      "info",
    );

    let summaries: SyncSummary[];
    try {
      summaries = await runSync(pi, agentDir, config, mode, force);
    } catch (error) {
      ctx.ui.notify(
        `Sync failed: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return;
    }
    ctx.ui.notify(formatSummaries(summaries), "info");
  };

  pi.registerCommand("ollama-models", {
    description:
      "Sync Ollama context window, output budget, thinking levels and input modes",
    handler,
  });
}

async function runStartupSync(
  pi: ExtensionAPI,
  agentDir: string,
  config: ExeOllamaModelsConfig,
  mode: ResolvedMode,
): Promise<void> {
  try {
    const summaries = await runSync(pi, agentDir, config, mode, false, (message) =>
      console.log(`[ollama-models] ${message}`),
    );

    if (mode === "local") {
      const summary = summaries[0];
      if (summary?.modelCount) {
        console.log(`[ollama-models] registered ${summary.modelCount} models for ${config.providerLabel}`);
      } else {
        console.warn(
          `[ollama-models] local sync produced no models: ${summary?.skippedReason ?? "unknown reason"}`,
        );
      }
      return;
    }

    const changed = summaries.reduce(
      (total, summary) => total + summary.addedIds.length + summary.changedIds.length,
      0,
    );
    if (changed > 0) {
      console.log(
        `[ollama-models] wrote ${changed} model overrides to ${modelsJsonPath(agentDir)}; run /model to reload metadata`,
      );
    }
  } catch (error) {
    // Never block Pi startup because a metadata source is unreachable.
    console.warn(
      `[ollama-models] startup sync failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function runSync(
  pi: ExtensionAPI,
  agentDir: string,
  config: ExeOllamaModelsConfig,
  mode: ResolvedMode,
  force: boolean,
  log: (message: string) => void = () => {},
): Promise<SyncSummary[]> {
  if (mode === "local") {
    return [await syncLocalModels(pi, { agentDir, config, force })];
  }
  return syncGatewayOllamaModelOverrides({ agentDir, config, force, log, pi });
}

function describeStatus(
  agentDir: string,
  config: ExeOllamaModelsConfig,
  mode: ResolvedMode,
): string {
  const providerId = providerIdForMode(config, mode);
  const configNote = `Config: ${CONFIG_FILE_NAME}.`;

  if (mode === "local") {
    const ids = readCacheFile<{ ids: string[] }>(cacheFilePath(agentDir, "ollama-ids"));
    const shows = readCacheFile<Record<string, unknown>>(cacheFilePath(agentDir, "ollama-show"));
    const idCount = ids?.value.ids.length ?? 0;
    const showCount = shows ? Object.keys(shows.value).length : 0;
    return [
      `Mode: local. Provider: ${providerId}.`,
      `Cached model ids: ${idCount}. Cached /api/show answers: ${showCount}.`,
      `${configNote} Run /ollama-models sync --force to refresh.`,
    ].join(" ");
  }

  const path = modelsJsonPath(agentDir);
  if (!existsSync(path)) {
    return `Mode: exe. No ${path} yet. Run /ollama-models sync.`;
  }

  const overrideIds = listOverrideIds(readModelsJson(path), providerId);
  if (overrideIds.length === 0) {
    return `Mode: exe. No overrides for ${providerId}. Native-id provider: ${config.gatewayProviderId}. Run /ollama-models sync.`;
  }

  const sample = overrideIds.slice(0, 6).join(", ");
  const more = overrideIds.length > 6 ? ` and ${overrideIds.length - 6} more` : "";
  return `Mode: exe. ${providerId}: ${overrideIds.length} overrides (${sample}${more}). Native-id provider: ${config.gatewayProviderId}. ${configNote}`;
}

function formatSummaries(summaries: SyncSummary[]): string {
  const lines: string[] = [];
  for (const summary of summaries) {
    if (summary.skippedReason) {
      lines.push(`Skipped: ${summary.skippedReason}`);
      continue;
    }

    if (summary.mode === "local") {
      lines.push(
        `${summary.providerId}: ${summary.modelCount} models registered, ` +
          `${summary.showCount} from /api/show, ${summary.unresolvedIds.length} unresolved`,
      );
    } else {
      const changed = summary.addedIds.length + summary.changedIds.length;
      lines.push(
        `${summary.providerId}: ${summary.modelCount} overrides, ` +
          `${summary.showCount} from /api/show, ${summary.unresolvedIds.length} unresolved`,
      );
      lines.push(`  ${changed === 0 ? "No changes" : `${changed} override entries written`}`);
    }

    if (summary.unresolvedIds.length > 0) {
      lines.push(`  Unresolved: ${summary.unresolvedIds.join(", ")}`);
    }
  }

  const wroteOverrides = summaries.some(
    (summary) => summary.mode === "exe" && summary.addedIds.length + summary.changedIds.length > 0,
  );
  if (wroteOverrides) {
    lines.push("Run /model to reload models.json.");
  }
  return lines.join("\n");
}
