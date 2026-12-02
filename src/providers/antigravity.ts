import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { formatPct, type AntigravityQuota, type AntigravityWindow } from "../types.ts"

interface RawBridgeWindow {
  name?: unknown
  used?: unknown
  span?: unknown
  resetsAt?: unknown
}

interface RawBridgeReport {
  windows?: RawBridgeWindow[]
}

export interface AntigravityFetchOptions {
  agyPath?: string
  bridgeUsageModulePath?: string
  timeoutMs?: number
  fetchUsageImpl?: (agyPath: string, opts?: { timeoutMs?: number }) => Promise<RawBridgeReport>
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

export function resolveBridgeUsagePath(explicitPath?: string): string | null {
  const candidates: string[] = []
  if (explicitPath?.trim()) candidates.push(explicitPath.trim())
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config")
  candidates.push(path.join(xdgConfig, "opencode", "local-plugins", "opencode-antigravity-bridge", "usage.mjs"))
  candidates.push(path.join(os.homedir(), ".config", "opencode", "local-plugins", "opencode-antigravity-bridge", "usage.mjs"))

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  return null
}

export function normalizeAntigravityReport(raw: RawBridgeReport | null | undefined): AntigravityQuota {
  const rawWindows = Array.isArray(raw?.windows) ? raw.windows : []
  const windows: AntigravityWindow[] = rawWindows
    .filter((w) => w && typeof w === "object" && typeof w.name === "string" && w.name.trim().length > 0)
    .map((w) => {
      const usedNum = typeof w.used === "number" && Number.isFinite(w.used) ? Math.max(0, Math.min(100, w.used)) : null
      const remainingPct = usedNum == null ? null : Math.round((100 - usedNum) * 10) / 10
      const resetsAt = typeof w.resetsAt === "string" && w.resetsAt.trim() ? w.resetsAt : null
      const spanSeconds = typeof w.span === "number" && Number.isFinite(w.span) ? w.span : null
      return {
        name: String(w.name).trim(),
        remainingPct,
        usedPct: usedNum == null ? null : Math.round(usedNum * 10) / 10,
        resetsAt,
        spanSeconds,
      }
    })

  if (windows.length === 0) {
    return {
      status: "unavailable",
      windows: [],
      lowestRemainingPct: null,
      summary: "",
      error: "未返回有效额度窗口",
    }
  }

  const measured = windows.filter((w) => w.remainingPct != null)
  const lowestRemainingPct =
    measured.length > 0 ? Math.min(...measured.map((w) => w.remainingPct as number)) : null

  // Prefer displaying the Gemini 5h window if present, otherwise the tightest window.
  const gemini5h = windows.find((w) => /gemini/i.test(w.name) && /5\s*h/i.test(w.name) && w.remainingPct != null)
  const primaryPct = gemini5h?.remainingPct ?? lowestRemainingPct
  const summary = primaryPct != null ? `AGY ${formatPct(primaryPct)}` : "AGY 正常"

  return {
    status: "ok",
    windows,
    lowestRemainingPct,
    summary,
    error: null,
  }
}

export async function fetchAntigravityQuota(options: AntigravityFetchOptions = {}): Promise<AntigravityQuota> {
  const agyPath = resolveAgyBinary(options.agyPath)
  if (!agyPath) {
    return {
      status: "unavailable",
      windows: [],
      lowestRemainingPct: null,
      summary: "",
      error: "未找到 agy CLI",
    }
  }

  try {
    let report: RawBridgeReport
    if (options.fetchUsageImpl) {
      report = await options.fetchUsageImpl(agyPath, { timeoutMs: options.timeoutMs })
    } else {
      const modulePath = resolveBridgeUsagePath(options.bridgeUsageModulePath)
      if (!modulePath) {
        return {
          status: "unavailable",
          windows: [],
          lowestRemainingPct: null,
          summary: "",
          error: "未找到 opencode-antigravity-bridge/usage.mjs",
        }
      }
      const mod = (await import(pathToFileURL(modulePath).href)) as {
        fetchUsage?: (agy: string, opts?: { timeoutMs?: number }) => Promise<RawBridgeReport>
      }
      if (typeof mod.fetchUsage !== "function") {
        return {
          status: "error",
          windows: [],
          lowestRemainingPct: null,
          summary: "",
          error: "bridge usage 模块缺少 fetchUsage",
        }
      }
      report = await mod.fetchUsage(agyPath, { timeoutMs: options.timeoutMs ?? 15_000 })
    }
    return normalizeAntigravityReport(report)
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : "agy 额度查询失败"
    return {
      status: "error",
      windows: [],
      lowestRemainingPct: null,
      summary: "",
      error: message.slice(0, 160),
    }
  }
}
