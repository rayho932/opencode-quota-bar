import {
  emptySnapshot,
  type DisplayPreferences,
  type ProviderQuota,
  type QuotaSnapshot,
} from "./types.ts"

export interface QuotaServiceOptions {
  fetchActiveProviders: () => Promise<ProviderQuota[]>
  getPassiveProviders: () => ProviderQuota[]
  initialPreferences?: DisplayPreferences
  initialCachedProviders?: ProviderQuota[]
  refreshIntervalMs?: number
  minAutoRefreshGapMs?: number
  debounceMs?: number
  onUpdate?: (snapshot: QuotaSnapshot) => void | Promise<void>
  onSavePreferences?: (prefs: DisplayPreferences) => void | Promise<void>
  onSaveCache?: (providers: ProviderQuota[]) => void | Promise<void>
}

export class QuotaService {
  private snapshot: QuotaSnapshot
  private activeProviders: ProviderQuota[] = []
  private passiveProviders: ProviderQuota[] = []
  private lastGood = new Map<string, ProviderQuota>()
  private missCounts = new Map<string, number>()

  private inflight: Promise<QuotaSnapshot> | null = null
  private lastCompletedAt = 0
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private warmupTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  private readonly fetchActiveProviders: () => Promise<ProviderQuota[]>
  private readonly getPassiveProviders: () => ProviderQuota[]
  private readonly refreshIntervalMs: number
  private readonly minAutoRefreshGapMs: number
  private readonly debounceMs: number
  private readonly onUpdate?: (snapshot: QuotaSnapshot) => void | Promise<void>
  private readonly onSavePreferences?: (prefs: DisplayPreferences) => void | Promise<void>
  private readonly onSaveCache?: (providers: ProviderQuota[]) => void | Promise<void>

  constructor(options: QuotaServiceOptions) {
    this.fetchActiveProviders = options.fetchActiveProviders
    this.getPassiveProviders = options.getPassiveProviders
    this.refreshIntervalMs = Math.max(15_000, options.refreshIntervalMs ?? 120_000)
    this.minAutoRefreshGapMs = Math.max(5_000, options.minAutoRefreshGapMs ?? 20_000)
    this.debounceMs = Math.max(500, options.debounceMs ?? 4_000)
    this.onUpdate = options.onUpdate
    this.onSavePreferences = options.onSavePreferences
    this.onSaveCache = options.onSaveCache

    this.snapshot = emptySnapshot(options.initialPreferences)
    if (Array.isArray(options.initialCachedProviders) && options.initialCachedProviders.length > 0) {
      for (const p of options.initialCachedProviders) {
        if (p && p.status === "ok") {
          const cached = { ...p, stale: true }
          this.lastGood.set(p.id, cached)
          this.activeProviders.push(cached)
        }
      }
      this.rebuildProviders()
    }
  }

  getSnapshot(): QuotaSnapshot {
    return structuredClone(this.snapshot)
  }

  setPreferences(next: DisplayPreferences): QuotaSnapshot {
    const clean: DisplayPreferences = {
      hiddenProviders: Array.from(new Set(next.hiddenProviders.filter((x) => typeof x === "string" && x))),
      pillHiddenProviders: Array.from(new Set(next.pillHiddenProviders.filter((x) => typeof x === "string" && x))),
      pillPinnedProviders: Array.from(
        new Set((next.pillPinnedProviders ?? []).filter((x) => typeof x === "string" && x)),
      ),
    }
    this.snapshot = {
      ...this.snapshot,
      preferences: clean,
    }
    this.safeCall(this.onSavePreferences, clean)
    this.emit()
    return this.getSnapshot()
  }

  syncPassiveProviders(): void {
    if (this.disposed) return
    this.passiveProviders = this.getPassiveProviders()
    this.rebuildProviders()
    this.emit()
  }

