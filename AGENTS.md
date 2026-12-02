# opencode-quota — Project Guide

Real-time API quota monitor plugin for **OpenCode Desktop v2** (`DeepSeek` balance + `Antigravity` remaining quota windows).

## Key Directories
- `src/rpc.ts` — Typed RPC contract (`./rpc`) shared between Server and Desktop GUI.
- `src/index.ts` — OpenCode Server plugin (`.`): resolves credentials in-memory, polls/refreshes quotas, emits RPC events, exposes `quota_status` tool & `/quota` command.
- `src/gui.tsx` — OpenCode Desktop GUI plugin (`./gui-experimental`): live `ComposerPill` status + breakdown dropdown + manual refresh command.
- `src/providers/` — Provider quota fetchers (`http-balance.ts`, `antigravity.ts` + `agy-usage.ts`, `passive-observer.ts`).
- `src/service.ts` — Single-flight cache, debounced auto-refresh, and state publisher.
- `src/types.ts` — Shared snapshot types and display formatters.
- `test/` — Unit tests (`node --experimental-strip-types --test`).
- `scripts/verify.mjs` — Cross-platform mechanical verification gate (secret guard + typecheck + GUI bundle build + tests).

## Commands
- Typecheck: `npm run typecheck`
- Build GUI bundle: `npm run build` (outputs `dist/gui-experimental.cjs`)
- Test: `npm test`
- Full verify (Windows / macOS / Linux): `npm run verify`

## Security Rules
- Never log, store, serialize, or return API keys or OAuth tokens.
- Never read or modify `~/.gemini/antigravity/`.
