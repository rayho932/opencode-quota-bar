import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { readAgyUsage, type AgyUsageReport } from "./agy-usage.ts"
import { formatPct, type PillTone, type ProviderQuota, type QuotaDetailItem } from "../types.ts"

export interface AntigravityFetchOptions {
  agyPath?: string
  timeoutMs?: number
  fetchUsageImpl?: (agyPath: string, opts?: { timeoutMs?: number }) => Promise<AgyUsageReport>
}

export interface AntigravityPollPolicy {
  lastFetchedAt: number
  now: number
  intervalMs: number
  autoRefresh?: boolean
  force?: boolean
}

/**
 * Antigravity quota is read by spawning the official `agy` CLI, so it must not
 * poll like an HTTP endpoint. Auto-refresh is opt-out and rate-limited to at
 * least one minute; explicit refreshes (tool/RPC) always bypass the throttle.
 */
export function isAntigravityPollDue(policy: AntigravityPollPolicy): boolean {
  if (policy.force) return true
  if (policy.autoRefresh === false) return false
  const interval = Math.max(60_000, policy.intervalMs)
  return policy.lastFetchedAt <= 0 || policy.now - policy.lastFetchedAt >= interval
}

function pctTone(remainingPct: number | null): PillTone | undefined {
  if (remainingPct == null) return undefined
  if (remainingPct <= 10) return "danger"
  if (remainingPct <= 25) return "warning"
  return "success"
}

export function resolveAgyBinary(explicitPath?: string): string | null {
  const candidates: string[] = []
  if (explicitPath?.trim()) candidates.push(explicitPath.trim())
  if (process.env.AGY_BIN?.trim()) candidates.push(process.env.AGY_BIN.trim())
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    candidates.push(path.join(localAppData, "agy", "bin", "agy.exe"))
    candidates.push(path.join(os.homedir(), ".local", "bin", "agy.exe"))
  } else {
    candidates.push(path.join(os.homedir(), ".local", "bin", "agy"))
    candidates.push("/usr/local/bin/agy")
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }

  const pathEnv = process.env.PATH ?? ""
  const sep = process.platform === "win32" ? ";" : ":"
  const names = process.platform === "win32" ? ["agy.exe", "agy.cmd", "agy"] : ["agy"]
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue
    for (const name of names) {
      const full = path.join(dir, name)
      if (fs.existsSync(full)) return full
    }
  }
  return null
}

export function normalizeAntigravityReport(raw: AgyUsageReport | null | undefined): ProviderQuota {
  const rawWindows = Array.isArray(raw?.windows) ? raw.windows : []
  const parsed = rawWindows
    .filter((w) => w && typeof w === "object" && typeof w.name === "string" && w.name.trim().length > 0)
    .map((w) => {
      const usedNum = typeof w.used === "number" && Number.isFinite(w.used) ? Math.max(0, Math.min(100, w.used)) : null
      const remainingPct = usedNum == null ? null : Math.round((100 - usedNum) * 10) / 10
      const resetsAt = typeof w.resetsAt === "string" && w.resetsAt.trim() ? w.resetsAt : null
      return {
        name: String(w.name).trim(),
        remainingPct,
        resetsAt,
      }
    })

  if (parsed.length === 0) {
    return {
      id: "antigravity",
      name: "Antigravity (agy)",
      shortName: "AGY",
      kind: "window",
      status: "unavailable",
      summary: "",
      items: [],
      error: "未返回有效额度窗口",
      autoShowInPill: true,
    }
  }

  const measured = parsed.filter((w) => w.remainingPct != null)
  const lowestRemainingPct =
    measured.length > 0 ? Math.min(...measured.map((w) => w.remainingPct as number)) : null

  const gemini5h = parsed.find((w) => /gemini/i.test(w.name) && /5\s*h/i.test(w.name) && w.remainingPct != null)
  const primaryPct = gemini5h?.remainingPct ?? lowestRemainingPct
  const summary = primaryPct != null ? `AGY ${formatPct(primaryPct)}` : "AGY 正常"

  const items: QuotaDetailItem[] = parsed.map((w) => ({
    id: `agy-${w.name}`,
    label: w.name,
    detail: `剩 ${formatPct(w.remainingPct)}`,
    remainingPct: w.remainingPct,
    resetsAt: w.resetsAt,
    tone: pctTone(w.remainingPct),
  }))

  return {
    id: "antigravity",
    name: "Antigravity (agy)",
    shortName: "AGY",
    kind: "window",
    status: "ok",
    summary,
    tone: pctTone(lowestRemainingPct),
    items,
    error: null,
    autoShowInPill: true,
  }
}

export async function fetchAntigravityQuota(options: AntigravityFetchOptions = {}): Promise<ProviderQuota> {
  const unavailable = (error: string): ProviderQuota => ({
    id: "antigravity",
    name: "Antigravity (agy)",
    shortName: "AGY",
    kind: "window",
    status: "unavailable",
    summary: "",
    items: [],
    error,
    autoShowInPill: true,
  })

  const agyPath = resolveAgyBinary(options.agyPath)
  if (!agyPath) return unavailable("未找到 agy CLI")

  try {
    const report = options.fetchUsageImpl
      ? await options.fetchUsageImpl(agyPath, { timeoutMs: options.timeoutMs })
      : await readAgyUsage(agyPath, { timeoutMs: options.timeoutMs })
    return normalizeAntigravityReport(report)
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : "agy /usage 查询失败"
    return {
      ...unavailable(message.slice(0, 160)),
      status: "error",
      tone: "warning",
    }
  }
}
