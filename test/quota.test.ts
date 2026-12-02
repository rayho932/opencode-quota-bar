import assert from "node:assert/strict"
import test from "node:test"
import { normalizeAntigravityReport } from "../src/providers/antigravity.ts"
import { fetchDeepSeekQuota, parseDeepSeekBalance } from "../src/providers/deepseek.ts"
import { QuotaService } from "../src/service.ts"
import {
  computePillLabel,
  computePillTone,
  emptySnapshot,
  formatCountdown,
  formatSnapshotMarkdown,
  type QuotaSnapshot,
} from "../src/types.ts"

test("parseDeepSeekBalance parses official CNY/USD payload", () => {
  const result = parseDeepSeekBalance({
    is_available: true,
    balance_infos: [
      {
        currency: "CNY",
        total_balance: "18.50",
        granted_balance: "3.50",
        topped_up_balance: "15.00",
      },
    ],
  })

  assert.equal(result.status, "ok")
  assert.equal(result.isAvailable, true)
  assert.equal(result.summary, "¥18.50")
  assert.equal(result.balances.length, 1)
  assert.equal(result.balances[0]?.toppedUp, "15.00")
})

test("fetchDeepSeekQuota handles missing key and HTTP 401 cleanly", async () => {
  const missing = await fetchDeepSeekQuota({ apiKey: null })
  assert.equal(missing.status, "unconfigured")

  const unauthorized = await fetchDeepSeekQuota({
    apiKey: "test-placeholder-token",
    fetchImpl: async () => new Response("{}", { status: 401 }),
  })
  assert.equal(unauthorized.status, "error")
  assert.match(unauthorized.error ?? "", /无效|失效/)
})

test("normalizeAntigravityReport computes remaining percentage and picks Gemini 5h summary", () => {
  const quota = normalizeAntigravityReport({
    windows: [
      { name: "Gemini · 7 days", used: 6.8, span: 604800, resetsAt: "2026-12-09T18:06:43.000Z" },
      { name: "Gemini · 5 hours", used: 22.1, span: 18000, resetsAt: "2026-12-02T23:06:43.000Z" },
      { name: "Claude & GPT · 5 hours", used: 0, span: 18000 },
    ],
  })

  assert.equal(quota.status, "ok")
  assert.equal(quota.windows.length, 3)
  assert.equal(quota.lowestRemainingPct, 77.9)
  assert.equal(quota.summary, "AGY 78%")
})

test("computePillLabel & computePillTone reflect healthy, warning, and danger states", () => {
  const healthy: QuotaSnapshot = {
    updatedAt: "2026-12-03T04:00:00.000Z",
    refreshing: false,
    antigravity: {
      status: "ok",
      windows: [{ name: "Gemini · 5 hours", remainingPct: 78, usedPct: 22, resetsAt: null, spanSeconds: 18000 }],
      lowestRemainingPct: 78,
      summary: "AGY 78%",
      error: null,
    },
    deepseek: {
      status: "ok",
      isAvailable: true,
      balances: [{ currency: "CNY", total: "12.50", granted: "0.00", toppedUp: "12.50" }],
      summary: "¥12.50",
      error: null,
    },
  }

  assert.equal(computePillLabel(healthy), "AGY 78% · DS ¥12.50")
  assert.equal(computePillTone(healthy), "success")

  const lowBalance: QuotaSnapshot = {
    ...healthy,
    deepseek: { ...healthy.deepseek, balances: [{ currency: "CNY", total: "0.80", granted: "0.00", toppedUp: "0.80" }], summary: "¥0.80" },
  }
  assert.equal(computePillTone(lowBalance), "danger")

  const lowAgy: QuotaSnapshot = {
    ...healthy,
    antigravity: { ...healthy.antigravity, lowestRemainingPct: 20, summary: "AGY 20%" },
  }
  assert.equal(computePillTone(lowAgy), "warning")
})

test("formatCountdown & formatSnapshotMarkdown render readable Chinese output", () => {
  const now = Date.parse("2026-12-03T00:00:00.000Z")
  assert.equal(formatCountdown("2026-12-03T02:15:00.000Z", now), "2h15m 后重置")
  assert.equal(formatCountdown("2026-12-05T03:00:00.000Z", now), "2d3h 后重置")

  const md = formatSnapshotMarkdown(emptySnapshot(), now)
  assert.match(md, /API 实时剩余额度/)
  assert.match(md, /DeepSeek/)
})

test("QuotaService deduplicates concurrent refreshes and notifies listeners", async () => {
  let calls = 0
  const events: QuotaSnapshot[] = []

  const service = new QuotaService({
    fetchDeepSeek: async () => {
      calls += 1
      await new Promise((r) => setTimeout(r, 20))
      return {
        status: "ok",
        isAvailable: true,
        balances: [{ currency: "CNY", total: "25.00", granted: "0.00", toppedUp: "25.00" }],
        summary: "¥25.00",
        error: null,
      }
    },
    fetchAntigravity: async () => ({
      status: "ok",
      windows: [{ name: "Gemini · 5 hours", remainingPct: 90, usedPct: 10, resetsAt: null, spanSeconds: 18000 }],
      lowestRemainingPct: 90,
      summary: "AGY 90%",
      error: null,
    }),
    onUpdate: (snap) => {
      events.push(snap)
    },
  })

  const [a, b] = await Promise.all([service.refresh(), service.refresh()])
  assert.equal(calls, 1)
  assert.equal(a.deepseek.summary, "¥25.00")
  assert.equal(b.antigravity.summary, "AGY 90%")
  assert.ok(events.length >= 2)
  assert.equal(events[0]?.refreshing, true)
  assert.equal(events.at(-1)?.refreshing, false)
  service.dispose()
})
