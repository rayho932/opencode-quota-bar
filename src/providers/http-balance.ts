import {
  formatMoney,
  type CustomProviderConfig,
  type PillTone,
  type ProviderQuota,
  type QuotaDetailItem,
} from "../types.ts"

const DEFAULT_TIMEOUT_MS = 10_000

export interface BalanceFetchContext {
  apiKey: string | null
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

function moneyTone(amount: number, warnBelow = 5, dangerBelow = 1, isAvailable = true): PillTone {
  if (!isAvailable || amount <= dangerBelow) return "danger"
  if (amount <= warnBelow) return "warning"
  return "success"
}

export function getByPath(obj: unknown, dotPath: string): unknown {
  if (!obj || typeof obj !== "object" || !dotPath) return undefined
  let cur: unknown = obj
  for (const segment of dotPath.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined
    cur = (cur as Record<string, unknown>)[segment]
  }
  return cur
}

async function fetchJsonWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; body: unknown } | { ok: false; error: string }> {
  const attempt = async (): Promise<{ ok: true; body: unknown } | { ok: false; status?: number; error: string }> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchFn(url, { ...init, signal: controller.signal })
      if (!res.ok) {
        const hint =
          res.status === 401 || res.status === 403
            ? "API Key 无效或无权限"
            : res.status === 429
              ? "请求频率受限"
              : `HTTP ${res.status}`
        return { ok: false, status: res.status, error: hint }
      }
      const body = await res.json()
      return { ok: true, body }
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError"
      return { ok: false, error: isAbort ? "查询超时" : "网络请求失败" }
    } finally {
      clearTimeout(timer)
    }
  }

  const first = await attempt()
  if (first.ok) return first
  // Retry once on transient network / 5xx errors (never retry 401/403).
  if (first.status && first.status < 500 && first.status !== 429) {
    return { ok: false, error: first.error }
  }
  await new Promise((r) => setTimeout(r, 600))
  const second = await attempt()
  return second.ok ? second : { ok: false, error: second.error }
}

function unconfiguredProvider(id: string, name: string, shortName: string, kind: ProviderQuota["kind"] = "balance"): ProviderQuota {
  return {
    id,
    name,
    shortName,
    kind,
    status: "unconfigured",
    summary: "",
    items: [],
    error: null,
    autoShowInPill: true,
  }
}

function errorProvider(id: string, name: string, shortName: string, error: string, kind: ProviderQuota["kind"] = "balance"): ProviderQuota {
  return {
    id,
    name,
    shortName,
    kind,
    status: "error",
    summary: "",
    tone: "warning",
    items: [],
    error,
    autoShowInPill: true,
  }
}

// 1. DeepSeek (GET /user/balance)
export function parseDeepSeekQuota(raw: unknown): ProviderQuota {
  if (!raw || typeof raw !== "object") {
    return errorProvider("deepseek", "DeepSeek", "DS", "返回格式无效")
  }
  const data = raw as { is_available?: unknown; balance_infos?: unknown }
  const isAvailable = Boolean(data.is_available)
  const list = Array.isArray(data.balance_infos)
    ? (data.balance_infos as Array<Record<string, unknown>>).filter((x) => x && typeof x.currency === "string")
    : []

  const primary =
    list.find((b) => String(b.currency).toUpperCase() === "CNY" && Number(b.total_balance) > 0) ??
    list.find((b) => Number(b.total_balance) > 0) ??
    list.find((b) => String(b.currency).toUpperCase() === "CNY") ??
    list[0]

  const primaryAmount = primary ? Number(primary.total_balance ?? 0) : 0
  const summary = primary
    ? `DS ${formatMoney(String(primary.currency), String(primary.total_balance ?? "0"))}`
    : isAvailable
      ? "DS 可用"
      : "DS 余额不足"

  const items: QuotaDetailItem[] =
    list.length > 0
      ? list.map((b) => {
          const cur = String(b.currency)
          const total = String(b.total_balance ?? "0.00")
          const top = String(b.topped_up_balance ?? "0.00")
          const granted = String(b.granted_balance ?? "0.00")
          const amt = Number(total)
          return {
            id: `ds-${cur}`,
            label: `DeepSeek · ${formatMoney(cur, total)}`,
            detail: `充值 ${formatMoney(cur, top)} · 赠送 ${formatMoney(cur, granted)}`,
            tone: moneyTone(Number.isFinite(amt) ? amt : 0, 5, 1, isAvailable),
          }
        })
      : [
          {
            id: "ds-status",
            label: "DeepSeek 余额",
            detail: isAvailable ? "可用" : "余额不足",
            tone: isAvailable ? "success" : "danger",
          },
        ]

  return {
    id: "deepseek",
    name: "DeepSeek",
    shortName: "DS",
    kind: "balance",
    status: "ok",
    summary,
    tone: moneyTone(Number.isFinite(primaryAmount) ? primaryAmount : 0, 5, 1, isAvailable),
    items,
    error: null,
    autoShowInPill: true,
  }
}

