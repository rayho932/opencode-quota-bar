import type { PillTone, ProviderQuota } from "../types.ts"

export type PersistedFreeStats = {
  date: string
  requestsToday: number
  lastModel: string | null
  rateLimitedUntil: string | null
  remainingHeader: number | null
  limitHeader: number | null
}

export interface RateLimitEntry {
  providerID: string
  lastModel: string
  updatedAt: string
  requestsRemaining: number | null
  requestsLimit: number | null
  tokensRemaining: number | null
  tokensLimit: number | null
  resetsAt: string | null
  rateLimitedUntil: string | null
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

function parseResetHeader(headers: Headers, nowMs: number): string | null {
  const names = [
    "anthropic-ratelimit-requests-reset",
    "anthropic-ratelimit-tokens-reset",
    "x-ratelimit-reset-requests",
    "x-ratelimit-reset",
    "ratelimit-reset",
  ]
  for (const name of names) {
    const raw = headers.get(name)?.trim()
    if (!raw) continue
    // ISO timestamp
    const isoMs = Date.parse(raw)
    if (Number.isFinite(isoMs) && isoMs > nowMs) {
      return new Date(isoMs).toISOString()
    }
    // Duration strings like "12s", "2m30s", "1h5m"
    const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/)
    if (match && (match[1] || match[2] || match[3])) {
      const ms =
        (Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)) * 1000
      if (ms > 0) return new Date(nowMs + ms).toISOString()
    }
    // Numeric seconds
    const num = Number(raw)
    if (Number.isFinite(num) && num > 0 && num < 86_400 * 30) {
      return new Date(nowMs + num * 1000).toISOString()
    }
  }
  return null
}

function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

function prettyProviderName(providerID: string): { name: string; shortName: string } {
  const map: Record<string, { name: string; shortName: string }> = {
    openai: { name: "OpenAI", shortName: "OAI" },
    anthropic: { name: "Anthropic", shortName: "Claude" },
    google: { name: "Google Gemini", shortName: "Gem" },
    groq: { name: "Groq", shortName: "Groq" },
    xai: { name: "xAI", shortName: "xAI" },
    deepseek: { name: "DeepSeek", shortName: "DS" },
    openrouter: { name: "OpenRouter", shortName: "OR" },
  }
  if (map[providerID]) return map[providerID]
  const cap = providerID.slice(0, 1).toUpperCase() + providerID.slice(1)
  return { name: cap, shortName: cap.slice(0, 6) }
}

export class PassiveQuotaObserver {
  private freeStats: PersistedFreeStats
  private freeModelIds = new Set<string>()
  private rateLimits = new Map<string, RateLimitEntry>()
  private readonly saveFreeFn?: (stats: PersistedFreeStats) => Promise<void> | void

  constructor(
    options: {
      initialFree?: Partial<PersistedFreeStats> | null
      saveFree?: (stats: PersistedFreeStats) => Promise<void> | void
    } = {},
  ) {
    const today = localDateKey()
    const init = options.initialFree
    const sameDay = init?.date === today
    this.freeStats = {
      date: today,
      requestsToday: sameDay && typeof init?.requestsToday === "number" ? Math.max(0, init.requestsToday) : 0,
      lastModel: sameDay && typeof init?.lastModel === "string" ? init.lastModel : null,
      rateLimitedUntil: typeof init?.rateLimitedUntil === "string" ? init.rateLimitedUntil : null,
      remainingHeader: sameDay && typeof init?.remainingHeader === "number" ? init.remainingHeader : null,
      limitHeader: sameDay && typeof init?.limitHeader === "number" ? init.limitHeader : null,
    }
    this.saveFreeFn = options.saveFree
  }

  setFreeModels(modelIds: Iterable<string>): void {
    this.freeModelIds = new Set(modelIds)
  }

  isOpenCodeFreeModel(providerID: string, modelID: string): boolean {
    if (providerID !== "opencode") return false
    if (this.freeModelIds.has(modelID)) return true
    return /free/i.test(modelID) || modelID === "big-pickle"
  }