  start(): void {
    if (this.disposed) return
    void this.refresh()

    // Warmup refresh 3s after boot in case OpenCode finishes hydrating connections asynchronously.
    if (!this.warmupTimer) {
      this.warmupTimer = setTimeout(() => {
        this.warmupTimer = null
        if (!this.disposed) void this.refresh()
      }, 3_000)
      this.warmupTimer.unref?.()
    }

    if (!this.intervalTimer) {
      this.intervalTimer = setInterval(() => {
        if (!this.disposed) void this.refresh()
      }, this.refreshIntervalMs)
      this.intervalTimer.unref?.()
    }
  }

  scheduleRefresh(): void {
    if (this.disposed) return
    const elapsed = Date.now() - this.lastCompletedAt
    if (elapsed < this.minAutoRefreshGapMs) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (!this.disposed) void this.refresh()
    }, this.debounceMs)
    this.debounceTimer.unref?.()
  }

  async refresh(): Promise<QuotaSnapshot> {
    if (this.inflight) return this.inflight

    this.snapshot = { ...this.snapshot, refreshing: true }
    this.emit()

    const job = (async () => {
      try {
        const fetched = await this.fetchActiveProviders().catch(() => [] as ProviderQuota[])
        let needsFastRetry = false

        const reconciled: ProviderQuota[] = []
        for (const next of fetched) {
          if (next.status === "ok") {
            const fresh = { ...next, stale: false }
            this.lastGood.set(next.id, fresh)
            this.missCounts.set(next.id, 0)
            reconciled.push(fresh)
            continue
          }

          // Protect against transient connection hydration blips or brief network hiccups.
          const prevGood = this.lastGood.get(next.id)
          const misses = (this.missCounts.get(next.id) ?? 0) + 1
          this.missCounts.set(next.id, misses)

          if (prevGood && misses <= 2) {
            reconciled.push({ ...prevGood, stale: true })
            needsFastRetry = true
          } else {
            reconciled.push(next)
          }
        }

        this.activeProviders = reconciled
        this.passiveProviders = this.getPassiveProviders()
        this.lastCompletedAt = Date.now()
        this.rebuildProviders()
        this.snapshot = {
          ...this.snapshot,
          updatedAt: new Date(this.lastCompletedAt).toISOString(),
          refreshing: false,
        }

        const okActive = reconciled.filter((p) => p.status === "ok" && !p.stale)
        if (okActive.length > 0) {
          this.safeCall(this.onSaveCache, okActive)
        }

        if (needsFastRetry && !this.retryTimer && !this.disposed) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null
            if (!this.disposed) void this.refresh()
          }, 3_500)
          this.retryTimer.unref?.()
        }

        this.emit()
        return this.getSnapshot()
      } finally {
        this.inflight = null
      }
    })()

    this.inflight = job
    return job
  }

  dispose(): void {
    this.disposed = true
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    if (this.warmupTimer) clearTimeout(this.warmupTimer)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.intervalTimer = null
    this.warmupTimer = null
    this.retryTimer = null
    this.debounceTimer = null
  }

  private rebuildProviders(): void {
    const merged: ProviderQuota[] = []
    const seen = new Set<string>()
    for (const p of [...this.activeProviders, ...this.passiveProviders]) {
      if (seen.has(p.id)) continue
      seen.add(p.id)
      merged.push(p)
    }
    this.snapshot = {
      ...this.snapshot,
      providers: merged,
    }
  }

  private emit(): void {
    if (!this.onUpdate || this.disposed) return
    this.safeCall(this.onUpdate, this.getSnapshot())
  }

  private safeCall<T>(fn: ((arg: T) => void | Promise<void>) | undefined, arg: T): void {
    if (!fn) return
    try {
      const res = fn(arg)
      if (res && typeof (res as Promise<void>).catch === "function") {
        void (res as Promise<void>).catch(() => {})
      }
    } catch {
      // Never let subscriber/storage failures interrupt refresh loop.
    }
  }
}
