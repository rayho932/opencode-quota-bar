export type PillTone = "success" | "warning" | "danger"

export type ProviderKind = "window" | "balance" | "free" | "ratelimit" | "custom"

export type ProviderStatus = "ok" | "unconfigured" | "unavailable" | "rate_limited" | "error"

export interface QuotaDetailItem {
  id: string
  label: string
  detail: string
  remainingPct?: number | null
  resetsAt?: string | null
  tone?: PillTone
}

export interface ProviderQuota {
  id: string
  name: string
  shortName: string
  kind: ProviderKind
  status: ProviderStatus
  summary: string
  tone?: PillTone
  items: QuotaDetailItem[]
  error: string | null
  autoShowInPill: boolean
  stale?: boolean
}

export interface DisplayPreferences {
  hiddenProviders: string[]
  pillHiddenProviders: string[]
  pillPinnedProviders?: string[]
}

export interface CustomProviderConfig {
  id: string
  name: string
  shortName?: string
  url: string
  method?: "GET" | "POST"
  headers?: Record<string, string>
  body?: string
  connectionId?: string
  apiKeyEnv?: string
  authHeader?: string
  authPrefix?: string
  valuePath: string
  secondaryPath?: string
  secondaryLabel?: string
  prefix?: string
  suffix?: string
  decimals?: number
  warnBelow?: number
  dangerBelow?: number
}

export interface QuotaSnapshot {
  version: number
  updatedAt: string | null
  refreshing: boolean
  providers: ProviderQuota[]
  preferences: DisplayPreferences
}

export function currencySymbol(currency: string): string {
  const code = currency.toUpperCase()
  if (code === "CNY" || code === "RMB") return "¥"
  if (code === "USD") return "$"
  if (code === "EUR") return "€"
  return `${code} `
}

export function formatMoney(currency: string, amount: string | number): string {
  const n = Number(amount)
  const sym = currencySymbol(currency)
  if (!Number.isFinite(n)) return `${sym}${amount}`
  return `${sym}${n.toFixed(2)}`
}

export function formatPct(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return "--"
  if (pct >= 99.95) return "100%"
  if (pct <= 0.05) return "0%"
  return pct >= 10 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`
}

export function renderProgressBar(pct: number | null | undefined, width = 12): string {
  if (pct == null || !Number.isFinite(pct)) return "░".repeat(width)
  const clamped = Math.max(0, Math.min(100, pct))
  const filled = Math.round((clamped / 100) * width)
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled))
}

export function formatCountdown(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return ""
  const target = Date.parse(iso)
  if (!Number.isFinite(target)) return ""
  const diffSec = Math.floor((target - nowMs) / 1000)
  if (diffSec <= 0) return "即将重置"
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const mins = Math.floor((diffSec % 3600) / 60)
  if (days > 0) return `${days}d${hours}h 后重置`
  if (hours > 0) return `${hours}h${mins}m 后重置`
  return `${Math.max(1, mins)}m 后重置`
}

export function isProviderActive(p: ProviderQuota): boolean {
  return p.status === "ok" || p.status === "rate_limited" || p.status === "error"
}

export function getVisibleProviders(snapshot: QuotaSnapshot): ProviderQuota[] {
  const hidden = new Set(snapshot.preferences.hiddenProviders)
  return snapshot.providers.filter((p) => isProviderActive(p) && !hidden.has(p.id))
}

export function getPillProviders(snapshot: QuotaSnapshot, pillOverride?: string[] | null): ProviderQuota[] {
  const visible = getVisibleProviders(snapshot)
  if (pillOverride && pillOverride.length > 0) {
    const allowed = new Set(pillOverride)
    return visible.filter((p) => allowed.has(p.id))
  }
  const pillHidden = new Set(snapshot.preferences.pillHiddenProviders)
  const pillPinned = new Set(snapshot.preferences.pillPinnedProviders ?? [])
  return visible.filter((p) => (p.autoShowInPill || pillPinned.has(p.id)) && !pillHidden.has(p.id))
}

export function computePillLabel(snapshot: QuotaSnapshot, pillOverride?: string[] | null): string {
  const pillProviders = getPillProviders(snapshot, pillOverride)
  const parts: string[] = []
  for (const p of pillProviders) {
    if (p.summary) {
      parts.push(p.summary)
    } else if (p.status === "error") {
      parts.push(`${p.shortName} 异常`)
    }
  }
  if (parts.length === 0) {
    const visible = getVisibleProviders(snapshot)
    if (visible.length > 0 && visible[0]?.summary) return visible[0].summary
    return snapshot.refreshing ? "额度加载中..." : "API 额度"
  }
  return parts.join(" · ")
}

export function computePillTone(snapshot: QuotaSnapshot, pillOverride?: string[] | null): PillTone | undefined {
  const rank: Record<PillTone, number> = { success: 1, warning: 2, danger: 3 }
  let worst: PillTone | undefined
  const candidates = getPillProviders(snapshot, pillOverride)
  const list = candidates.length > 0 ? candidates : getVisibleProviders(snapshot)

  for (const p of list) {
    const tone = p.tone ?? (p.status === "error" || p.status === "rate_limited" ? "warning" : undefined)
    if (tone && (!worst || rank[tone] > rank[worst])) {
      worst = tone
    }
  }
  return worst
}

export function formatSnapshotMarkdown(snapshot: QuotaSnapshot, nowMs = Date.now()): string {
  const lines: string[] = ["## API 实时剩余额度"]
  const visible = getVisibleProviders(snapshot)

  if (visible.length === 0) {
    lines.push("", "_暂未检测到已配置的 API 额度来源（支持 DeepSeek、OpenRouter、SiliconFlow、Moonshot、Antigravity、OpenCode 免费模型及自定义端点）。_")
  }

  for (const p of visible) {
    lines.push("", `### ${p.name}${p.stale ? "（缓存）" : ""}`)
    if (p.items.length > 0) {
      for (const item of p.items) {
        const countdown = formatCountdown(item.resetsAt, nowMs)
        if (item.remainingPct != null) {
          const bar = renderProgressBar(item.remainingPct, 12)
          lines.push(
            `- **${item.label}**: \`${bar}\` **${formatPct(item.remainingPct)}**${countdown ? `（${countdown}）` : ""}`,
          )
        } else {
          const extra = [item.detail, countdown].filter(Boolean).join(" · ")
          lines.push(`- **${item.label}**${extra ? `: ${extra}` : ""}`)
        }
      }
    } else if (p.error) {
      lines.push(`- 状态：${p.error}`)
    } else if (p.summary) {
      lines.push(`- ${p.summary}`)
    }
  }

  if (snapshot.updatedAt) {
    lines.push("", `_上次刷新：${new Date(snapshot.updatedAt).toLocaleString("zh-CN", { hour12: false })}_`)
  }

  return lines.join("\n")
}

export function emptySnapshot(preferences?: DisplayPreferences): QuotaSnapshot {
  return {
    version: 2,
    updatedAt: null,
    refreshing: false,
    providers: [],
    preferences: preferences ?? {
      hiddenProviders: [],
      pillHiddenProviders: [],
      pillPinnedProviders: [],
    },
  }
}
