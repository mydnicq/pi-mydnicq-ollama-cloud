/**
 * Pi thinking levels, and how they map onto Ollama's reasoning efforts.
 *
 * Pi exposes: off, minimal, low, medium, high, xhigh, max.
 * Ollama accepts `false` (thinking off) plus a model-specific set of efforts.
 * Measured examples from Ollama Cloud:
 *   - deepseek-v4.1-flash    false, low, high, max
 *   - beam                   low, medium, high, xhigh, max   (no off)
 *   - gemma4:31b             false, true                     (toggle only)
 *   - clef:27b               no thinking capability at all
 *
 * The map is data-driven on purpose. A hardcoded table sends levels a model
 * does not support, and names the top level differently on every machine.
 * `minimal` has no Ollama equivalent and is always hidden.
 */

export const PI_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type PiThinkingLevel = (typeof PI_THINKING_LEVELS)[number];

/** A null value marks the level unsupported, so Pi hides it. */
export type ThinkingLevelMap = Record<PiThinkingLevel, string | null>;

/** Effort names that Pi and Ollama share. `off` is handled separately. */
export const SHARED_EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Normalised view of whatever a metadata source says about reasoning. */
export interface ThinkingVocabulary {
  /** The model can turn thinking off, so `off` maps to `"none"`. */
  canDisableThinking: boolean;
  /** Effort names the model accepts. */
  effortValues: readonly string[];
  /** The model only toggles, so `high` means "thinking on". */
  binaryToggle: boolean;
}

/**
 * Read the vocabulary from Ollama's `thinking` block.
 * Returns undefined when the block carries no usable information.
 */
export function thinkingVocabularyFromOllamaShow(
  thinking: { values?: Array<string | boolean> } | undefined,
): ThinkingVocabulary | undefined {
  const values = thinking?.values ?? [];
  const canDisableThinking = values.some(
    (value) => value === false || value === "none" || value === "off",
  );
  const effortValues = values.filter(
    (value): value is string =>
      typeof value === "string" && (SHARED_EFFORT_LEVELS as readonly string[]).includes(value),
  );
  const binaryToggle = values.some((value) => value === true) && effortValues.length === 0;

  if (!canDisableThinking && effortValues.length === 0 && !binaryToggle) return undefined;
  return { canDisableThinking, effortValues, binaryToggle };
}

/**
 * Read the vocabulary from models.dev `reasoning_options`.
 * A `toggle` entry means thinking can be turned off.
 */
export function thinkingVocabularyFromModelsDev(
  reasoningOptions: ReadonlyArray<{ type: string; values?: string[] }> | undefined,
): ThinkingVocabulary | undefined {
  if (!reasoningOptions || reasoningOptions.length === 0) return undefined;
  const canDisableThinking = reasoningOptions.some((option) => option.type === "toggle");
  const effortValues =
    reasoningOptions
      .find((option) => option.type === "effort")
      ?.values?.filter((value) => (SHARED_EFFORT_LEVELS as readonly string[]).includes(value)) ?? [];
  if (!canDisableThinking && effortValues.length === 0) return undefined;
  return { canDisableThinking, effortValues, binaryToggle: false };
}

/** Turn a vocabulary into a Pi thinking-level map. */
export function buildThinkingLevelMap(vocabulary: ThinkingVocabulary): ThinkingLevelMap {
  const map: ThinkingLevelMap = {
    off: null,
    minimal: null,
    low: null,
    medium: null,
    high: null,
    xhigh: null,
    max: null,
  };
  if (vocabulary.canDisableThinking) map.off = "none";
  if (vocabulary.binaryToggle) map.high = "high";
  for (const level of SHARED_EFFORT_LEVELS) {
    if (vocabulary.effortValues.includes(level)) map[level] = level;
  }
  return map;
}

/** Levels that stay selectable for a map. Useful for logging and tests. */
export function enabledThinkingLevels(map: ThinkingLevelMap): PiThinkingLevel[] {
  return PI_THINKING_LEVELS.filter((level) => map[level] !== null);
}
