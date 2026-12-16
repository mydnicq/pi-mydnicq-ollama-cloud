/**
 * Custom footer: provider, model and thinking effort on one line.
 *
 * Pi's built-in footer prefixes the provider only when more than one provider
 * is available, so a single-provider setup shows the model id alone. This
 * footer replaces the built-in one and always shows `(provider) model • effort`,
 * while keeping the usual working directory, token/cost/context stats and
 * extension statuses.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export interface FooterModel {
  provider: string;
  id: string;
  reasoning?: boolean;
  contextWindow?: number;
}

export interface FooterTheme {
  fg(token: string, text: string): string;
}

export interface FooterContextUsage {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export interface FooterRenderInput {
  width: number;
  theme: FooterTheme;
  pwd: string;
  branch?: string;
  sessionName?: string;
  model?: FooterModel;
  thinkingLevel?: string;
  /** Footer label for the active provider; defaults to the raw provider id. */
  providerName?: string;
  autoCompactEnabled: boolean;
  contextUsage?: FooterContextUsage;
  usageTotals: UsageTotals;
  latestCacheHitRate?: number;
  extensionStatuses: Map<string, string>;
}

/** `(provider) model • effort` — the provider is always shown. */
export function formatRightSide(
  model: FooterModel | undefined,
  thinkingLevel: string | undefined,
  providerName?: string,
): string {
  if (!model) return "no-model";
  let text = `(${providerName ?? model.provider}) ${model.id}`;
  if (model.reasoning) {
    const level = thinkingLevel || "off";
    text += level === "off" ? " • thinking off" : ` • ${level}`;
  }
  return text;
}

export function formatTokens(count: number): string {
  if (count < 1000) return String(count);
  if (count < 1e4) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1e6) return `${Math.round(count / 1000)}k`;
  if (count < 1e7) return `${(count / 1e6).toFixed(1)}M`;
  return `${Math.round(count / 1e6)}M`;
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Sum every usage entry the built-in footer counts. */
export function computeUsageTotals(entries: readonly unknown[]): {
  totals: UsageTotals;
  latestCacheHitRate?: number;
} {
  const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let latestCacheHitRate: number | undefined;

  for (const raw of entries) {
    const entry = raw as {
      type?: string;
      usage?: Record<string, unknown>;
      message?: { role?: string; usage?: Record<string, unknown> };
    };
    const usage =
      entry?.type === "usage"
        ? entry.usage
        : entry?.type === "message" &&
            (entry.message?.role === "assistant" || entry.message?.role === "toolResult")
          ? entry.message.usage
          : entry?.type === "branch_summary" || entry?.type === "compaction"
            ? entry.usage
            : undefined;
    if (!usage) continue;

    const input = numberValue(usage.input);
    const output = numberValue(usage.output);
    const cacheRead = numberValue(usage.cacheRead);
    const cacheWrite = numberValue(usage.cacheWrite);
    totals.input += input;
    totals.output += output;
    totals.cacheRead += cacheRead;
    totals.cacheWrite += cacheWrite;
    const cost = usage.cost as { total?: unknown } | number | undefined;
    totals.cost += typeof cost === "number" ? cost : numberValue(cost?.total);

    if (entry.type === "message" && entry.message?.role === "assistant") {
      const promptTokens = input + cacheRead + cacheWrite;
      latestCacheHitRate = promptTokens > 0 ? (cacheRead / promptTokens) * 100 : undefined;
    }
  }

  return { totals, latestCacheHitRate };
}

const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

function visibleText(text: string): string {
  return text.replace(ANSI_RE, "");
}

function visibleLength(text: string): number {
  return Array.from(visibleText(text)).length;
}

