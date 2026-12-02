import { Plugin } from "@opencode/plugin"
import { fetchAntigravityQuota } from "./providers/antigravity.ts"
import { fetchDeepSeekQuota } from "./providers/deepseek.ts"
import { OpenCodeFreeTracker, type PersistedFreeStats } from "./providers/opencode-free.ts"
import { QuotaRpc } from "./rpc.ts"
import { QuotaService } from "./service.ts"
import { formatSnapshotMarkdown, type QuotaSnapshot } from "./types.ts"

const FREE_STATS_STORAGE_KEY = "opencode-free-stats-v1"

async function resolveDeepSeekApiKey(
  ctx: Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0],
): Promise<string | null> {
  try {
    const connection = await ctx.integration.connection.active("deepseek")
    if (connection) {
      const value = await ctx.integration.connection.resolve(connection)
      if (value && typeof value === "object") {
        if ("key" in value && typeof value.key === "string" && value.key.trim()) {
          return value.key.trim()
        }
        if ("access" in value && typeof value.access === "string" && value.access.trim()) {
          return value.access.trim()
        }
      }
    }
  } catch {
    // Fall back to environment variable when integration lookup is unavailable.
  }

  const envKey = process.env.DEEPSEEK_API_KEY?.trim()
  return envKey || null
}

function numberOption(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function stringOption(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export default Plugin.define({
  id: "opencode-quota",
  async setup(ctx) {
    const opts = ctx.options ?? {}
    const refreshIntervalMs = numberOption(opts.refreshIntervalMs, 120_000)
    const agyPath = stringOption(opts.agyPath)
    const bridgeUsageModulePath = stringOption(opts.bridgeUsageModulePath)
    const deepseekBaseUrl = stringOption(opts.deepseekBaseUrl)

    const savedFreeStats = await Promise.resolve()
      .then(() => ctx.storage.get(FREE_STATS_STORAGE_KEY))
      .catch(() => undefined)

    const freeTracker = new OpenCodeFreeTracker({
      initial: (savedFreeStats && typeof savedFreeStats === "object"
        ? (savedFreeStats as Partial<PersistedFreeStats>)
        : null),
      save: (stats) => {
        void ctx.storage.set(FREE_STATS_STORAGE_KEY, stats).catch(() => {})
      },
    })

    const syncFreeModels = async () => {
      try {
        const res = await ctx.model.list()
        const freeIds = res.data
          .filter((m) => {
            if (m.providerID !== "opencode") return false
            const zeroCost = Array.isArray(m.cost) && m.cost.length > 0 && m.cost.every((c) => c.input === 0 && c.output === 0)
            return zeroCost || /free/i.test(m.id) || m.id === "big-pickle"
          })
          .map((m) => m.id)
        freeTracker.setFreeModels(freeIds)
      } catch {
        // Keep last discovered set when model registry is unavailable.
      }
      return freeTracker.getQuota()
    }

    let emitUpdated: ((snapshot: QuotaSnapshot) => Promise<void>) | null = null

    const service = new QuotaService({
      refreshIntervalMs,
      fetchDeepSeek: async () => {
        const apiKey = await resolveDeepSeekApiKey(ctx)
        return fetchDeepSeekQuota({ apiKey, baseUrl: deepseekBaseUrl })
      },
      fetchAntigravity: async () =>
        fetchAntigravityQuota({
          agyPath,
          bridgeUsageModulePath,
        }),
      fetchOpenCodeFree: syncFreeModels,
      onUpdate: (snapshot) => {
        if (emitUpdated) {
          void emitUpdated(snapshot).catch(() => {})
        }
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
      refresh: async () => service.refresh(),
    })
    emitUpdated = (snapshot) =>
      rpcRegistration.events.emit("updated", snapshot as unknown as Readonly<Record<string, unknown>>)

    const httpHookRegistration = await ctx.session.hook("http.response", (event) => {
      const changed = freeTracker.recordHttpResponse(
        event.model.providerID,
        event.model.id,
        event.response.status,
        event.response.headers,
      )
      if (changed) {
        service.updateOpenCodeFree(freeTracker.getQuota())
      }
    })

    const toolRegistration = await ctx.tool.transform((editor) => {
      editor.add({
        name: "quota_status",
        description:
          "Check real-time remaining API quota for DeepSeek (official balance API), Antigravity Bridge (agy /usage windows), and OpenCode built-in free model status/usage.",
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
          const snap = force || !service.getSnapshot().updatedAt ? await service.refresh() : service.getSnapshot()
          return {
            content: formatSnapshotMarkdown(snap),
            metadata: {
              updatedAt: snap.updatedAt,
              deepseekStatus: snap.deepseek.status,
              antigravityStatus: snap.antigravity.status,
              opencodeFreeStatus: snap.opencodeFree.status,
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
})
