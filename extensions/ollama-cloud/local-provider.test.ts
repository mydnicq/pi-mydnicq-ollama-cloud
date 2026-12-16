import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { DEFAULT_CONFIG } from "./config.ts";
import { discoverLocalModels, parseOllamaModelIds, syncLocalModels } from "./local-provider.ts";

const originalFetch = globalThis.fetch;
let fetchCallCount = 0;

afterEach(() => {
  globalThis.fetch = originalFetch;
  fetchCallCount = 0;
});

function localConfig() {
  return {
    ...DEFAULT_CONFIG,
    mode: "local" as const,
    startupSync: false,
    ollamaBaseUrl: "https://ollama.example",
  };
}

function installFetchStub(): void {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    fetchCallCount += 1;
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url === "https://ollama.example/v1/models") {
      return new Response(
        JSON.stringify({
          data: [{ id: "deepseek-v4.1-flash:1214" }, { id: "unknown:model" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url === "https://ollama.example/api/show") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      if (body.model === "deepseek-v4.1-flash:1214") {
        return new Response(
          JSON.stringify({
            model_info: { "deepseek_v41.context_length": 1048576 },
            capabilities: ["completion", "thinking", "vision"],
            thinking: { values: [false, "low", "high", "max"] },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }

    return new Response(JSON.stringify({ error: `no stub for ${url}` }), { status: 404 });
  }) as typeof fetch;
}

test("parseOllamaModelIds accepts both list shapes", () => {
  assert.deepEqual(parseOllamaModelIds({ data: [{ id: "a" }, { id: "b" }] }), ["a", "b"]);
  assert.deepEqual(parseOllamaModelIds({ models: [{ id: "a" }, "b"] }), ["a", "b"]);
  assert.deepEqual(parseOllamaModelIds({ data: [] }), []);
});

test("local discovery builds provider models and skips unknown ids", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-models-"));
  try {
    installFetchStub();
    const discovery = await discoverLocalModels({ agentDir, config: localConfig(), now: 1000 });

    assert.equal(discovery.models.length, 1);
    assert.deepEqual(discovery.unresolvedIds, ["unknown:model"]);
    assert.equal(discovery.idsSource, "network");
    assert.equal(discovery.showCount, 1);

    const model = discovery.models[0];
    assert.equal(model.id, "deepseek-v4.1-flash:1214");
    assert.equal(model.contextWindow, 1_048_576);
    assert.equal(model.maxTokens, 32_768);
    assert.equal(model.reasoning, true);
    assert.deepEqual(model.input, ["text", "image"]);
    assert.equal(model.thinkingLevelMap?.max, "max");
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("a fresh cache serves a second run without refetching known models", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-models-"));
  try {
    installFetchStub();
    await discoverLocalModels({ agentDir, config: localConfig(), now: 1000 });

    fetchCallCount = 0;
    const cached = await discoverLocalModels({ agentDir, config: localConfig(), now: 2000 });
    // The id list is cached. The unknown id has no metadata, so it is retried once.
    assert.equal(fetchCallCount, 1);
    assert.equal(cached.idsSource, "cache");
    assert.equal(cached.models.length, 1);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("sync registers the ollama-cloud provider", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "ollama-models-"));
  try {
    installFetchStub();
    const calls: Array<{ id: string; models: ProviderModelConfig[]; apiKey?: string }> = [];
    const pi = {
      registerProvider: (id: string, config: { models?: ProviderModelConfig[]; apiKey?: string }) => {
        calls.push({ id, models: config.models ?? [], apiKey: config.apiKey });
      },
    } as unknown as ExtensionAPI;

    const summary = await syncLocalModels(pi, { agentDir, config: localConfig(), now: 1000 });

    assert.equal(summary.mode, "local");
    assert.equal(summary.providerId, "ollama-cloud");
    assert.equal(summary.modelCount, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, "ollama-cloud");
    assert.equal(calls[0].apiKey, "$OLLAMA_CLOUD_API_KEY");
    assert.equal(calls[0].models[0].maxTokens, 32_768);
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});
