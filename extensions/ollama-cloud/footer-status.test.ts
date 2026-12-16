import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeUsageTotals,
  formatPwd,
  formatRightSide,
  formatTokens,
  renderFooterLines,
} from "./footer-status.ts";

const theme = { fg: (_token: string, text: string) => text };

test("formatRightSide always includes provider, model and thinking effort", () => {
  assert.equal(
    formatRightSide(
      { provider: "ollama-cloud-gateway", id: "deepseek-v4.1-flash:1214", reasoning: true },
      "max",
    ),
    "(ollama-cloud-gateway) deepseek-v4.1-flash:1214 • max",
  );
  assert.equal(
    formatRightSide({ provider: "p", id: "m", reasoning: false }, "max"),
    "(p) m",
  );
  assert.equal(formatRightSide(undefined, "max"), "no-model");
});

test("formatTokens and formatPwd match the built-in style", () => {
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1200), "1.2k");
  assert.equal(formatTokens(142000), "142k");
  assert.equal(formatTokens(2400000), "2.4M");
  assert.equal(formatPwd("/home/exedev/project", "/home/exedev"), "~/project");
});

test("computeUsageTotals sums assistant, tool, usage, and compaction entries", () => {
  const { totals, latestCacheHitRate } = computeUsageTotals([
    {
      type: "message",
      message: {
        role: "assistant",
        usage: {
          input: 100,
          output: 20,
          cacheRead: 300,
          cacheWrite: 0,
          cost: { total: 0.5 },
        },
      },
    },
    {
      type: "message",
      message: { role: "toolResult", usage: { input: 10, output: 0, cost: { total: 0.1 } } },
    },
    { type: "compaction", usage: { input: 5, output: 5, cost: { total: 0.05 } } },
  ]);
  assert.equal(totals.input, 115);
  assert.equal(totals.output, 25);
  assert.equal(totals.cacheRead, 300);
  assert.equal(totals.cost, 0.65);
  assert.equal(latestCacheHitRate, 75);
});

test("renderFooterLines puts provider/model/effort on one line and drops the extra line", () => {
  const lines = renderFooterLines({
    width: 120,
    theme,
    pwd: "/home/exedev/my-agents/property-scrapper",
    branch: "main",
    model: { provider: "ollama-cloud-gateway", id: "deepseek-v4.1-flash:1214", reasoning: true },
    thinkingLevel: "max",
    autoCompactEnabled: true,
    contextUsage: { tokens: 1000, contextWindow: 1048576, percent: 18.9 },
    usageTotals: { input: 1200000, output: 142000, cacheRead: 24000000, cacheWrite: 0, cost: 0.281 },
    latestCacheHitRate: 98.8,
    extensionStatuses: new Map(),
  });

  assert.equal(lines.length, 2);
  assert.match(lines[1], /\(ollama-cloud-gateway\) deepseek-v4\.1-flash:1214 • max$/);
  assert.match(lines[1], /18\.9%\/1\.0M \(auto\)/);
  assert.doesNotMatch(lines.join("\n"), /ollama-cloud-gateway\/deepseek/);
});
