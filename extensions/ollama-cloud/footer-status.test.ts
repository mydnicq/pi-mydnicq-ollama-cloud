import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  MODEL_STATUS_KEY,
  formatModelLabel,
  registerModelStatus,
  updateModelStatus,
} from "./footer-status.ts";

type Handler = (event: unknown, ctx: unknown) => Promise<void> | void;

test("formatModelLabel combines provider and model id", () => {
  assert.equal(
    formatModelLabel({ provider: "ollama-cloud-gateway", id: "deepseek-v4.1-flash:1214" }),
    "ollama-cloud-gateway/deepseek-v4.1-flash:1214",
  );
  assert.equal(formatModelLabel(undefined), undefined);
});

test("updateModelStatus writes the status and clears it without a model", () => {
  const calls: Array<[string, string | undefined]> = [];
  const ctx = { ui: { setStatus: (key: string, text: string | undefined) => calls.push([key, text]) } };
  updateModelStatus(ctx, { provider: "p", id: "m" });
  updateModelStatus(ctx, undefined);
  assert.deepEqual(calls, [
    [MODEL_STATUS_KEY, "p/m"],
    [MODEL_STATUS_KEY, undefined],
  ]);
});

test("session_start and model_select refresh the footer", async () => {
  const handlers = new Map<string, Handler>();
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
  } as unknown as ExtensionAPI;
  registerModelStatus(pi);

  const calls: Array<[string, string | undefined]> = [];
  const ctx = {
    model: { provider: "exe-dev-ollama-cloud", id: "deepseek-v4.1-flash:1214@llm" },
    ui: { setStatus: (key: string, text: string | undefined) => calls.push([key, text]) },
  };

  await handlers.get("session_start")?.({}, ctx);
  await handlers.get("model_select")?.(
    { model: { provider: "ollama-cloud-gateway", id: "deepseek-v4.1-flash:1214" } },
    ctx,
  );

  assert.deepEqual(calls, [
    [MODEL_STATUS_KEY, "exe-dev-ollama-cloud/deepseek-v4.1-flash:1214@llm"],
    [MODEL_STATUS_KEY, "ollama-cloud-gateway/deepseek-v4.1-flash:1214"],
  ]);
});
