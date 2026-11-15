/**
 * pi-exe-ollama-models
 *
 * Ollama models served through the exe.dev LLM gateway arrive without metadata.
 * The gateway catalogue returns `"limits": null` and says nothing about
 * reasoning, so Pi falls back to 128000 context tokens, 4096 output tokens, and
 * no thinking support. This extension reads the real numbers and writes
 * `modelOverrides` into `models.json`.
 *
 * Commands:
 *   /exe-ollama-models          sync now
 *   /exe-ollama-models status   show what is currently written
 *   /exe-ollama-models sync --force   ignore every cache
 */

import { existsSync } from "node:fs";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CONFIG_FILE_NAME, loadConfig, providerIdForUpstream, shouldSkipSync } from "./config.ts";
import { listOverrideIds, readModelsJson } from "./models-json.ts";
import { modelsJsonPath, syncGatewayOllamaModelOverrides, type SyncSummary } from "./sync.ts";

export default async function exeOllamaModelsExtension(pi: ExtensionAPI): Promise<void> {
  const agentDir = getAgentDir();
  const config = loadConfig(agentDir);

  if (config.startupSync) {
    await runStartupSync(agentDir, config);
  }

  pi.registerCommand("exe-ollama-models", {
    description:
      "Sync context window, output limit, thinking levels, and cost for Ollama models on the exe.dev gateway",
    handler: async (args, ctx) => {
      const words = args.trim().split(/\s+/).filter(Boolean);
      const action = words[0] ?? "sync";
      const force = words.includes("--force") || words.includes("-f");

      if (action === "status") {
        ctx.ui.notify(describeStatus(agentDir, config), "info");
        return;
      }

      if (action !== "sync") {
        ctx.ui.notify("Usage: /exe-ollama-models [sync|status] [--force]", "warning");
        return;
      }

      ctx.ui.notify("Reading gateway catalogue and Ollama metadata...", "info");
      const summaries = await syncGatewayOllamaModelOverrides({ agentDir, config, force });
      ctx.ui.notify(formatSummaries(summaries, agentDir), "info");
    },
  });
}

async function runStartupSync(agentDir: string, config: ReturnType<typeof loadConfig>): Promise<void> {
  if (shouldSkipSync(config)) return;
  try {
    const summaries = await syncGatewayOllamaModelOverrides({
      agentDir,
      config,
      log: (message) => console.log(`[exe-ollama-models] ${message}`),
    });
    const changed = summaries.reduce((total, summary) => total + summary.addedIds.length + summary.changedIds.length, 0);
    if (changed > 0) {
      console.log(
        `[exe-ollama-models] wrote ${changed} model overrides to ${modelsJsonPath(agentDir)}; run /model to reload metadata`,
      );
    }
  } catch (error) {
    // Never block Pi startup because a metadata source is unreachable.
    console.warn(
      `[exe-ollama-models] startup sync failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function describeStatus(agentDir: string, config: ReturnType<typeof loadConfig>): string {
  const providerId = providerIdForUpstream(config);
  const path = modelsJsonPath(agentDir);
  if (shouldSkipSync(config)) return "Not inside an exe.dev VM. Nothing to sync.";
  if (!existsSync(path)) return `No ${path} yet. Run /exe-ollama-models sync.`;

  const overrideIds = listOverrideIds(readModelsJson(path), providerId);
  if (overrideIds.length === 0) return `No overrides for ${providerId}. Run /exe-ollama-models sync.`;

  const sample = overrideIds.slice(0, 6).join(", ");
  const more = overrideIds.length > 6 ? ` and ${overrideIds.length - 6} more` : "";
  return `${providerId}: ${overrideIds.length} overrides (${sample}${more}). Config: ${CONFIG_FILE_NAME}.`;
}

function formatSummaries(summaries: SyncSummary[], agentDir: string): string {
  const lines: string[] = [];
  for (const summary of summaries) {
    if (summary.skippedReason) {
      lines.push(`Skipped: ${summary.skippedReason}`);
      continue;
    }
    const changed = summary.addedIds.length + summary.changedIds.length;
    lines.push(
      `${summary.providerId}: ${summary.gatewayModelCount} gateway models, ` +
        `${summary.ollamaShowCount} from /api/show, ${summary.modelsDevOnlyCount} from models.dev, ` +
        `${summary.unresolvedIds.length} unresolved`,
    );
    lines.push(`  ${changed === 0 ? "No changes" : `${changed} override entries written`}`);
    if (summary.unresolvedIds.length > 0) {
      lines.push(`  Unresolved: ${summary.unresolvedIds.join(", ")}`);
    }
  }
  const wroteSomething = summaries.some((summary) => summary.addedIds.length + summary.changedIds.length > 0);
  if (wroteSomething) {
    lines.push(`Run /model to reload ${modelsJsonPath(agentDir)}.`);
  }
  return lines.join("\n");
}
