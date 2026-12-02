# @rayho932/opencode-quota

[English](./README.md) | [简体中文](./README.zh-CN.md)

A real-time API remaining quota & balance status pill plugin built natively for **OpenCode Desktop v2** (`@opencode/plugin`).

Automatically adapts to whatever providers you use (**DeepSeek**, **OpenRouter**, **SiliconFlow**, **Moonshot / Kimi**, **Antigravity (`agy`)**, **OpenCode built-in free models**, **universal passive rate limits** for OpenAI/Anthropic/Groq/etc., plus **any custom HTTP balance API**) — displayed right in the OpenCode Desktop composer bar with **0 tokens consumed to view**.

![opencode-quota demo](./demo.png)

---

## Features

- **Zero-Token Live Status Pill (`ComposerPill`)**
  - Always visible above the OpenCode Desktop composer (e.g. `AGY 74% · DS ¥7.00 · OR $12.50`).
  - Automatic health color coding (`success` / `warning` / `danger`).
  - **Self-Selectable Display**: Click **Customize Display** right inside the pill to toggle any provider between **Pill + Dropdown**, **Dropdown Only**, or **Hidden** (persisted automatically).
- **Auto-Adapting Providers (Zero Clutter)**
  - Unconfigured providers stay hidden automatically — only what you actually use appears.
  - **Built-in Balance APIs**: DeepSeek, OpenRouter, SiliconFlow, Moonshot / Kimi (credentials resolved in-memory via OpenCode's native `ctx.integration.connection.resolve` or env vars).
  - **Antigravity Bridge (`agy`)**: Shows remaining percentage & reset countdowns across all quota windows.
  - **OpenCode Built-in Free Models**: Tracks daily calls, rate-limit headers, and HTTP `429` cooldowns with zero extra requests.
  - **Universal Passive Rate-Limit Observer**: Automatically captures `x-ratelimit-*`, `anthropic-ratelimit-*`, and HTTP `429 Retry-After` headers from **any** provider you call (OpenAI, Anthropic, Groq, Google, relays, etc.).
  - **Custom HTTP Balance Endpoints**: Add any relay / NewAPI / self-hosted balance API with a few lines in `opencode.json`.
- **Resilient & Safe**
  - Auto-reconnects seamlessly after server reloads, caches last-known good values across brief network blips, and never logs or persists API keys.
  - Includes `/quota` slash command and `quota_status` agent tool (with Unicode progress bars).

---

## Installation

### Option 1: One-Command CLI Install (Fastest)

```sh
opencode plugin add github:rayho932/opencode-quota#main
```

*(Pre-built `dist/gui-experimental.cjs` is included in the repository so it works out of the box.)*

### Option 2: Let Your AI Agent Install It

Paste this prompt directly into OpenCode (or any coding agent):

```text
Install the OpenCode v2 plugin https://github.com/rayho932/opencode-quota:
1. Run `opencode plugin add github:rayho932/opencode-quota#main` (or clone it locally, run `npm install && npm run build`, and add its absolute forward-slash path to `plugins` in ~/.config/opencode/opencode.json after backing up the config).
2. Remind me to run `/reload` in OpenCode.
```

### Option 3: Manual Local Install

```bash
git clone https://github.com/rayho932/opencode-quota.git
cd opencode-quota
npm install
npm run build
```

Add the directory to `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    "/path/to/opencode-quota"
  ]
}
```

Then run `/reload` inside OpenCode.

---

## Configuration & Custom APIs

Zero configuration is required for supported built-in providers. To customize visibility or add any custom balance endpoint (e.g. OneAPI / NewAPI / third-party relay), pass `options` in `opencode.json`:

```json
{
  "plugins": [
    {
      "package": "github:rayho932/opencode-quota#main",
      "options": {
        "refreshIntervalMs": 120000,
        "disabledProviders": [],
        "pillProviders": ["antigravity", "deepseek", "openrouter"],
        "customProviders": [
          {
            "id": "my-relay",
            "name": "My Relay",
            "shortName": "Relay",
            "url": "https://api.example.com/v1/dashboard/billing/credit_grants",
            "apiKeyEnv": "MY_RELAY_API_KEY",
            "valuePath": "total_available",
            "prefix": "$",
            "warnBelow": 5,
            "dangerBelow": 1
          }
        ]
      }
    }
  ]
}
```

| Option | Default | Description |
| :--- | :--- | :--- |
| `refreshIntervalMs` | `120000` | Background polling interval in ms (min `15000`). |
| `enabledProviders` | All | Whitelist of provider IDs (e.g. `["deepseek", "openrouter"]`). |
| `disabledProviders` | `[]` | Blacklist of provider IDs to disable. |
| `pillProviders` | Auto | Explicit provider IDs shown in the compact pill label. |
| `customProviders` | `[]` | Array of declarative HTTP balance endpoints (`valuePath` supports dot notation like `data.balance`). |
| `deepseekBaseUrl` / `openrouterBaseUrl` / `siliconflowBaseUrl` / `moonshotBaseUrl` | Official URLs | Override base URL for built-in balance providers. |
| `agyPath` / `bridgeUsageModulePath` | Auto-detected | Explicit paths for Antigravity (`agy`) binary and bridge `usage.mjs`. |

Built-in provider IDs: `antigravity`, `deepseek`, `openrouter`, `siliconflow`, `moonshot`, `opencode-free`, `ratelimit:<providerID>`, `custom:<id>`.

---

## Usage

- **Status Pill**: Always visible above the composer. Click to inspect details, refresh, or click **Customize Display** (`自定义显示项`) to choose which providers appear in the pill/dropdown.
- **Slash Command**: Run `/quota` to force a live refresh.
- **In Chat**: Ask *"How much API quota do I have left?"* (calls `quota_status`).
- **OpenCode Console / Go Billing**: Press OpenCode's built-in `B` shortcut anytime.

---

## Development

```bash
npm run typecheck   # TypeScript type check
npm run build       # Build dist/gui-experimental.cjs
npm test            # Run unit tests
```

## License

[MIT](./LICENSE)