  recordHttpResponse(
    providerID: string,
    modelID: string,
    status: number,
    headers: Headers,
    nowMs = Date.now(),
  ): boolean {
    if (this.isOpenCodeFreeModel(providerID, modelID)) {
      this.rolloverIfNeeded(new Date(nowMs))
      this.freeStats.requestsToday += 1
      this.freeStats.lastModel = modelID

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
      if (rem != null) this.freeStats.remainingHeader = rem
      if (lim != null) this.freeStats.limitHeader = lim

      if (status === 429) {
        const retryMs = parseRetryAfterMs(headers.get("retry-after"), nowMs) ?? 60_000
        this.freeStats.rateLimitedUntil = new Date(nowMs + retryMs).toISOString()
      } else if (status >= 200 && status < 300) {
        this.freeStats.rateLimitedUntil = null
      }

      this.persistFree()
      return true
    }

    // Universal rate-limit header capture for ANY provider (OpenAI, Anthropic, Groq, relays, etc.)
    const reqRem = readIntHeader(headers, [
      "anthropic-ratelimit-requests-remaining",
      "x-ratelimit-remaining-requests",
      "x-ratelimit-remaining",
      "ratelimit-remaining",
    ])
    const reqLim = readIntHeader(headers, [
      "anthropic-ratelimit-requests-limit",
      "x-ratelimit-limit-requests",
      "x-ratelimit-limit",
      "ratelimit-limit",
    ])
    const tokRem = readIntHeader(headers, [
      "anthropic-ratelimit-tokens-remaining",
      "x-ratelimit-remaining-tokens",
    ])
    const tokLim = readIntHeader(headers, [
      "anthropic-ratelimit-tokens-limit",
      "x-ratelimit-limit-tokens",
    ])

    const hasSignal = reqRem != null || tokRem != null || status === 429
    if (!hasSignal) return false

    const prev = this.rateLimits.get(providerID)
    let rateLimitedUntil = prev?.rateLimitedUntil ?? null
    if (status === 429) {
      const retryMs = parseRetryAfterMs(headers.get("retry-after"), nowMs) ?? 60_000
      rateLimitedUntil = new Date(nowMs + retryMs).toISOString()
    } else if (status >= 200 && status < 300) {
      rateLimitedUntil = null
    }

    this.rateLimits.set(providerID, {
      providerID,
      lastModel: modelID,
      updatedAt: new Date(nowMs).toISOString(),
      requestsRemaining: reqRem ?? prev?.requestsRemaining ?? null,
      requestsLimit: reqLim ?? prev?.requestsLimit ?? null,
      tokensRemaining: tokRem ?? prev?.tokensRemaining ?? null,
      tokensLimit: tokLim ?? prev?.tokensLimit ?? null,
      resetsAt: parseResetHeader(headers, nowMs),
      rateLimitedUntil,
    })
    return true
  }

  getFreeProviderQuota(nowMs = Date.now()): ProviderQuota {
    this.rolloverIfNeeded(new Date(nowMs))
    const freeCount = this.freeModelIds.size
    const limitedMs = this.freeStats.rateLimitedUntil ? Date.parse(this.freeStats.rateLimitedUntil) : NaN
    const isLimited = Number.isFinite(limitedMs) && limitedMs > nowMs

    if (freeCount === 0 && this.freeStats.requestsToday === 0 && !isLimited) {
      return {
        id: "opencode-free",
        name: "OpenCode 免费模型",
        shortName: "OC免费",
        kind: "free",
        status: "unavailable",
        summary: "",
        items: [],
        error: null,
        autoShowInPill: false,
      }
    }

    const headerPart =
      this.freeStats.remainingHeader != null && this.freeStats.limitHeader != null
        ? `余 ${this.freeStats.remainingHeader}/${this.freeStats.limitHeader}`
        : "动态限流 · 无固定上限"

    const summary = isLimited
      ? "免费限流"
      : this.freeStats.remainingHeader != null && this.freeStats.limitHeader != null
        ? `OC ${this.freeStats.remainingHeader}/${this.freeStats.limitHeader}`
        : `免费 ${this.freeStats.requestsToday}次`

    return {
      id: "opencode-free",
      name: `OpenCode 免费模型 (${freeCount}个)`,
      shortName: "OC免费",
      kind: "free",
      status: isLimited ? "rate_limited" : "ok",
      summary,
      tone: isLimited ? "warning" : "success",
      items: [
        {
          id: "oc-free-main",
          label: isLimited ? "OpenCode 免费模型 · 限流中" : `OpenCode 免费模型 (${freeCount}个)`,
          detail: `今日 ${this.freeStats.requestsToday} 次 · ${headerPart}`,
          resetsAt: isLimited ? this.freeStats.rateLimitedUntil : null,
          tone: isLimited ? "warning" : "success",
        },
      ],
      error: null,
      // Only show in compact pill bar automatically if rate-limited or gateway reports exact remaining header.
      autoShowInPill: isLimited || (this.freeStats.remainingHeader != null && this.freeStats.limitHeader != null),
    }
  }

