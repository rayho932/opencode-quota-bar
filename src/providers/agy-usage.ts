import { spawn } from "node:child_process"

export interface AgyUsageWindow {
  name: string
  /** Percent used (0-100), matching normalizeAntigravityReport. */
  used?: number
  /** Optional window length in seconds (kept for compatibility with older reports). */
  span?: number
  resetsAt?: string
}

export interface AgyUsageReport {
  windows: AgyUsageWindow[]
}

function periodName(bucket: Record<string, unknown>): string {
  const window = String(bucket.window ?? "")
  const label = String(bucket.name ?? "")
  if (/^5h$|five|5\s*-?\s*hour/i.test(window) || /five\s*-?\s*hour/i.test(label)) return "5 hours"
  if (/week|7d|seven/i.test(window) || /weekly|week/i.test(label)) return "7 days"
  return label.trim() || window.trim() || "Quota"
}

function resetTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}T/.test(trimmed) || trimmed.startsWith("1970-01-01")) return undefined
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : undefined
}

export function parseAgyUsageReport(raw: string): AgyUsageReport {
  let report: any
  try {
    report = JSON.parse(raw)
  } catch {
    throw new Error("agy /usage returned invalid JSON")
  }

  if (report?.status !== "SUCCESS" || report?.command?.name !== "usage") {
    const message = String(report?.error ?? report?.response ?? "agy /usage failed").trim()
    throw new Error(message.slice(0, 200) || "agy /usage failed")
  }

  const groups = Array.isArray(report?.command?.data?.groups) ? report.command.data.groups : []
  const windows: AgyUsageWindow[] = []

  for (const group of groups) {
    if (!group || typeof group !== "object") continue
    const pool = String(group.displayName ?? group.name ?? "Quota").trim() || "Quota"
    const buckets = Array.isArray(group.buckets) ? group.buckets : []
    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== "object" || bucket.disabled === true) continue
      const fraction = Number(bucket.remaining_fraction ?? bucket.remainingFraction)
      if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue
      const resetsAt = resetTime(bucket.reset_time ?? bucket.resetTime)
      windows.push({
        name: `${pool} · ${periodName(bucket)}`,
        used: Math.round((1 - fraction) * 1000) / 10,
        ...(resetsAt ? { resetsAt } : {}),
      })
    }
  }

  if (windows.length === 0) throw new Error("agy /usage returned no quota buckets")
  return { windows }
}

/**
 * Read quota through the official CLI only:
 *   agy -p "/usage" --output-format json --print-timeout <n>s
 * No OAuth token is read or replayed; the CLI authenticates itself.
 */
export function readAgyUsage(
  agyPath: string,
  options: { timeoutMs?: number } = {},
): Promise<AgyUsageReport> {
  const timeoutMs = Math.max(5_000, Math.min(options.timeoutMs ?? 25_000, 60_000))
  const printSeconds = Math.max(5, Math.floor(timeoutMs / 1000) - 2)

  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(
        agyPath,
        ["-p", "/usage", "--output-format", "json", "--print-timeout", `${printSeconds}s`],
        { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      )
    } catch (error) {
      reject(error)
      return
    }

    let stdout = ""
    let stderr = ""
    let settled = false

    const finish = (error: Error | null, report?: AgyUsageReport) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child.kill()
      } catch {
        // Already exited.
      }
      if (error) reject(error)
      else resolve(report as AgyUsageReport)
    }

    const timer = setTimeout(() => finish(new Error(`agy /usage timed out after ${timeoutMs}ms`)), timeoutMs)

    child.stdout?.on("data", (chunk) => {
      stdout += chunk
      if (stdout.length > 1_000_000) finish(new Error("agy /usage output exceeded the size limit"))
    })
    child.stderr?.on("data", (chunk) => {
      stderr += chunk
    })
    child.on("error", (error) => finish(error))
    child.on("close", (code) => {
      if (settled) return
      if (code !== 0) {
        try {
          const parsed = JSON.parse(stdout)
          const message = String(parsed?.error ?? parsed?.response ?? "").trim()
          finish(new Error(message.slice(0, 200) || `agy /usage exited with code ${code}`))
        } catch {
          finish(new Error(`agy /usage exited with code ${code}: ${stderr.trim().slice(0, 160)}`))
        }
        return
      }
      try {
        finish(null, parseAgyUsageReport(stdout))
      } catch (error) {
        finish(error as Error)
      }
    })
  })
}