function truncateVisible(text: string, width: number): string {
  if (width <= 0) return "";
  if (visibleLength(text) <= width) return text;
  let out = "";
  let used = 0;
  let i = 0;
  while (i < text.length && used < width) {
    if (text[i] === "\u001b") {
      const match = text.slice(i).match(/^\u001b\[[0-9;?]*[ -/]*[@-~]/);
      if (match) {
        out += match[0];
        i += match[0].length;
        continue;
      }
    }
    const codePoint = text.codePointAt(i);
    if (codePoint === undefined) break;
    const char = String.fromCodePoint(codePoint);
    out += char;
    i += char.length;
    used += 1;
  }
  return out;
}

export function formatPwd(cwd: string, home: string | undefined): string {
  if (!home) return cwd;
  const normalizedHome = home.replace(/\/+$/, "");
  if (cwd === normalizedHome) return "~";
  if (cwd.startsWith(normalizedHome + "/")) return `~${cwd.slice(normalizedHome.length)}`;
  return cwd;
}

function sanitizeStatusText(text: string): string {
  return text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

/** Build the footer lines from already-gathered state. */
export function renderFooterLines(input: FooterRenderInput): string[] {
  const { theme, width } = input;
  let pwd = formatPwd(input.pwd, process.env.HOME || process.env.USERPROFILE);
  if (input.branch) pwd = `${pwd} (${input.branch})`;
  if (input.sessionName) pwd = `${pwd} • ${input.sessionName}`;

  const usage = input.usageTotals;
  const statsParts: string[] = [];
  if (usage.input) statsParts.push(`↑${formatTokens(usage.input)}`);
  if (usage.output) statsParts.push(`↓${formatTokens(usage.output)}`);
  if (usage.cacheRead) statsParts.push(`R${formatTokens(usage.cacheRead)}`);
  if (usage.cacheWrite) statsParts.push(`W${formatTokens(usage.cacheWrite)}`);
  if ((usage.cacheRead > 0 || usage.cacheWrite > 0) && input.latestCacheHitRate !== undefined) {
    statsParts.push(`CH${input.latestCacheHitRate.toFixed(1)}%`);
  }
  if (usage.cost) statsParts.push(`$${usage.cost.toFixed(3)}`);

  const contextWindow = input.contextUsage?.contextWindow ?? input.model?.contextWindow ?? 0;
  const percent = input.contextUsage?.percent;
  const autoIndicator = input.autoCompactEnabled ? " (auto)" : "";
  const contextDisplay =
    percent === null || percent === undefined
      ? `?/${formatTokens(contextWindow)}${autoIndicator}`
      : `${percent.toFixed(1)}%/${formatTokens(contextWindow)}${autoIndicator}`;
  statsParts.push(contextDisplay);

  let left = statsParts.join(" ");
  const right = formatRightSide(input.model, input.thinkingLevel, input.providerName);
  const minPadding = 2;
  const leftWidth = visibleLength(left);
  let rightPart = right;
  if (leftWidth + minPadding + visibleLength(rightPart) > width) {
    const available = width - Math.min(leftWidth, width) - minPadding;
    if (available > 0) {
      rightPart = truncateVisible(rightPart, available);
    } else {
      rightPart = "";
    }
  }
  let statsLine: string;
  if (rightPart) {
    const used = Math.min(leftWidth, width) + visibleLength(rightPart);
    const padding = " ".repeat(Math.max(0, width - used));
    statsLine = truncateVisible(left + padding, Math.max(0, width - visibleLength(rightPart))) + rightPart;
  } else {
    statsLine = truncateVisible(left, width);
  }

  const lines = [truncateVisible(theme.fg("dim", pwd), width), theme.fg("dim", statsLine)];

  const statuses = Array.from(input.extensionStatuses.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, text]) => sanitizeStatusText(text));
  if (statuses.length > 0) lines.push(truncateVisible(statuses.join(" "), width));

  return lines;
}

export function registerModelFooter(
  pi: ExtensionAPI,
  resolveProviderName?: (providerId: string) => string,
): void {
  let latestCtx: ExtensionContext | undefined;
  let requestRender: (() => void) | undefined;

  const refresh = (ctx?: ExtensionContext): void => {
    if (ctx) latestCtx = ctx;
    try {
      requestRender?.();
    } catch {}
  };

  pi.on("session_start", async (_event, ctx) => {
    latestCtx = ctx;
    ctx.ui.setFooter((tui, theme, footerData) => {
      requestRender = () => tui.requestRender();
      const unsubscribe = footerData.onBranchChange?.(() => tui.requestRender());
      return {
        dispose() {
          if (typeof unsubscribe === "function") unsubscribe();
          requestRender = undefined;
        },
        invalidate() {},
        render(width: number): string[] {
          const active = latestCtx;
          if (!active) return [];
          let contextUsage: FooterContextUsage | undefined;
          try {
            contextUsage = active.getContextUsage() as FooterContextUsage | undefined;
          } catch {}
          let autoCompactEnabled = true;
          try {
            const settings = (pi as { getSettings?: () => { compaction?: { enabled?: boolean } } }).getSettings?.();
            autoCompactEnabled = settings?.compaction?.enabled !== false;
          } catch {}
          let entries: readonly unknown[] = [];
          try {
            entries = active.sessionManager.getEntries();
          } catch {}
          const { totals, latestCacheHitRate } = computeUsageTotals(entries);
          let sessionName: string | undefined;
          try {
            sessionName = active.sessionManager.getSessionName();
          } catch {}
          const activeModel = active.model as FooterModel | undefined;
          return renderFooterLines({
            width,
            theme,
            pwd: active.sessionManager.getCwd(),
            branch: footerData.getGitBranch(),
            sessionName,
            model: activeModel,
            thinkingLevel: active.thinkingLevel,
            providerName:
              activeModel && resolveProviderName
                ? resolveProviderName(activeModel.provider)
                : undefined,
            autoCompactEnabled,
            contextUsage,
            usageTotals: totals,
            latestCacheHitRate,
            extensionStatuses: footerData.getExtensionStatuses(),
          });
        },
      };
    });
  });

  for (const event of [
    "model_select",
    "thinking_level_select",
    "turn_end",
    "agent_end",
    "agent_settled",
    "session_compact",
  ] as const) {
    pi.on(event, async (_event, ctx) => refresh(ctx));
  }

  pi.on("session_shutdown", async (_event, ctx) => {
    requestRender = undefined;
    latestCtx = undefined;
    try {
      ctx.ui.setFooter(undefined);
    } catch {}
  });
}
