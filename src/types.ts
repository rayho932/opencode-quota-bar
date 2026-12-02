export interface DeepSeekBalanceInfo {
  currency: string
  total: string
  granted: string
  toppedUp: string
}

export interface DeepSeekQuota {
  status: "ok" | "unconfigured" | "error"
  isAvailable: boolean
  balances: DeepSeekBalanceInfo[]
  summary: string
  error: string | null
}

export interface AntigravityWindow {
  name: string
  remainingPct: number | null
  usedPct: number | null
  resetsAt: string | null
  spanSeconds: number | null
}

export interface AntigravityQuota {
  status: "ok" | "unavailable" | "error"
  windows: AntigravityWindow[]
  lowestRemainingPct: number | null
  summary: string
  error: string | null
}

export interface OpenCodeFreeQuota {
  status: "ok" | "rate_limited" | "unavailable"
  freeModelCount: number
  requestsToday: number
  lastModel: string | null
  rateLimitedUntil: string | null
  remainingHeader: number | null
  limitHeader: number | null
  summary: string
  note: string
}

export interface QuotaSnapshot {
  updatedAt: string | null
  refreshing: boolean
  deepseek: DeepSeekQuota
  antigravity: AntigravityQuota
  opencodeFree: OpenCodeFreeQuota
}

export type PillTone = "success" | "warning" | "danger"

export function currencySymbol(currency: string): string {
  const code = currency.toUpperCase()
  if (code === "CNY" || code === "RMB") return "¥"
  if (code === "USD") return "$"
  if (code === "EUR") return "€"
  return `${code} `
}

export function formatMoney(currency: string, amount: string): string {
  const n = Number(amount)
  const sym = currencySymbol(currency)
  if (!Number.isFinite(n)) return `${sym}${amount}`
  return `${sym}${n.toFixed(2)}`
}

