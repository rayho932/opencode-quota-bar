import {
  emptySnapshot,
  type AntigravityQuota,
  type DeepSeekQuota,
  type OpenCodeFreeQuota,
  type QuotaSnapshot,
} from "./types.ts"

export interface QuotaServiceOptions {
  fetchDeepSeek: () => Promise<DeepSeekQuota>
  fetchAntigravity: () => Promise<AntigravityQuota>
  fetchOpenCodeFree?: () => Promise<OpenCodeFreeQuota> | OpenCodeFreeQuota
  refreshIntervalMs?: number
  minAutoRefreshGapMs?: number
  debounceMs?: number
  onUpdate?: (snapshot: QuotaSnapshot) => void | Promise<void>
}

export class QuotaService {
  private snapshot: QuotaSnapshot = emptySnapshot()
  private inflight: Promise<QuotaSnapshot> | null = null
  private lastCompletedAt = 0
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  private readonly fetchDeepSeek: () => Promise<DeepSeekQuota>
  private readonly fetchAntigravity: () => Promise<AntigravityQuota>
  private readonly fetchOpenCodeFree?: () => Promise<OpenCodeFreeQuota> | OpenCodeFreeQuota
  private readonly refreshIntervalMs: number
  private readonly minAutoRefreshGapMs: number
  private readonly debounceMs: number
  private readonly onUpdate?: (snapshot: QuotaSnapshot) => void | Promise<void>

  constructor(options: QuotaServiceOptions) {
    this.fetchDeepSeek = options.fetchDeepSeek
    this.fetchAntigravity = options.fetchAntigravity
    this.fetchOpenCodeFree = options.fetchOpenCodeFree
    this.refreshIntervalMs = Math.max(15_000, options.refreshIntervalMs ?? 120_000)
    this.minAutoRefreshGapMs = Math.max(5_000, options.minAutoRefreshGapMs ?? 20_000)
    this.debounceMs = Math.max(500, options.debounceMs ?? 4_000)
    this.onUpdate = options.onUpdate
  }

  getSnapshot(): QuotaSnapshot {
    return structuredClone(this.snapshot)
  }

  updateOpenCodeFree(opencodeFree: OpenCodeFreeQuota): void {
    if (this.disposed) return
    this.snapshot = {
      ...this.snapshot,
      opencodeFree,
    }
    this.emit()
  }

  start(): void {
    if (this.disposed) return
    void this.refresh()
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
        const [deepseek, antigravity, opencodeFree] = await Promise.all([
          this.fetchDeepSeek().catch(
            (err): DeepSeekQuota => ({
              status: "error",
              isAvailable: false,
              balances: [],
              summary: "",
              error: err instanceof Error ? err.message : "DeepSeek 查询异常",
            }),
          ),
          this.fetchAntigravity().catch(
            (err): AntigravityQuota => ({
              status: "error",
              windows: [],
              lowestRemainingPct: null,
              summary: "",
              error: err instanceof Error ? err.message : "Antigravity 查询异常",
            }),
          ),
          Promise.resolve()
            .then(() => (this.fetchOpenCodeFree ? this.fetchOpenCodeFree() : this.snapshot.opencodeFree))
            .catch(() => this.snapshot.opencodeFree),
        ])

        this.lastCompletedAt = Date.now()
        this.snapshot = {
          updatedAt: new Date(this.lastCompletedAt).toISOString(),
          refreshing: false,
          deepseek,
          antigravity,
          opencodeFree,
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
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer)
      this.intervalTimer = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private emit(): void {
    if (!this.onUpdate || this.disposed) return
    try {
      const result = this.onUpdate(this.getSnapshot())
      if (result && typeof (result as Promise<void>).catch === "function") {
        void (result as Promise<void>).catch(() => {})
      }
    } catch {
      // Ignore subscriber errors to keep refresh loop healthy.
    }
  }
}
