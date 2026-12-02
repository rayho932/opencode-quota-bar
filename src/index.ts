import type { Plugin } from "@opencode/plugin"
import { fetchAntigravityQuota, isAntigravityPollDue } from "./providers/antigravity.ts"
import {
  fetchCustomProviderQuota,
  fetchDeepSeekQuota,
  fetchMoonshotQuota,
  fetchOpenRouterQuota,
  fetchSiliconFlowQuota,
} from "./providers/http-balance.ts"
import { PassiveQuotaObserver, type PersistedFreeStats } from "./providers/passive-observer.ts"
import { QuotaRpc } from "./rpc.ts"
import { QuotaService } from "./service.ts"
import {
  formatSnapshotMarkdown,
  type CustomProviderConfig,
  type DisplayPreferences,
  type ProviderQuota,
  type QuotaSnapshot,
} from "./types.ts"

const FREE_STATS_KEY = "opencode-quota-free-stats-v2"
const PREFS_STORAGE_KEY = "opencode-quota-prefs-v2"
const CACHE_STORAGE_KEY = "opencode-quota-cache-v2"

type SetupCtx = Plugin.Context

function extractSecret(value: unknown): string | null {
  if (!value || typeof value !== "object") return null
  for (const field of ["key", "access", "token", "apiKey"] as const) {
    if (field in value) {
      const raw = (value as Record<string, unknown>)[field]
      if (typeof raw === "string" && raw.trim()) return raw.trim()
    }
  }
  return null
}

async function resolveSecret(
  ctx: SetupCtx,
  integrationIds: string[],
  envNames: string[],
): Promise<string | null> {
  for (const id of integrationIds) {
    try {
      const active = await ctx.integration.connection.active(id)
      if (active) {
        const resolved = await ctx.integration.connection.resolve(active)
        const secret = extractSecret(resolved)
        if (secret) return secret
      }
    } catch {
      // Try next alias or fallback.
    }
  }

  for (const envName of envNames) {
    const val = process.env[envName]?.trim()
    if (val) return val
  }
  return null
}

function numberOption(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function stringOption(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function stringArrayOption(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const cleaned = value.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
  return cleaned.length > 0 ? cleaned : undefined
}

function customProvidersOption(value: unknown): CustomProviderConfig[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (item): item is CustomProviderConfig =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as CustomProviderConfig).id === "string" &&
      typeof (item as CustomProviderConfig).name === "string" &&
      typeof (item as CustomProviderConfig).url === "string" &&
      typeof (item as CustomProviderConfig).valuePath === "string",
  )
}

function parsePreferences(raw: unknown): DisplayPreferences {
  if (!raw || typeof raw !== "object") {
    return { hiddenProviders: [], pillHiddenProviders: [], pillPinnedProviders: [] }
  }
  const obj = raw as Record<string, unknown>
  return {
    hiddenProviders: Array.isArray(obj.hiddenProviders)
      ? obj.hiddenProviders.filter((x): x is string => typeof x === "string")
      : [],
    pillHiddenProviders: Array.isArray(obj.pillHiddenProviders)
      ? obj.pillHiddenProviders.filter((x): x is string => typeof x === "string")
      : [],
    pillPinnedProviders: Array.isArray(obj.pillPinnedProviders)
      ? obj.pillPinnedProviders.filter((x): x is string => typeof x === "string")
      : [],
  }
}

