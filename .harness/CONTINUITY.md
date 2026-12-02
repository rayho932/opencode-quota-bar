# CONTINUITY.md — opencode-quota

## Goal
Build and register an OpenCode Desktop v2 plugin (`opencode-quota`) displaying real-time remaining API quota for **DeepSeek** (official `/user/balance`) and **Antigravity Bridge** (`agy -p /usage` remaining % & reset countdowns) directly in the OpenCode Desktop composer bar (`ComposerPill`) plus `/quota` slash command and `quota_status` tool.

## Current State
- Implemented complete Server + RPC + Desktop GUI plugin under `C:\Users\Ray\projects\opencode-quota`.
- Built `dist/gui-experimental.cjs` with `@opencode/plugin/gui/vite` (`7.39 kB`).
- Passed all mechanical checks (`.\scripts\verify.ps1`: secret guard + `tsc --noEmit` + Vite build + 6/6 unit tests).
- Backed up `C:\Users\Ray\.config\opencode\opencode.json` (`opencode.json.bak-20261203`) and registered `"C:/Users/Ray/projects/opencode-quota"`.
- Hot-reloaded live inside OpenCode Desktop v2.4.3 and verified end-to-end via `quota_status`.

## Key Decisions
- Resolve DeepSeek API key in-memory via `ctx.integration.connection.active/resolve` (fallback `DEEPSEEK_API_KEY`); zero secrets persisted or logged.
- Fetch Antigravity remaining quota via `opencode-antigravity-bridge/usage.mjs` (`agy -p /usage --output-format json`); `~/.gemini/antigravity/` untouched.
- Sync Desktop GUI via `QuotaRpc` push events + startup retry + periodic/post-turn debounced refresh.

## Next Steps
- Optional future iterations: add more providers (OpenRouter, SiliconFlow, OpenCode Console usage) or configurable low-quota alert thresholds via plugin `options`.

## Risks / Open Questions
- `./gui-experimental` is an experimental OpenCode v2 Desktop API; rebuild (`npm run build`) and re-verify when upgrading OpenCode Desktop major/minor versions.
