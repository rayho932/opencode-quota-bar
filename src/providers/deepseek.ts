import { formatMoney, pickPrimaryBalance, type DeepSeekBalanceInfo, type DeepSeekQuota } from "../types.ts"

const DEFAULT_BASE_URL = "https://api.deepseek.com"
const DEFAULT_TIMEOUT_MS = 10_000

interface RawBalanceInfo {
  currency?: unknown
  total_balance?: unknown
  granted_balance?: unknown
  topped_up_balance?: unknown
}

interface RawDeepSeekResponse {
  is_available?: unknown
  balance_infos?: unknown
}

export interface DeepSeekFetchOptions {
  apiKey: string | null
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export function parseDeepSeekBalance(raw: unknown): DeepSeekQuota {
  if (!raw || typeof raw !== "object") {
    return {
      status: "error",
      isAvailable: false,
      balances: [],
      summary: "",
      error: "DeepSeek 返回格式无效",
    }
  }

  const data = raw as RawDeepSeekResponse
  const isAvailable = Boolean(data.is_available)
  const rawList = Array.isArray(data.balance_infos) ? (data.balance_infos as RawBalanceInfo[]) : []
  const balances: DeepSeekBalanceInfo[] = rawList
    .filter((item) => item && typeof item === "object" && typeof item.currency === "string")
    .map((item) => ({
      currency: String(item.currency),
      total: String(item.total_balance ?? "0.00"),
      granted: String(item.granted_balance ?? "0.00"),
      toppedUp: String(item.topped_up_balance ?? "0.00"),
    }))

  const primary = pickPrimaryBalance(balances)
  const summary = primary ? formatMoney(primary.currency, primary.total) : isAvailable ? "可用" : "余额不足"

  return {
    status: "ok",
    isAvailable,
    balances,
    summary,
    error: null,
  }
}

export async function fetchDeepSeekQuota(options: DeepSeekFetchOptions): Promise<DeepSeekQuota> {
  const key = options.apiKey?.trim() ?? ""
  if (!key) {
    return {
      status: "unconfigured",
      isAvailable: false,
      balances: [],
      summary: "",
      error: null,
    }
  }

  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "")
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const fetchFn = options.fetchImpl ?? fetch

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetchFn(`${baseUrl}/user/balance`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${key}`,
      },
      signal: controller.signal,
    })

    if (!res.ok) {
      const hint =
        res.status === 401 || res.status === 403
          ? "API Key 无效或已失效"
          : res.status === 429
            ? "请求频率受限"
            : `HTTP ${res.status}`
      return {
        status: "error",
        isAvailable: false,
        balances: [],
        summary: "",
        error: hint,
      }
    }

    const body = await res.json()
    return parseDeepSeekBalance(body)
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError"
    return {
      status: "error",
      isAvailable: false,
      balances: [],
      summary: "",
      error: isAbort ? "查询超时" : "网络请求失败",
    }
  } finally {
    clearTimeout(timer)
  }
}