const plugin: Plugin.Plugin = {
  id: "opencode-quota",
  async setup(ctx) {
    const opts = ctx.options ?? {}
    const refreshIntervalMs = numberOption(opts.refreshIntervalMs, 120_000)
    const antigravityRefreshIntervalMs = numberOption(opts.antigravityRefreshIntervalMs, 15 * 60_000)
    const antigravityAutoRefresh = opts.antigravityAutoRefresh !== false
    const agyPath = stringOption(opts.agyPath)
    const bridgeUsageModulePath = stringOption(opts.bridgeUsageModulePath)
    const deepseekBaseUrl = stringOption(opts.deepseekBaseUrl)
    const openrouterBaseUrl = stringOption(opts.openrouterBaseUrl)
    const siliconflowBaseUrl = stringOption(opts.siliconflowBaseUrl)
    const moonshotBaseUrl = stringOption(opts.moonshotBaseUrl)

    const enabledFilter = stringArrayOption(opts.enabledProviders)
    const disabledSet = new Set(stringArrayOption(opts.disabledProviders) ?? [])
    const pillOverride = stringArrayOption(opts.pillProviders)
    const customProviders = customProvidersOption(opts.customProviders)

    const isProviderAllowed = (id: string): boolean => {
      if (disabledSet.has(id)) return false
      if (enabledFilter && !enabledFilter.includes(id)) return false
      return true
    }

    const [savedFreeRaw, savedPrefsRaw, savedCacheRaw] = await Promise.all([
      Promise.resolve().then(() => ctx.storage.get(FREE_STATS_KEY)).catch(() => undefined),
      Promise.resolve().then(() => ctx.storage.get(PREFS_STORAGE_KEY)).catch(() => undefined),
      Promise.resolve().then(() => ctx.storage.get(CACHE_STORAGE_KEY)).catch(() => undefined),
    ])

    const initialPreferences = parsePreferences(savedPrefsRaw)
    if (pillOverride) {
      // Keep preferences compatible while honoring explicit pillProviders from config on first load if empty.
      initialPreferences.pillHiddenProviders = initialPreferences.pillHiddenProviders.filter(
        (id) => !pillOverride.includes(id),
      )
    }

    const initialCachedProviders = Array.isArray(savedCacheRaw)
      ? (savedCacheRaw as ProviderQuota[]).filter((p) => p && typeof p.id === "string" && isProviderAllowed(p.id))
      : []

    // Antigravity reads quota by spawning the official agy CLI, so keep the last
    // result and refresh it on a slow cadence instead of every poll tick.
    let lastAntigravityQuota: ProviderQuota | null =
      initialCachedProviders.find((p) => p.id === "antigravity") ?? null
    let lastAntigravityFetchAt = 0
    let forceAntigravityRefresh = false

    const observer = new PassiveQuotaObserver({
      initialFree:
        savedFreeRaw && typeof savedFreeRaw === "object"
          ? (savedFreeRaw as Partial<PersistedFreeStats>)
          : null,
      saveFree: (stats) => {
        void ctx.storage.set(FREE_STATS_KEY, stats).catch(() => {})
      },
    })

    const syncFreeModelList = async () => {
      try {
        const res = await ctx.model.list()
        const freeIds = res.data
          .filter((m) => {
            if (m.providerID !== "opencode") return false
            const zeroCost =
              Array.isArray(m.cost) && m.cost.length > 0 && m.cost.every((c) => c.input === 0 && c.output === 0)
            return zeroCost || /free/i.test(m.id) || m.id === "big-pickle"
          })
          .map((m) => m.id)
        observer.setFreeModels(freeIds)
      } catch {
        // Keep previously discovered model set.
      }
    }

    const getPassiveProviders = (): ProviderQuota[] => {
      const list: ProviderQuota[] = []
      if (isProviderAllowed("opencode-free")) {
        list.push(observer.getFreeProviderQuota())
      }
      for (const rl of observer.getRateLimitProviderQuotas()) {
        if (isProviderAllowed(rl.id)) list.push(rl)
      }
      return list
    }

    const fetchActiveProviders = async (): Promise<ProviderQuota[]> => {
      await syncFreeModelList()
      const tasks: Array<Promise<ProviderQuota>> = []

      if (isProviderAllowed("antigravity")) {
        const due = isAntigravityPollDue({
          lastFetchedAt: lastAntigravityFetchAt,
          now: Date.now(),
          intervalMs: antigravityRefreshIntervalMs,
          autoRefresh: antigravityAutoRefresh,
          force: forceAntigravityRefresh,
        })
        if (due) {
          tasks.push(
            fetchAntigravityQuota({ agyPath, bridgeUsageModulePath }).then((quota) => {
              forceAntigravityRefresh = false
              // Failed probes keep the previous successful snapshot.
              if (quota.status === "ok") {
                lastAntigravityQuota = quota
                lastAntigravityFetchAt = Date.now()
              }
              return quota
            }),
          )
        } else if (lastAntigravityQuota) {
          tasks.push(Promise.resolve({ ...lastAntigravityQuota, stale: true }))
        }
      }
      if (isProviderAllowed("deepseek")) {
        tasks.push(
          resolveSecret(ctx, ["deepseek"], ["DEEPSEEK_API_KEY"]).then((apiKey) =>
            fetchDeepSeekQuota({ apiKey, baseUrl: deepseekBaseUrl }),
          ),
        )
      }
      if (isProviderAllowed("openrouter")) {
        tasks.push(
          resolveSecret(ctx, ["openrouter"], ["OPENROUTER_API_KEY"]).then((apiKey) =>
            fetchOpenRouterQuota({ apiKey, baseUrl: openrouterBaseUrl }),
          ),
        )
      }
      if (isProviderAllowed("siliconflow")) {
        tasks.push(
          resolveSecret(ctx, ["siliconflow", "siliconcloud"], ["SILICONFLOW_API_KEY"]).then((apiKey) =>
            fetchSiliconFlowQuota({ apiKey, baseUrl: siliconflowBaseUrl }),
          ),
        )
      }
      if (isProviderAllowed("moonshot")) {
        tasks.push(
          resolveSecret(ctx, ["moonshot", "moonshotai", "kimi"], ["MOONSHOT_API_KEY"]).then((apiKey) =>
            fetchMoonshotQuota({ apiKey, baseUrl: moonshotBaseUrl }),
          ),
        )
      }

      for (const cfg of customProviders) {
        const customId = `custom:${cfg.id}`
        if (!isProviderAllowed(customId)) continue
        tasks.push(
          resolveSecret(
            ctx,
            cfg.connectionId ? [cfg.connectionId] : [],
            cfg.apiKeyEnv ? [cfg.apiKeyEnv] : [],
          ).then((apiKey) => fetchCustomProviderQuota(cfg, apiKey)),
        )
      }

      const settled = await Promise.all(tasks)
      if (pillOverride) {
        const allowed = new Set(pillOverride)
        return settled.map((p) => ({ ...p, autoShowInPill: allowed.has(p.id) }))
      }
      return settled
    }

    let emitUpdated: ((snapshot: QuotaSnapshot) => Promise<void>) | null = null

    const service = new QuotaService({
      refreshIntervalMs,
      fetchActiveProviders,
      getPassiveProviders,
      initialPreferences,
      initialCachedProviders,
      onUpdate: (snapshot) => {
        if (emitUpdated) {
          void emitUpdated(snapshot).catch(() => {})
        }
      },
      onSavePreferences: (prefs) => {
        void ctx.storage
          .set(PREFS_STORAGE_KEY, {
            hiddenProviders: [...prefs.hiddenProviders],
            pillHiddenProviders: [...prefs.pillHiddenProviders],
            pillPinnedProviders: [...(prefs.pillPinnedProviders ?? [])],
          })
          .catch(() => {})
      },
      onSaveCache: (providers) => {
        void ctx.storage.set(CACHE_STORAGE_KEY, JSON.parse(JSON.stringify(providers))).catch(() => {})
      },
    })

    const rpcRegistration = await ctx.rpc.register(QuotaRpc, {
      getSnapshot: async () => {
        const snap = service.getSnapshot()
        if (!snap.updatedAt && !snap.refreshing) {
          void service.refresh()
        }
        return snap
      },
      refresh: async () => {
        forceAntigravityRefresh = true
        return service.refresh()
      },
      setPreferences: async (input) => service.setPreferences(parsePreferences(input)),
    })
    emitUpdated = (snapshot) =>
      rpcRegistration.events.emit("updated", snapshot as unknown as Readonly<Record<string, unknown>>)

    const httpHookRegistration = await ctx.session.hook("http.response", (event) => {
      const changed = observer.recordHttpResponse(
        event.model.providerID,
        event.model.id,
        event.response.status,
        event.response.headers,
      )
      if (changed) {
        service.syncPassiveProviders()
      }
    })

    const toolRegistration = await ctx.tool.transform((editor) => {
      editor.add({
        name: "quota_status",
        description:
          "Check real-time remaining API quota across configured providers (DeepSeek, Antigravity, OpenRouter, SiliconFlow, Moonshot, OpenCode free models, passive rate limits, and custom endpoints).",
        input: {
          type: "object",
          properties: {
            refresh: {
              type: "boolean",
              description: "Set true to force a fresh live query instead of using the latest cached snapshot.",
            },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const force = Boolean((input as { refresh?: boolean } | null)?.refresh)
          if (force) forceAntigravityRefresh = true
          const snap = force || !service.getSnapshot().updatedAt ? await service.refresh() : service.getSnapshot()
          return {
            content: formatSnapshotMarkdown(snap),
            metadata: {
              updatedAt: snap.updatedAt,
              activeProviders: snap.providers.filter((p) => p.status === "ok" || p.status === "rate_limited").map((p) => p.id),
            },
          }
        },
      })
    })

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          const type = String(event.type ?? "")
          if (
            type === "session.status" ||
            type === "session.idle" ||
            type === "session.execution.succeeded" ||
            type === "message.updated"
          ) {
            service.scheduleRefresh()
          }
        }
      } catch {
        // Subscription ended on unload.
      }
    })()

    service.start()

    return async () => {
      controller.abort()
      service.dispose()
      await Promise.allSettled([
        rpcRegistration.dispose(),
        httpHookRegistration.dispose(),
        toolRegistration.dispose(),
      ])
    }
  },
}

export default plugin
