# pi-mydnicq-ollama-cloud

Pi extension that gives Ollama models real metadata, both when Pi talks to
Ollama Cloud directly and when it talks through the exe.dev LLM gateway.

## Why

Neither route describes its models well:

- The exe.dev gateway catalogue returns `"limits": null` and no reasoning data.
- Ollama `/api/show` knows the context window, vision and thinking levels, but
  publishes **no output-token limit**.
- models.dev lags new snapshot ids. Its output value can equal the whole context
  window. The server then rejects the request with HTTP 400.

This extension does not use models.dev. It reads `/api/show` and uses a
configured output budget.

## Two modes

| | local | exe |
|---|---|---|
| Where | any machine | an exe.dev VM (`/exe.dev`) |
| Route | Ollama Cloud directly | the exe.dev LLM gateway |
| Provider id | `ollama-cloud` | `exe-dev-ollama-cloud` |
| What it does | registers the provider | writes `modelOverrides` in `models.json` |
| Auth | `$OLLAMA_CLOUD_API_KEY` | the gateway route |

`mode: "auto"` picks exe on a VM and local elsewhere.

## What it fills

| field | source |
|---|---|
| `contextWindow` | `/api/show` `model_info.<arch>.context_length` |
| `maxTokens` | config `defaultMaxTokens`, or `modelMaxTokens[id]` |
| `reasoning` | `/api/show` `capabilities` contains `thinking` |
| `thinkingLevelMap` | `/api/show` `thinking.values` |
| `input` | `/api/show` `capabilities` contains `vision` |
| `cost` | zero |

The output budget is a request budget, not a model fact. An overestimate is a
hard HTTP 400. An underestimate only shortens an answer. The default is 32768.

Effort levels are read per model, never hardcoded:

| model | `thinking.values` | enabled levels |
|---|---|---|
| `deepseek-v4.1-flash` | `false, low, high, max` | off, low, high, max |
| `beam` | `low, medium, high, xhigh, max` | low, medium, high, xhigh, max |
| `gemma4:31b` | `false, true` | off, high |
| `clef:27b` | none | none |

## Install

On a Mac or Linux machine:

```bash
pi install /path/to/pi-mydnicq-ollama-cloud
```

On an exe.dev VM:

```bash
pi install git:github.com/mydnicq/pi-mydnicq-ollama-cloud
```

Then restart Pi, or run `/reload`. In local mode the provider is registered at
startup. In exe mode run `/model` after the first sync.

The extension never reads, writes or logs the API key. It references the key as
`$OLLAMA_CLOUD_API_KEY` and lets Pi resolve it from `auth.json` or the
environment.

## Commands

| command | effect |
|---|---|
| `/ollama-models` | sync now |
| `/ollama-models status` | show mode, provider and cache state |
| `/ollama-models sync --force` | ignore every cache |

## Config

`~/.pi/agent/ollama-cloud.json`

| key | default |
|---|---|
| `mode` | `"auto"` |
| `startupSync` | `true` |
| `syncDeadlineMs` | `20000` |
| `localProviderId` | `"ollama-cloud"` |
| `upstreamProvider` | `"ollama-cloud"` |
| `providerIdPrefix` | `"exe-dev-"` |
| `ollamaBaseUrl` | `"https://ollama.com"` |
| `defaultMaxTokens` | `32768` |
| `modelMaxTokens` | `{}` |
| `syncInput` | `true` |
| `preserveUserThinkingLevelMap` | `true` |
| `ollamaIdsCacheTtlMs` | `3600000` |
| `ollamaShowCacheTtlMs` | `86400000` |
| `gatewayCatalogCacheTtlMs` | `3600000` |

Use `modelMaxTokens` to raise one model above the default:

```json
{ "modelMaxTokens": { "deepseek-v4.1-flash:1214": 65536 } }
```

## Caches

Stored under `~/.pi/agent/cache/ollama-cloud/`.

| cache | contents | TTL |
|---|---|---|
| `ollama-ids` | served model ids | 1 hour |
| `ollama-show` | context, capabilities, efforts | 1 day |
| `gateway-catalog` | exe.dev routes (exe mode) | 1 hour |

A new model id is a cache miss, so it is fetched on the next start or sync.

## Notes

- In exe mode the extension registers no provider. The exe.dev extension owns
  the route; this one only writes overrides for the ids and the `id@integration`
  alias.
- Existing user fields in a `modelOverrides` entry survive a sync.
- `/api/show` is public for Ollama Cloud names, so metadata does not need a key.
- Run `npm test` for the test suite (32 tests).
