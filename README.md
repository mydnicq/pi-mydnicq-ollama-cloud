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
| Provider id | `ollama-cloud` | `ollama-cloud-gateway` (native ids) + overrides for `exe-dev-ollama-cloud` |
| What it does | registers the provider | registers the native-id gateway provider and writes `modelOverrides` in `models.json` |
| Auth | `$OLLAMA_CLOUD_API_KEY` | the gateway route (dummy key `exe`) |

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

## Footer

The extension replaces Pi's built-in footer with one that always shows the
provider, model and thinking effort on one line, for example
`(pi-mydnicq-ollama-cloud) deepseek-v4.1-flash:1214 • max`. It keeps the working
directory, git branch, token/cost/context stats and other extension statuses.
Pi's built-in footer omits the provider when only one provider is available.

One label covers every id this package owns, because the ids differ by
environment: `ollama-cloud` locally, `ollama-cloud-gateway` and
`exe-dev-ollama-cloud` on exe.dev. Set `providerLabel` in `ollama-cloud.json` to
change it. Every other provider id stays raw.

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
startup. In exe mode the native-id provider `ollama-cloud-gateway` is registered
at startup; run `/model` and select a model from it.

### Why the native-id provider exists

The exe.dev extension registers `exe-dev-ollama-cloud` with ids such as
`deepseek-v4.1-flash:1214@llm`. Normal chat requests rewrite that alias to the
native id in the `before_provider_request` hook, but compaction and branch
summaries do not run that hook. They send the `@llm` id to the gateway, which
rejects it with HTTP 404 and compaction fails. `ollama-cloud-gateway` uses the
native ids (`deepseek-v4.1-flash:1214`) directly on the same route, so chat and
summaries both work. Overrides for `exe-dev-ollama-cloud` are still written so
the exe-dev provider keeps correct metadata.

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
| `gatewayProviderId` | `"ollama-cloud-gateway"` |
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

- In exe mode the extension writes overrides for `exe-dev-ollama-cloud` and its
  `id@integration` aliases, and registers `ollama-cloud-gateway` with native ids
  on the gateway route. Select the native-id provider in `/model` for sessions
  that need compaction.
- The `ollama-cloud-gateway` provider uses the dummy API key `exe`, not
  `integration`: the exe.dev extension unregisters providers whose key is
  `integration` or `gateway` during its session-start reconcile.
- Existing user fields in a `modelOverrides` entry survive a sync.
- `/api/show` is public for Ollama Cloud names, so metadata does not need a key.
- Run `npm test` for the test suite (37 tests).