  getRateLimitProviderQuotas(nowMs = Date.now()): ProviderQuota[] {
    const out: ProviderQuota[] = []
    for (const entry of this.rateLimits.values()) {
      // Expire passive rate-limit snapshots after 2 hours of inactivity.
      const ageMs = nowMs - Date.parse(entry.updatedAt)
      if (Number.isFinite(ageMs) && ageMs > 2 * 60 * 60 * 1000) continue

      const limitedMs = entry.rateLimitedUntil ? Date.parse(entry.rateLimitedUntil) : NaN
      const isLimited = Number.isFinite(limitedMs) && limitedMs > nowMs
      const { name, shortName } = prettyProviderName(entry.providerID)

      let reqPct: number | null = null
      if (entry.requestsRemaining != null && entry.requestsLimit != null && entry.requestsLimit > 0) {
        reqPct = Math.round((entry.requestsRemaining / entry.requestsLimit) * 1000) / 10
      }

      let tone: PillTone = "success"
      if (isLimited || (reqPct != null && reqPct <= 10)) tone = "danger"
      else if (reqPct != null && reqPct <= 25) tone = "warning"

      const detailParts: string[] = []
      if (entry.requestsRemaining != null) {
        detailParts.push(
          entry.requestsLimit != null
            ? `请求 ${entry.requestsRemaining}/${entry.requestsLimit}`
            : `剩 ${entry.requestsRemaining} 请求`,
        )
      }
      if (entry.tokensRemaining != null) {
        detailParts.push(
          entry.tokensLimit != null
            ? `Token ${formatCompactNumber(entry.tokensRemaining)}/${formatCompactNumber(entry.tokensLimit)}`
            : `剩 ${formatCompactNumber(entry.tokensRemaining)} Token`,
        )
      }
      if (isLimited) detailParts.unshift("触发 429 限流")

      const summary = isLimited
        ? `${shortName} 限流`
        : entry.requestsRemaining != null && entry.requestsLimit != null
          ? `${shortName} ${entry.requestsRemaining}/${entry.requestsLimit}`
          : entry.tokensRemaining != null
            ? `${shortName} ${formatCompactNumber(entry.tokensRemaining)}t`
            : `${shortName} 正常`

      out.push({
        id: `ratelimit:${entry.providerID}`,
        name: `${name} 限流余量`,
        shortName,
        kind: "ratelimit",
        status: isLimited ? "rate_limited" : "ok",
        summary,
        tone,
        items: [
          {
            id: `rl-${entry.providerID}`,
            label: `${name} (${entry.lastModel})`,
            detail: detailParts.join(" · ") || "正常",
            remainingPct: reqPct,
            resetsAt: isLimited ? entry.rateLimitedUntil : entry.resetsAt,
            tone,
          },
        ],
        error: null,
        autoShowInPill: isLimited || reqPct != null,
      })
    }
    return out
  }

  private rolloverIfNeeded(now: Date): void {
    const today = localDateKey(now)
    if (this.freeStats.date !== today) {
      this.freeStats = {
        date: today,
        requestsToday: 0,
        lastModel: null,
        rateLimitedUntil: null,
        remainingHeader: null,
        limitHeader: null,
      }
      this.persistFree()
    }
  }

  private persistFree(): void {
    if (!this.saveFreeFn) return
    try {
      const res = this.saveFreeFn({ ...this.freeStats })
      if (res && typeof (res as Promise<void>).catch === "function") {
        void (res as Promise<void>).catch(() => {})
      }
    } catch {
      // Ignore persistence failures.
    }
  }
}