export async function fetchDeepSeekQuota(ctx: BalanceFetchContext): Promise<ProviderQuota> {
  const key = ctx.apiKey?.trim()
  if (!key) return unconfiguredProvider("deepseek", "DeepSeek", "DS")
  const base = (ctx.baseUrl ?? "https://api.deepseek.com").replace(/\/+$/, "")
  const res = await fetchJsonWithRetry(
    `${base}/user/balance`,
    { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${key}` } },
    ctx.timeoutMs,
    ctx.fetchImpl,
  )
  return res.ok ? parseDeepSeekQuota(res.body) : errorProvider("deepseek", "DeepSeek", "DS", res.error)
}

// 2. OpenRouter (GET /api/v1/credits)
export function parseOpenRouterQuota(raw: unknown): ProviderQuota {
  const data = getByPath(raw, "data")
  const total = Number(getByPath(data, "total_credits"))
  const used = Number(getByPath(data, "total_usage"))
  if (!Number.isFinite(total) || !Number.isFinite(used)) {
    return errorProvider("openrouter", "OpenRouter", "OR", "返回格式无效")
  }
  const remaining = Math.max(0, total - used)
  const tone = moneyTone(remaining, 3, 0.5)
  return {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OR",
    kind: "balance",
    status: "ok",
    summary: `OR $${remaining.toFixed(2)}`,
    tone,
    items: [
      {
        id: "or-credits",
        label: `OpenRouter · $${remaining.toFixed(2)}`,
        detail: `总额 $${total.toFixed(2)} · 已用 $${used.toFixed(2)}`,
        tone,
      },
    ],
    error: null,
    autoShowInPill: true,
  }
}

export async function fetchOpenRouterQuota(ctx: BalanceFetchContext): Promise<ProviderQuota> {
  const key = ctx.apiKey?.trim()
  if (!key) return unconfiguredProvider("openrouter", "OpenRouter", "OR")
  const base = (ctx.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "")
  const res = await fetchJsonWithRetry(
    `${base}/credits`,
    { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${key}` } },
    ctx.timeoutMs,
    ctx.fetchImpl,
  )
  return res.ok ? parseOpenRouterQuota(res.body) : errorProvider("openrouter", "OpenRouter", "OR", res.error)
}

// 3. SiliconFlow (GET /v1/user/info)
export function parseSiliconFlowQuota(raw: unknown): ProviderQuota {
  const data = getByPath(raw, "data")
  const totalRaw = getByPath(data, "totalBalance") ?? getByPath(data, "balance")
  const total = Number(totalRaw)
  if (!Number.isFinite(total)) {
    return errorProvider("siliconflow", "SiliconFlow", "SF", "返回格式无效")
  }
  const charge = Number(getByPath(data, "chargeBalance") ?? 0)
  const gift = Number(getByPath(data, "balance") ?? 0)
  const tone = moneyTone(total, 5, 1)
  return {
    id: "siliconflow",
    name: "SiliconFlow",
    shortName: "SF",
    kind: "balance",
    status: "ok",
    summary: `SF ¥${total.toFixed(2)}`,
    tone,
    items: [
      {
        id: "sf-balance",
        label: `SiliconFlow · ¥${total.toFixed(2)}`,
        detail: `充值 ¥${(Number.isFinite(charge) ? charge : 0).toFixed(2)} · 赠送 ¥${(Number.isFinite(gift) ? gift : 0).toFixed(2)}`,
        tone,
      },
    ],
    error: null,
    autoShowInPill: true,
  }
}

