# opencode-quota-bar

[English](./README.md) | [简体中文](./README.zh-CN.md)

Real-time API remaining quota & balance status pill for **OpenCode Desktop v2** — **0 tokens to view**.

![opencode-quota-bar demo](./demo.png)

## What It Does

- **Always-visible status pill** above the composer (`AGY 74% · DS ¥7.00 · OR $12.50`) with green / yellow / red health states.
- **Auto-adapts to your providers** (unconfigured ones stay hidden): **DeepSeek**, **OpenRouter**, **SiliconFlow**, **Moonshot (Kimi)**, **Antigravity (`agy`)**, **OpenCode free models**, passive rate-limit headers from any provider (OpenAI / Anthropic / Groq / etc.), plus **any custom HTTP balance API**.
- **Toggle display in UI**: click **Customize Display** in the pill to show/hide any provider, or run `/quota` to force refresh.

## Antigravity polling (safe default)

Antigravity quota is read through the official CLI (`agy -p "/usage" --output-format json`), not an HTTP endpoint and not a bridge. To avoid looking like an automated loop, it refreshes on a slow cadence and reuses the last snapshot in between:

- `antigravityRefreshIntervalMs` — default `1800000` (30 min), minimum `60000`
- `antigravityAutoRefresh: false` — disable background refreshes entirely; only `/quota` and `quota_status({ refresh: true })` will spawn `agy`

```json
{
  "plugins": [
    {
      "package": "github:rayho932/opencode-quota-bar#main",
      "options": { "antigravityRefreshIntervalMs": 1800000 }
    }
  ]
}
```

Other providers (DeepSeek, OpenRouter, etc.) keep the normal `refreshIntervalMs` cadence.

## Install

### CLI (Recommended)

```sh
opencode plugin add github:rayho932/opencode-quota-bar#main
```

### Or Paste to OpenCode

```text
Install github:rayho932/opencode-quota-bar#main via `opencode plugin add github:rayho932/opencode-quota-bar#main`, then remind me to run `/reload`.
```

### Or Manual (`~/.config/opencode/opencode.json`)

```json
{
  "plugins": ["github:rayho932/opencode-quota-bar#main"]
}
```

Then run `/reload` in OpenCode.

<details>
<summary>Optional: Add custom relay / balance API</summary>

```json
{
  "plugins": [
    {
      "package": "github:rayho932/opencode-quota-bar#main",
      "options": {
        "refreshIntervalMs": 120000,
        "customProviders": [
          {
            "id": "my-relay",
            "name": "My Relay",
            "shortName": "Relay",
            "url": "https://api.example.com/v1/dashboard/billing/credit_grants",
            "apiKeyEnv": "MY_RELAY_API_KEY",
            "valuePath": "total_available",
            "prefix": "$"
          }
        ]
      }
    }
  ]
}
```

</details>
