/**
 * Footer status: always show `provider/model`.
 *
 * Pi's built-in footer only includes the provider when more than one provider
 * is available, so a single-provider setup shows the model id alone. This
 * extension adds a footer status line that includes both.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

export const MODEL_STATUS_KEY = "ollama-models-model";

export interface ModelLabelSource {
  provider: string;
  id: string;
}

export function formatModelLabel(model: ModelLabelSource | undefined): string | undefined {
  return model ? `${model.provider}/${model.id}` : undefined;
}

export function updateModelStatus(
  ctx: Pick<ExtensionContext, "ui"> & { model?: ModelLabelSource },
  model: ModelLabelSource | undefined = ctx.model,
): void {
  try {
    ctx.ui.setStatus(MODEL_STATUS_KEY, formatModelLabel(model));
  } catch {
    // UI status is best effort; never fail a session over it.
  }
}

export function registerModelStatus(pi: ExtensionAPI): void {
  pi.on("session_start", async (_event, ctx) => updateModelStatus(ctx));
  pi.on("model_select", async (event, ctx) => {
    const model = (event as { model?: ModelLabelSource }).model ?? ctx.model;
    updateModelStatus(ctx, model);
  });
}