export function formatPct(pct: number | null): string {
  if (pct == null || !Number.isFinite(pct)) return "--"
  if (pct >= 99.95) return "100%"
  if (pct <= 0.05) return "0%"
  return pct >= 10 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`
}

export function renderProgressBar(pct: number | null, width = 12): string {
  if (pct == null || !Number.isFinite(pct)) return "░".repeat(width)
  const clamped = Math.max(0, Math.min(100, pct))
  const filled = Math.round((clamped / 100) * width)
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled))
}

export function formatCountdown(iso: string | null, nowMs = Date.now()): string {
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

export function pickPrimaryBalance(balances: DeepSeekBalanceInfo[]): DeepSeekBalanceInfo | null {
  if (!balances.length) return null
  return (
    balances.find((b) => b.currency.toUpperCase() === "CNY" && Number(b.total) > 0) ??
    balances.find((b) => Number(b.total) > 0) ??
    balances.find((b) => b.currency.toUpperCase() === "CNY") ??
    balances[0]
  )
}

export function computePillLabel(snapshot: QuotaSnapshot): string {
  const parts: string[] = []
  if (snapshot.antigravity.status === "ok" && snapshot.antigravity.summary) {
    parts.push(snapshot.antigravity.summary)
  } else if (snapshot.antigravity.status === "error") {
    parts.push("AGY 异常")
  }

  if (snapshot.deepseek.status === "ok" && snapshot.deepseek.summary) {
    parts.push(`DS ${snapshot.deepseek.summary}`)
  } else if (snapshot.deepseek.status === "error") {
    parts.push("DS 异常")
  } else if (snapshot.deepseek.status === "unconfigured" && parts.length === 0) {
    parts.push("DS 未配置")
  }

  if (snapshot.opencodeFree.status === "rate_limited") {
    parts.push("免费限流")
  } else if (snapshot.opencodeFree.remainingHeader != null && snapshot.opencodeFree.limitHeader != null) {
    parts.push(`OC ${snapshot.opencodeFree.remainingHeader}/${snapshot.opencodeFree.limitHeader}`)
  }

  if (parts.length === 0) {
    return snapshot.refreshing ? "额度加载中..." : "额度查询"
  }
  return parts.join(" · ")
}

export function computePillTone(snapshot: QuotaSnapshot): PillTone | undefined {
  let worst: PillTone | undefined

  const elevate = (next: PillTone) => {
    const rank: Record<PillTone, number> = { success: 1, warning: 2, danger: 3 }
    if (!worst || rank[next] > rank[worst]) worst = next
  }

  if (snapshot.antigravity.status === "ok" && snapshot.antigravity.lowestRemainingPct != null) {
    const pct = snapshot.antigravity.lowestRemainingPct
    if (pct <= 10) elevate("danger")
    else if (pct <= 25) elevate("warning")
    else elevate("success")
  } else if (snapshot.antigravity.status === "error") {
    elevate("warning")
  }

  if (snapshot.deepseek.status === "ok") {
    const primary = pickPrimaryBalance(snapshot.deepseek.balances)
    const amount = primary ? Number(primary.total) : 0
    if (!snapshot.deepseek.isAvailable || amount <= 1) elevate("danger")
    else if (amount <= 5) elevate("warning")
    else elevate("success")
  } else if (snapshot.deepseek.status === "error") {
    elevate("warning")
  }

  if (snapshot.opencodeFree.status === "rate_limited") {
    elevate("warning")
  }

  return worst
}

export function formatSnapshotMarkdown(snapshot: QuotaSnapshot, nowMs = Date.now()): string {
  const lines: string[] = ["## API 实时剩余额度"]

  if (snapshot.antigravity.status === "ok") {
    lines.push("", "### Antigravity (agy)")
    for (const w of snapshot.antigravity.windows) {
      const rem = formatPct(w.remainingPct)
      const bar = renderProgressBar(w.remainingPct, 12)
      const reset = formatCountdown(w.resetsAt, nowMs)
      lines.push(`- **${w.name}**: \`${bar}\` **${rem}**${reset ? `（${reset}）` : ""}`)
    }
  } else {
    lines.push("", "### Antigravity (agy)")
    lines.push(`- 状态：${snapshot.antigravity.error ?? "暂不可用"}`)
  }

  if (snapshot.deepseek.status === "ok") {
    lines.push("", "### DeepSeek 官方余额")
    if (snapshot.deepseek.balances.length === 0) {
      lines.push(`- 可用：${snapshot.deepseek.isAvailable ? "是" : "否"}（无余额条目）`)
    } else {
      for (const b of snapshot.deepseek.balances) {
        lines.push(
          `- **${b.currency}**: 总余额 **${formatMoney(b.currency, b.total)}**（充值 ${formatMoney(b.currency, b.toppedUp)} + 赠送 ${formatMoney(b.currency, b.granted)}）`,
        )
      }
    }
  } else if (snapshot.deepseek.status === "unconfigured") {
    lines.push("", "### DeepSeek 官方余额")
    lines.push(`- 未检测到 DeepSeek API Key（请在 OpenCode 连接 DeepSeek 或设置环境变量 DEEPSEEK_API_KEY）`)
  } else {
    lines.push("", "### DeepSeek 官方余额")
    lines.push(`- 查询失败：${snapshot.deepseek.error ?? "未知错误"}`)
  }

  lines.push("", "### OpenCode 内置免费模型")
  const free = snapshot.opencodeFree
  if (free.status === "rate_limited") {
    const cd = formatCountdown(free.rateLimitedUntil, nowMs)
    lines.push(`- 状态：**触发动态限流 (429)**${cd ? `（${cd}）` : ""}`)
  } else {
    lines.push(`- 可用免费模型：**${free.freeModelCount} 个** · 今日已调用：**${free.requestsToday} 次**`)
  }
  if (free.remainingHeader != null && free.limitHeader != null) {
    lines.push(`- 网关限流头：剩余 **${free.remainingHeader} / ${free.limitHeader}**`)
  }
  if (free.lastModel) {
    lines.push(`- 最近调用：\`opencode/${free.lastModel}\``)
  }
  lines.push(`- 说明：${free.note}`)

  if (snapshot.updatedAt) {
    lines.push("", `_上次刷新：${new Date(snapshot.updatedAt).toLocaleString("zh-CN", { hour12: false })}_`)
  }

  return lines.join("\n")
}

export function emptySnapshot(): QuotaSnapshot {
  return {
    updatedAt: null,
    refreshing: false,
    deepseek: {
      status: "unconfigured",
      isAvailable: false,
      balances: [],
      summary: "",
      error: null,
    },
    antigravity: {
      status: "unavailable",
      windows: [],
      lowestRemainingPct: null,
      summary: "",
      error: null,
    },
    opencodeFree: {
      status: "unavailable",
      freeModelCount: 0,
      requestsToday: 0,
      lastModel: null,
      rateLimitedUntil: null,
      remainingHeader: null,
      limitHeader: null,
      summary: "免费模型",
      note: "无公开固定总额API，按动态限流与本机今日请求监控（按 B 键可查 Console 余额/Go 限额）",
    },
  }
}
