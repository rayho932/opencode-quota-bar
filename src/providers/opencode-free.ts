import type { OpenCodeFreeQuota } from "../types.ts"

export type PersistedFreeStats = {
  date: string
  requestsToday: number
  lastModel: string | null
  rateLimitedUntil: string | null
  remainingHeader: number | null
  limitHeader: number | null
}

export function localDateKey(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function parseRetryAfterMs(value: string | null, nowMs = Date.now()): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const seconds = Number(trimmed)
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000)
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs) && dateMs > nowMs) {
    return dateMs - nowMs
  }
  return null
}

function readIntHeader(headers: Headers, names: string[]): number | null {
  for (const name of names) {
    const raw = headers.get(name)
    if (raw == null || !raw.trim()) continue
    const n = Number(raw.trim())
    if (Number.isFinite(n) && n >= 0) return Math.round(n)
  }
  return null
}

export class OpenCodeFreeTracker {
  private stats: PersistedFreeStats
  private freeModelIds = new Set<string>()
  private readonly saveFn?: (stats: PersistedFreeStats) => Promise<void> | void

  constructor(options: { initial?: Partial<PersistedFreeStats> | null; save?: (stats: PersistedFreeStats) => Promise<void> | void } = {}) {
    const today = localDateKey()
    const init = options.initial
    const sameDay = init?.date === today
    this.stats = {
      date: today,
      requestsToday: sameDay && typeof init?.requestsToday === "number" ? Math.max(0, init.requestsToday) : 0,
      lastModel: sameDay && typeof init?.lastModel === "string" ? init.lastModel : null,
      rateLimitedUntil: typeof init?.rateLimitedUntil === "string" ? init.rateLimitedUntil : null,
      remainingHeader: sameDay && typeof init?.remainingHeader === "number" ? init.remainingHeader : null,
      limitHeader: sameDay && typeof init?.limitHeader === "number" ? init.limitHeader : null,
    }
    this.saveFn = options.save
  }

  setFreeModels(modelIds: Iterable<string>): void {
    this.freeModelIds = new Set(modelIds)
  }

  isFreeModel(providerID: string, modelID: string): boolean {
    if (providerID !== "opencode") return false
    if (this.freeModelIds.has(modelID)) return true
    return /free/i.test(modelID) || modelID === "big-pickle"
  }

  recordHttpResponse(providerID: string, modelID: string, status: number, headers: Headers, nowMs = Date.now()): boolean {
    if (!this.isFreeModel(providerID, modelID)) return false

    this.rolloverIfNeeded(new Date(nowMs))
    this.stats.requestsToday += 1
    this.stats.lastModel = modelID

    const rem = readIntHeader(headers, [
      "x-ratelimit-remaining-requests",
      "x-ratelimit-remaining",
      "ratelimit-remaining",
    ])
    const lim = readIntHeader(headers, [
      "x-ratelimit-limit-requests",
      "x-ratelimit-limit",
      "ratelimit-limit",
    ])
    if (rem != null) this.stats.remainingHeader = rem
    if (lim != null) this.stats.limitHeader = lim

    if (status === 429) {
      const retryMs = parseRetryAfterMs(headers.get("retry-after"), nowMs) ?? 60_000
      this.stats.rateLimitedUntil = new Date(nowMs + retryMs).toISOString()
    } else if (status >= 200 && status < 300) {
      this.stats.rateLimitedUntil = null
    }

    this.persist()
    return true
  }

  getQuota(nowMs = Date.now()): OpenCodeFreeQuota {
    this.rolloverIfNeeded(new Date(nowMs))

    const freeModelCount = this.freeModelIds.size
    const limitedMs = this.stats.rateLimitedUntil ? Date.parse(this.stats.rateLimitedUntil) : NaN
    const isRateLimited = Number.isFinite(limitedMs) && limitedMs > nowMs
    const rateLimitedUntil = isRateLimited ? this.stats.rateLimitedUntil : null

    let status: OpenCodeFreeQuota["status"] = "ok"
    if (isRateLimited) status = "rate_limited"
    else if (freeModelCount === 0 && this.stats.requestsToday === 0) status = "unavailable"

    let summary = "免费可用"
    if (isRateLimited) {
      summary = "免费限流"
    } else if (this.stats.remainingHeader != null && this.stats.limitHeader != null) {
      summary = `免费 ${this.stats.remainingHeader}/${this.stats.limitHeader}`
    } else if (this.stats.requestsToday > 0) {
      summary = `免费 ${this.stats.requestsToday}次`
    }

    return {
      status,
      freeModelCount,
      requestsToday: this.stats.requestsToday,
      lastModel: this.stats.lastModel,
      rateLimitedUntil,
      remainingHeader: this.stats.remainingHeader,
      limitHeader: this.stats.limitHeader,
      summary,
      note: "无公开固定总额API，按动态限流与本机今日请求监控（按 B 键可查 Console 余额/Go 限额）",
    }
  }

  private rolloverIfNeeded(now: Date): void {
    const today = localDateKey(now)
    if (this.stats.date !== today) {
      this.stats = {
        date: today,
        requestsToday: 0,
        lastModel: null,
        rateLimitedUntil: null,
        remainingHeader: null,
        limitHeader: null,
      }
      this.persist()
    }
  }

  private persist(): void {
    if (!this.saveFn) return
    try {
      const res = this.saveFn({ ...this.stats })
      if (res && typeof (res as Promise<void>).catch === "function") {
        void (res as Promise<void>).catch(() => {})
      }
    } catch {
      // Ignore persistence failures.
    }
  }
}
