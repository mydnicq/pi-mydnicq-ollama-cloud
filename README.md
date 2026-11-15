# pi-exe-ollama-models

Pi extension for Ollama models served through the exe.dev LLM gateway.

## Why

The gateway returns `"limits": null` and no reasoning data. Pi then falls back to:

| field | fallback |
|---|---|
| context window | `128000` |
| output tokens | `4096` |
| reasoning | `false` |
| cost | `0` |

Ollama reports the real values. This extension writes them into `models.json`.

## Install

On an exe.dev VM:

```bash
pi install git:github.com/mydnicq/pi-exe-ollama-models
```

Or copy the directory:

```bash
cp -R extensions/exe-ollama-models ~/.pi/agent/extensions/
```

Then run `/model` to reload `models.json`.

## What it fills

| field | first source | second source |
|---|---|---|
| `contextWindow` | `/api/show` `context_length` | models.dev `limit.context` |
| `maxTokens` | models.dev `limit.output` | `32768` |
| `reasoning` | `/api/show` `capabilities` | models.dev `reasoning` |
| `thinkingLevelMap` | `/api/show` `thinking.values` | models.dev `reasoning_options` |
| `input` | `/api/show` `vision` | models.dev modalities |
| `cost` | models.dev `cost` | — |

Effort levels are read per model, never hardcoded:

| model | `thinking.values` | enabled levels |
|---|---|---|
| `deepseek-v4.1-flash` | `false, low, high, max` | off, low, high, max |
| `beam` | `low, medium, high, xhigh, max` | low, medium, high, xhigh, max |
| `gemma4:31b` | `false, true` | off, high |
| `clef:27b` | none | none |

## How models update

| cache | contents | TTL |
|---|---|---|
| gateway catalogue | model ids and routes | 1 hour |
| `/api/show` | context, capabilities, efforts | 1 day |
| models.dev | output limit, cost | 7 days |

A new model id is always a cache miss, so it is fetched on the next start. No code change is needed.

Caches: `~/.pi/agent/cache/exe-ollama-models/`

## Commands

| command | effect |
|---|---|
| `/exe-ollama-models` | sync now |
| `/exe-ollama-models status` | show written overrides |
| `/exe-ollama-models sync --force` | ignore all caches |

## Config

`~/.pi/agent/exe-ollama-models.json`

| key | default |
|---|---|
| `upstreamProvider` | `ollama-cloud` |
| `providerIdPrefix` | `exe-dev-` |
| `defaultMaxTokens` | `32768` |
| `syncInput` | `true` |
| `syncCost` | `true` |
| `preserveUserThinkingLevelMap` | `true` |
| `startupSync` | `true` |
| `syncDeadlineMs` | `20000` |
| `gatewayCatalogCacheTtlMs` | `3600000` |
| `ollamaShowCacheTtlMs` | `86400000` |
| `modelsDevCacheTtlMs` | `604800000` |

## Notes

- Writes `modelOverrides` in `~/.pi/agent/models.json`, for one provider.
- Registers no provider. The exe.dev extension owns the route.
- Writes both `id` and `id@<integration>`, because old and new exe.dev builds name models differently.
- Does nothing on machines without `/exe.dev`.
- Costs about 50 ms of startup with warm caches.
- Test: `npm test` (33 tests).
