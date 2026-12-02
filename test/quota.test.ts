import assert from "node:assert/strict"
import test from "node:test"
import { isAntigravityPollDue, normalizeAntigravityReport } from "../src/providers/antigravity.ts"
import { parseAgyUsageReport } from "../src/providers/agy-usage.ts"
import {
  fetchCustomProviderQuota,
  parseDeepSeekQuota,
  parseMoonshotQuota,
  parseOpenRouterQuota,
  parseSiliconFlowQuota,
} from "../src/providers/http-balance.ts"
import { PassiveQuotaObserver } from "../src/providers/passive-observer.ts"
import { QuotaService } from "../src/service.ts"
import { computePillLabel, computePillTone, emptySnapshot } from "../src/types.ts"

test("built-in balance parsers handle DeepSeek, OpenRouter, SiliconFlow, and Moonshot", () => {
  const ds = parseDeepSeekQuota({
    is_available: true,
    balance_infos: [{ currency: "CNY", total_balance: "18.50", granted_balance: "3.50", topped_up_balance: "15.00" }],
  })
  assert.equal(ds.status, "ok")
  assert.equal(ds.summary, "DS ¥18.50")

  const or = parseOpenRouterQuota({ data: { total_credits: 20, total_usage: 7.5 } })
  assert.equal(or.status, "ok")
  assert.equal(or.summary, "OR $12.50")

  const sf = parseSiliconFlowQuota({ data: { totalBalance: "9.25", chargeBalance: "8.00", balance: "1.25" } })
  assert.equal(sf.status, "ok")
  assert.equal(sf.summary, "SF ¥9.25")

  const kimi = parseMoonshotQuota({ data: { available_balance: 14.2, cash_balance: 10, voucher_balance: 4.2 } })
  assert.equal(kimi.status, "ok")
  assert.equal(kimi.summary, "Kimi ¥14.20")
})

test("customProvider fetches dot-path JSON balance cleanly", async () => {
  const res = await fetchCustomProviderQuota(
    {
      id: "relay",
      name: "MyRelay",
      shortName: "Relay",
      url: "https://example.test/balance",
      apiKeyEnv: "TEST_KEY",
      valuePath: "data.remaining",
      prefix: "$",
      warnBelow: 5,
      dangerBelow: 1,
    },
    "placeholder-token",
    async () => new Response(JSON.stringify({ data: { remaining: 4.2 } }), { status: 200 }),
  )
  assert.equal(res.status, "ok")
  assert.equal(res.summary, "Relay $4.20")
  assert.equal(res.tone, "warning")
})

test("normalizeAntigravityReport & PassiveQuotaObserver cover AGY, OpenCode free, and generic rate limits", () => {
  const agy = normalizeAntigravityReport({
    windows: [{ name: "Gemini · 5 hours", used: 22, span: 18000 }],
  })
  assert.equal(agy.summary, "AGY 78%")

  const now = Date.parse("2026-12-03T04:00:00.000Z")
  const observer = new PassiveQuotaObserver()
  observer.setFreeModels(["deepseek-v4.1-flash-free"])
  observer.recordHttpResponse("opencode", "deepseek-v4.1-flash-free", 200, new Headers(), now)
  observer.recordHttpResponse(
    "openai",
    "gpt-5",
    200,
    new Headers({ "x-ratelimit-remaining-requests": "45", "x-ratelimit-limit-requests": "50" }),
    now,
  )

  const free = observer.getFreeProviderQuota(now)
  assert.equal(free.status, "ok")
  assert.match(free.summary, /1次/)

  const rls = observer.getRateLimitProviderQuotas(now)
  assert.equal(rls.length, 1)
  assert.equal(rls[0]?.summary, "OAI 45/50")
})

test("parseAgyUsageReport reads the official agy /usage JSON shape", () => {
  const report = parseAgyUsageReport(
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { window: "weekly", name: "Weekly Limit Remaining", remaining_fraction: 0.86113440990448, reset_time: "2026-12-09T18:06:43Z" },
                { window: "5h", name: "Five Hour Limit Remaining", remaining_fraction: 0.44611746072769165, reset_time: "2026-12-02T23:06:43Z" },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { window: "weekly", name: "Weekly Limit Remaining", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
              ],
            },
          ],
        },
      },
    }),
  )

  assert.equal(report.windows.length, 3)
  assert.equal(report.windows[0]?.name, "Gemini Models · 7 days")
  assert.equal(report.windows[0]?.used, 13.9)
  assert.equal(report.windows[1]?.name, "Gemini Models · 5 hours")
  assert.equal(report.windows[1]?.used, 55.4)
  assert.equal(report.windows[2]?.resetsAt, undefined)

  const normalized = normalizeAntigravityReport(report)
  assert.equal(normalized.summary, "AGY 45%")

  assert.throws(() => parseAgyUsageReport('{"status":"ERROR","response":"boom"}'), /boom/)
})

test("isAntigravityPollDue throttles the agy CLI spawn and honors force", () => {
  const minute = 60_000
  assert.equal(isAntigravityPollDue({ lastFetchedAt: 0, now: 0, intervalMs: 15 * minute }), true)
  assert.equal(isAntigravityPollDue({ lastFetchedAt: 1000, now: 1000 + 14 * minute, intervalMs: 15 * minute }), false)
  assert.equal(isAntigravityPollDue({ lastFetchedAt: 1000, now: 1000 + 15 * minute, intervalMs: 15 * minute }), true)
  assert.equal(isAntigravityPollDue({ lastFetchedAt: 1000, now: 2000, intervalMs: 15 * minute, autoRefresh: false }), false)
  assert.equal(isAntigravityPollDue({ lastFetchedAt: 1000, now: 2000, intervalMs: 15 * minute, autoRefresh: false, force: true }), true)
  // Never allow a sub-minute interval even if misconfigured.
  assert.equal(isAntigravityPollDue({ lastFetchedAt: 1000, now: 1000 + 30_000, intervalMs: 1000 }), false)
})

test("QuotaService keeps sticky last-good cache on transient blips and applies preferences", async () => {
  let step = 0
  const service = new QuotaService({
    fetchActiveProviders: async () => {
      step += 1
      if (step === 1) {
        return [
          parseDeepSeekQuota({
            is_available: true,
            balance_infos: [{ currency: "CNY", total_balance: "7.00", granted_balance: "0", topped_up_balance: "7.00" }],
          }),
        ]
      }
      return [
        {
          id: "deepseek",
          name: "DeepSeek",
          shortName: "DS",
          kind: "balance",
          status: "unconfigured",
          summary: "",
          items: [],
          error: null,
          autoShowInPill: true,
        },
      ]
    },
    getPassiveProviders: () => [],
  })

  const first = await service.refresh()
  assert.equal(computePillLabel(first), "DS ¥7.00")
  assert.equal(computePillTone(first), "success")

  // Transient blip on 2nd refresh keeps cached DS ¥7.00 instead of flashing unconfigured
  const second = await service.refresh()
  assert.equal(computePillLabel(second), "DS ¥7.00")
  assert.equal(second.providers[0]?.stale, true)

  // Preferences hide deepseek from pill
  const updated = service.setPreferences({ hiddenProviders: [], pillHiddenProviders: ["deepseek"] })
  assert.equal(updated.preferences.pillHiddenProviders[0], "deepseek")
  assert.equal(emptySnapshot().version, 2)
  service.dispose()
})
