import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { DEFAULT_CONFIG } from "./config.ts";
import { modelsJsonPath, syncGatewayOllamaModelOverrides } from "./exe-sync.ts";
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
    mode: "exe" as const,
    startupSync: false,
    reflectionUrl: "https://reflection.example/integrations",
    ollamaBaseUrl: "https://ollama.example",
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
  ];
}

test("sync writes overrides for the bare id and the aliased id", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-cloud-"));
  try {
    installFetchStub(happyRoutes());
    const summaries = await syncGatewayOllamaModelOverrides({ agentDir, config: gatewayConfig(), now: 1000 });

    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].mode, "exe");
    assert.equal(summaries[0].providerId, "exe-dev-ollama-cloud");
    assert.equal(summaries[0].modelCount, 2);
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
    assert.equal(entry.maxTokens, 32_768);
    assert.equal(entry.reasoning, true);
    assert.deepEqual(entry.input, ["text", "image"]);
    assert.equal(entry.thinkingLevelMap?.off, "none");
    assert.equal(entry.thinkingLevelMap?.max, "max");
    assert.equal(entry.thinkingLevelMap?.medium, null);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("exe sync registers a native-id gateway provider", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-cloud-"));
  try {
    installFetchStub(happyRoutes());
    const calls: Array<{
      id: string;
      config: {
        baseUrl?: string;
        apiKey?: string;
        api?: string;
        models?: Array<{
          id: string;
          contextWindow?: number;
          maxTokens?: number;
          reasoning?: boolean;
          input?: string[];
          thinkingLevelMap?: Record<string, string | null>;
        }>;
      };
    }> = [];
    const pi = {
      registerProvider: (id: string, config: (typeof calls)[number]["config"]) => {
        calls.push({ id, config });
      },
    } as unknown as ExtensionAPI;

    const summaries = await syncGatewayOllamaModelOverrides({
      agentDir,
      config: gatewayConfig(),
      now: 1000,
      pi,
    });

    assert.equal(summaries[0].providerId, "exe-dev-ollama-cloud");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, "ollama-cloud-gateway");
    assert.equal(calls[0].config.baseUrl, "https://llm.int.exe.xyz/ollama-cloud/v1");
    assert.equal(calls[0].config.api, "openai-completions");
    // The exe.dev extension unregisters providers whose apiKey is "integration" or "gateway".
    assert.notEqual(calls[0].config.apiKey, "integration");
    assert.notEqual(calls[0].config.apiKey, "gateway");
    assert.deepEqual(
      calls[0].config.models?.map((model) => model.id),
      ["deepseek-v4.1-flash:1017"],
    );
    const model = calls[0].config.models?.[0];
    assert.ok(model);
    assert.equal(model.contextWindow, 1_048_576);
    assert.equal(model.maxTokens, 32_768);
    assert.equal(model.reasoning, true);
    assert.deepEqual(model.input, ["text", "image"]);
    assert.equal(model.thinkingLevelMap?.max, "max");
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("a second run with fresh caches performs no network calls", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-cloud-"));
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

test("a failed /api/show leaves the model unresolved and writes nothing", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-cloud-"));
  try {
    installFetchStub([
      ...happyRoutes().filter((route) => !route.match("https://ollama.example/api/show")),
      { match: (url) => url === "https://ollama.example/api/show", status: 500, body: { error: "boom" } },
    ]);
    let registrations = 0;
    const pi = {
      registerProvider: () => {
        registrations += 1;
      },
    } as unknown as ExtensionAPI;
    const summaries = await syncGatewayOllamaModelOverrides({
      agentDir,
      config: gatewayConfig(),
      now: 1000,
      pi,
    });
    assert.deepEqual(summaries[0].unresolvedIds, ["deepseek-v4.1-flash:1017"]);
    assert.equal(summaries[0].modelCount, 0);
    assert.equal(summaries[0].addedIds.length, 0);
    assert.equal(registrations, 0);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("existing user entries survive a sync", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-cloud-"));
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
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-cloud-"));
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