export async function fetchSiliconFlowQuota(ctx: BalanceFetchContext): Promise<ProviderQuota> {
  const key = ctx.apiKey?.trim()
  if (!key) return unconfiguredProvider("siliconflow", "SiliconFlow", "SF")
  const base = (ctx.baseUrl ?? "https://api.siliconflow.cn/v1").replace(/\/+$/, "")
  const res = await fetchJsonWithRetry(
    `${base}/user/info`,
    { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${key}` } },
    ctx.timeoutMs,
    ctx.fetchImpl,
  )
  return res.ok ? parseSiliconFlowQuota(res.body) : errorProvider("siliconflow", "SiliconFlow", "SF", res.error)
}

// 4. Moonshot / Kimi (GET /v1/users/me/balance)
export function parseMoonshotQuota(raw: unknown): ProviderQuota {
  const data = getByPath(raw, "data")
  const avail = Number(getByPath(data, "available_balance"))
  if (!Number.isFinite(avail)) {
    return errorProvider("moonshot", "Moonshot", "Kimi", "返回格式无效")
  }
  const cash = Number(getByPath(data, "cash_balance") ?? 0)
  const voucher = Number(getByPath(data, "voucher_balance") ?? 0)
  const tone = moneyTone(avail, 5, 1)
  return {
    id: "moonshot",
    name: "Moonshot",
    shortName: "Kimi",
    kind: "balance",
    status: "ok",
    summary: `Kimi ¥${avail.toFixed(2)}`,
    tone,
    items: [
      {
        id: "moonshot-balance",
        label: `Moonshot · ¥${avail.toFixed(2)}`,
        detail: `现金 ¥${(Number.isFinite(cash) ? cash : 0).toFixed(2)} · 代金券 ¥${(Number.isFinite(voucher) ? voucher : 0).toFixed(2)}`,
        tone,
      },
    ],
    error: null,
    autoShowInPill: true,
  }
}

export async function fetchMoonshotQuota(ctx: BalanceFetchContext): Promise<ProviderQuota> {
  const key = ctx.apiKey?.trim()
  if (!key) return unconfiguredProvider("moonshot", "Moonshot", "Kimi")
  const base = (ctx.baseUrl ?? "https://api.moonshot.cn/v1").replace(/\/+$/, "")
  const res = await fetchJsonWithRetry(
    `${base}/users/me/balance`,
    { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${key}` } },
    ctx.timeoutMs,
    ctx.fetchImpl,
  )
  return res.ok ? parseMoonshotQuota(res.body) : errorProvider("moonshot", "Moonshot", "Kimi", res.error)
}

// 5. Custom declarative HTTP provider from opencode.json options.customProviders
export async function fetchCustomProviderQuota(
  cfg: CustomProviderConfig,
  apiKey: string | null,
  fetchImpl?: typeof fetch,
): Promise<ProviderQuota> {
  const id = `custom:${cfg.id}`
  const shortName = cfg.shortName?.trim() || cfg.name
  const requiresAuth = Boolean(cfg.apiKeyEnv || cfg.connectionId)
  if (requiresAuth && !apiKey?.trim()) {
    return unconfiguredProvider(id, cfg.name, shortName, "custom")
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(cfg.headers ?? {}),
  }
  if (apiKey?.trim()) {
    const authHeader = cfg.authHeader?.trim() || "Authorization"
    const authPrefix = cfg.authPrefix !== undefined ? cfg.authPrefix : "Bearer "
    headers[authHeader] = `${authPrefix}${apiKey.trim()}`
  }

  const res = await fetchJsonWithRetry(
    cfg.url,
    {
      method: cfg.method ?? "GET",
      headers,
      body: cfg.method === "POST" ? cfg.body : undefined,
    },
    DEFAULT_TIMEOUT_MS,
    fetchImpl,
  )

  if (!res.ok) {
    return errorProvider(id, cfg.name, shortName, res.error, "custom")
  }

  const rawVal = getByPath(res.body, cfg.valuePath)
  if (rawVal === undefined || rawVal === null) {
    return errorProvider(id, cfg.name, shortName, `字段 ${cfg.valuePath} 不存在`, "custom")
  }

  const num = Number(rawVal)
  const decimals = typeof cfg.decimals === "number" ? cfg.decimals : 2
  const formatted = Number.isFinite(num) ? num.toFixed(decimals) : String(rawVal)
  const displayValue = `${cfg.prefix ?? ""}${formatted}${cfg.suffix ?? ""}`
  const tone: PillTone =
    Number.isFinite(num) && (cfg.warnBelow != null || cfg.dangerBelow != null)
      ? moneyTone(num, cfg.warnBelow ?? 5, cfg.dangerBelow ?? 1)
      : "success"

  let detail = `余量 ${displayValue}`
  if (cfg.secondaryPath) {
    const secVal = getByPath(res.body, cfg.secondaryPath)
    if (secVal !== undefined && secVal !== null) {
      const secNum = Number(secVal)
      const secStr = Number.isFinite(secNum) ? `${cfg.prefix ?? ""}${secNum.toFixed(decimals)}${cfg.suffix ?? ""}` : String(secVal)
      detail = `${cfg.secondaryLabel ?? "附加"} ${secStr}`
    }
  }

  return {
    id,
    name: cfg.name,
    shortName,
    kind: "custom",
    status: "ok",
    summary: `${shortName} ${displayValue}`,
    tone,
    items: [
      {
        id: `${id}-main`,
        label: `${cfg.name} · ${displayValue}`,
        detail,
        tone,
      },
    ],
    error: null,
    autoShowInPill: true,
  }
}
