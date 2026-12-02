# opencode-quota

[English](./README.md) | [简体中文](./README.zh-CN.md)

A real-time API remaining quota & balance monitor plugin built natively for **OpenCode Desktop v2** (`@opencode/plugin`).

Watch your **DeepSeek** balance, **Antigravity Bridge (`agy`)** quota windows, and **OpenCode built-in free model** rate-limit status right in the OpenCode Desktop composer bar — **0 tokens consumed to view**.

![opencode-quota demo](./demo.png)

---

## Features

- **Zero-Token Live Status Pill (`ComposerPill`)**
  - Always visible above the OpenCode Desktop composer (e.g. `AGY 74% · DS ¥7.00`).
  - Automatic health color coding (`success` / `warning` / `danger`) based on remaining quota & balance.
  - Click to expand all quota windows, reset countdowns, breakdown details, and a one-click **Refresh** action.
- **Multi-Provider Support**
  - **DeepSeek Official Balance**: Queries `GET /user/balance` using OpenCode's native `ctx.integration.connection.resolve("deepseek")` in memory (falls back to `DEEPSEEK_API_KEY`). Shows total, topped-up, and granted balances.
  - **Antigravity Bridge (`agy`)**: Reuses `opencode-antigravity-bridge`'s `usage.mjs` to show remaining percentage and reset countdowns for every active window (e.g. `Gemini · 5 hours`, `Gemini · 7 days`, `Claude & GPT`).
  - **OpenCode Built-in Free Models**: Automatically discovers `$0` models via `ctx.model.list()` and passively observes `ctx.session.hook("http.response")` (zero extra requests) for daily call counts, gateway `x-ratelimit-*` headers, and HTTP `429` `Retry-After` cooldowns.
- **Slash Command & Agent Tool**
  - `/quota` slash command (and command palette entry) to force-refresh with a toast summary.
  - `quota_status` tool so you can also ask the agent in chat (outputs Unicode progress bars such as `█████████░░░ 74%`).
- **Lean & Safe Architecture**
  - Native OpenCode v2 Server + Typed RPC (`./rpc`) + Desktop GUI (`./gui-experimental`).
  - Single-flight request deduplication, periodic refresh (default every 2 min), and debounced post-turn refresh.
  - Never logs, stores, or serializes API keys or OAuth tokens.

---

## Requirements

- **OpenCode Desktop v2** (`>= 2.4.x`)
- **Node.js** `>= 22.6` (for native TypeScript execution / Vite GUI build)
- Optional:
  - DeepSeek connected in OpenCode (or `DEEPSEEK_API_KEY` env var)
  - `agy` CLI + `opencode-antigravity-bridge` for Antigravity quota tracking

---

## Installation

### Option 1: Install Automatically with Your AI Agent (Recommended)

Paste the following prompt directly into OpenCode (or any coding agent):

```text
Install the OpenCode v2 plugin https://github.com/rayho932/opencode-quota:
1. Clone it to ~/.config/opencode/local-plugins/opencode-quota (or my plugins folder).
2. Run `npm install && npm run build` inside the cloned directory.
3. Back up ~/.config/opencode/opencode.json, add the cloned directory's absolute path (using forward slashes) to the `plugins` array, and verify the JSON is valid.
4. Tell me when it's ready so I can run `/reload` in OpenCode.
```

### Option 2: Manual Installation

1. Clone this repository and build the Desktop GUI bundle:

```bash
git clone https://github.com/rayho932/opencode-quota.git
cd opencode-quota
npm install
npm run build
```

2. Register the local plugin directory in your OpenCode config (`~/.config/opencode/opencode.json`):

```json
{
  "plugins": [
    "/path/to/opencode-quota"
  ]
}
```

> On Windows, use forward slashes, e.g. `"C:/Users/<you>/projects/opencode-quota"`.

3. Run `/reload` inside OpenCode (or restart OpenCode Desktop).

---

## Optional Configuration

You can pass plugin options in `opencode.json`:

```json
{
  "plugins": [
    {
      "package": "/path/to/opencode-quota",
      "options": {
        "refreshIntervalMs": 120000,
        "deepseekBaseUrl": "https://api.deepseek.com",
        "agyPath": "",
        "bridgeUsageModulePath": ""
      }
    }
  ]
}
```

| Option | Default | Description |
| :--- | :--- | :--- |
| `refreshIntervalMs` | `120000` | Background polling interval in milliseconds (minimum `15000`). |
| `deepseekBaseUrl` | `https://api.deepseek.com` | Custom DeepSeek API base URL. |
| `agyPath` | Auto-detected | Explicit path to the `agy` binary (`AGY_BIN` env var also supported). |
| `bridgeUsageModulePath` | Auto-detected | Explicit path to `opencode-antigravity-bridge/usage.mjs`. |

---

## Usage

- **Status Bar Pill**: Look directly above the composer input box; click to inspect details or trigger an immediate refresh.
- **Slash Command**: Run `/quota` to force a live refresh.
- **In Chat**: Ask *"How much API quota do I have left?"* — the agent can call `quota_status`.
- **OpenCode Console / Go Billing**: Press OpenCode's built-in `B` shortcut anytime for official Console balance & Go limits.

---

## Development

```bash
npm run typecheck   # TypeScript type check
npm run build       # Build dist/gui-experimental.cjs via Vite + SolidJS
npm test            # Run unit tests (node:test)
```

### Project Structure

```text
src/
├── index.ts                 # OpenCode v2 Server plugin (RPC, hooks, tool)
├── gui.tsx                  # OpenCode Desktop v2 GUI plugin (ComposerPill, /quota)
├── rpc.ts                   # Typed RPC contract shared by Server & GUI
├── service.ts               # Single-flight cache & debounced refresh scheduler
├── types.ts                 # Shared snapshot types, pill summary & Markdown formatter
└── providers/
    ├── deepseek.ts          # DeepSeek /user/balance fetcher
    ├── antigravity.ts       # Antigravity (agy) window quota fetcher
    └── opencode-free.ts     # Passive OpenCode free model tracker (429 / headers / daily count)
```

---

## Notes

- `./gui-experimental` uses OpenCode v2's experimental Desktop GUI plugin API. After major OpenCode upgrades, re-run `npm run build` if needed.

## License

[MIT](./LICENSE)
