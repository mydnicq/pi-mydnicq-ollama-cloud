import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { DEFAULT_CONFIG } from "./config.ts";
import { modelsJsonPath, syncGatewayOllamaModelOverrides } from "./sync.ts";
import type { ModelsJson } from "./models-json.ts";

const originalFetch = globalThis.fetch;
let fetchCallCount = 0;

afterEach(() => {
  globalThis.fetch = originalFetch;
  fetchCallCount = 0;
});

interface StubRoute {
  match: (url: string) => boolean;
  body: unknown;
  status?: number;
}

function installFetchStub(routes: StubRoute[]): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    fetchCallCount += 1;
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const route = routes.find((candidate) => candidate.match(url));
    const status = route?.status ?? (route ? 200 : 404);
    return new Response(JSON.stringify(route?.body ?? { error: `no stub for ${url}` }), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

function gatewayConfig() {
  return {
    ...DEFAULT_CONFIG,
    requireExeDevVm: false,
    reflectionUrl: "https://reflection.example/integrations",
    ollamaBaseUrl: "https://ollama.example",
    modelsDevUrl: "https://modelsdev.example/api.json",
    startupSync: false,
  };
}

function happyRoutes(): StubRoute[] {
  return [
    {
      match: (url) => url === "https://reflection.example/integrations",
      body: { integrations: [{ name: "llm", type: "llm" }, { name: "notify", type: "notify" }] },
    },
    {
      match: (url) => url === "https://llm.int.exe.xyz/models.json",
      body: {
        models: [
          {
            id: "ollama-cloud/deepseek-v4.1-flash:1017",
            native_id: "deepseek-v4.1-flash:1017",
            provider: "ollama-cloud",
            apis: ["openai_chat"],
          },
          { id: "openai/gpt-6.1-sol", provider: "openai", apis: ["openai_responses"] },
        ],
      },
    },
    {
      match: (url) => url === "https://ollama.example/api/show",
      body: {
        model_info: { "deepseek_v41.context_length": 1048576 },
        capabilities: ["completion", "thinking", "tools", "vision"],
        thinking: { values: [false, "low", "high", "max"], default: "high" },
      },
    },
    {
      match: (url) => url === "https://modelsdev.example/api.json",
      body: {
        "ollama-cloud": {
          models: {
            "deepseek-v4.1-flash": {
              limit: { context: 1048576, output: 384000 },
              cost: { input: 0.15, output: 0.6, cache_read: 0.003 },
              reasoning: true,
              modalities: { input: ["text"] },
            },
          },
        },
      },
    },
  ];
}

test("sync writes overrides for the bare id and the aliased id", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "exe-ollama-models-"));
  try {
    installFetchStub(happyRoutes());
    const summaries = await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 1000 });

    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].providerId, "exe-dev-ollama-cloud");
    assert.equal(summaries[0].gatewayModelCount, 1);
    assert.deepEqual(summaries[0].unresolvedIds, []);
    assert.deepEqual(summaries[0].addedIds.sort(), [
      "deepseek-v4.1-flash:1017",
      "deepseek-v4.1-flash:1017@llm",
    ]);

    const modelsJson = JSON.parse(readFileSync(modelsJsonPath(agentDir), "utf8")) as ModelsJson;
    const entry = modelsJson.providers?.["exe-dev-ollama-cloud"]?.modelOverrides?.[
      "deepseek-v4.1-flash:1017@llm"
    ];
    assert.ok(entry);
    assert.equal(entry.contextWindow, 1_048_576);
    assert.equal(entry.maxTokens, 384_000);
    assert.equal(entry.reasoning, true);
    assert.deepEqual(entry.input, ["text", "image"]);
    assert.equal(entry.thinkingLevelMap?.off, "none");
    assert.equal(entry.thinkingLevelMap?.max, "max");
    assert.equal(entry.thinkingLevelMap?.medium, null);
    assert.deepEqual(entry.cost, { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 });
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("a second run with fresh caches performs no network calls", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "exe-ollama-models-"));
  try {
    installFetchStub(happyRoutes());
    await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 1000 });
    const callsAfterFirstRun = fetchCallCount;

    fetchCallCount = 0;
    const summaries = await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 2000 });
    assert.equal(fetchCallCount, 0);
    assert.ok(callsAfterFirstRun > 0);
    assert.deepEqual(summaries[0].changedIds, []);
    assert.deepEqual(summaries[0].addedIds, []);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("models.dev supplies the context window when /api/show fails", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "exe-ollama-models-"));
  try {
    installFetchStub([
      ...happyRoutes().filter((route) => !route.match("https://ollama.example/api/show")),
      { match: (url) => url === "https://ollama.example/api/show", status: 500, body: { error: "boom" } },
    ]);
    const summaries = await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 1000 });
    assert.equal(summaries[0].modelsDevOnlyCount, 1);
    const modelsJson = JSON.parse(readFileSync(modelsJsonPath(agentDir), "utf8")) as ModelsJson;
    const entry = modelsJson.providers?.["exe-dev-ollama-cloud"]?.modelOverrides?.["deepseek-v4.1-flash:1017"];
    assert.equal(entry?.contextWindow, 1_048_576);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("existing user entries survive a sync", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "exe-ollama-models-"));
  try {
    writeFileSync(
      modelsJsonPath(agentDir),
      JSON.stringify({
        providers: {
          "exe-dev-ollama-cloud": {
            modelOverrides: {
              "deepseek-v4.1-flash:1017@llm": { samplingParams: { temperature: 0.2 } },
            },
          },
        },
      }),
    );
    installFetchStub(happyRoutes());
    await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 1000 });

    const modelsJson = JSON.parse(readFileSync(modelsJsonPath(agentDir), "utf8")) as ModelsJson;
    const entry = modelsJson.providers?.["exe-dev-ollama-cloud"]?.modelOverrides?.[
      "deepseek-v4.1-flash:1017@llm"
    ] as Record<string, unknown>;
    assert.deepEqual(entry.samplingParams, { temperature: 0.2 });
    assert.equal(entry.contextWindow, 1_048_576);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("no ollama models in the catalogue yields a skipped summary", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "exe-ollama-models-"));
  try {
    installFetchStub([
      {
        match: (url) => url === "https://reflection.example/integrations",
        body: { integrations: [{ name: "llm", type: "llm" }] },
      },
      {
        match: (url) => url === "https://llm.int.exe.xyz/models.json",
        body: { models: [{ id: "openai/gpt-6.1-sol", provider: "openai", apis: ["openai_responses"] }] },
      },
    ]);
    const summaries = await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 1000 });
    assert.match(summaries[0].skippedReason ?? "", /no ollama-cloud models/);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});
