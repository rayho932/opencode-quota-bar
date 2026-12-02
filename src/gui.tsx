import { createSignal, onCleanup } from "solid-js"
import { Command, ComposerPill, Plugin, type ComposerPillRow, type IconName } from "@opencode/plugin/gui"
import { QuotaRpc } from "./rpc.ts"
import {
  computePillLabel,
  computePillTone,
  emptySnapshot,
  formatCountdown,
  formatMoney,
  formatPct,
  type PillTone,
  type QuotaSnapshot,
} from "./types.ts"

function windowTone(remainingPct: number | null): PillTone | undefined {
  if (remainingPct == null) return undefined
  if (remainingPct <= 10) return "danger"
  if (remainingPct <= 25) return "warning"
  return "success"
}

function windowIcon(remainingPct: number | null): IconName {
  if (remainingPct == null) return "info"
  if (remainingPct <= 10) return "circle-x"
  if (remainingPct <= 25) return "warning"
  return "circle-check"
}

function deepseekTone(isAvailable: boolean, amount: number): PillTone {
  if (!isAvailable || amount <= 1) return "danger"
  if (amount <= 5) return "warning"
  return "success"
}

function deepseekIcon(isAvailable: boolean, amount: number): IconName {
  if (!isAvailable || amount <= 1) return "circle-x"
  if (amount <= 5) return "warning"
  return "circle-check"
}

function formatTimeHHMMSS(iso: string | null): string {
  if (!iso) return "尚未刷新"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "尚未刷新"
  return date.toLocaleTimeString("zh-CN", { hour12: false })
}

export default Plugin.define({
  i18n: {
    en: {
      "pill.title": "API Remaining Quota",
      "command.refresh": "Refresh API Quota",
      "toast.title": "API Quota Updated",
      "toast.failed": "Failed to refresh API quota",
    },
    zh: {
      "pill.title": "API 实时剩余额度",
      "command.refresh": "刷新 API 剩余额度",
      "toast.title": "API 额度已更新",
      "toast.failed": "API 额度刷新失败",
    },
  },
  setup(ctx) {
    const [snapshot, setSnapshot] = createSignal<QuotaSnapshot>(emptySnapshot())
    const [nowMs, setNowMs] = createSignal(Date.now())
    const [rpcError, setRpcError] = createSignal<string | null>(null)

    const applySnapshot = (next: unknown) => {
      if (
        next &&
        typeof next === "object" &&
        "deepseek" in next &&
        "antigravity" in next &&
        "opencodeFree" in next
      ) {
        setSnapshot(next as QuotaSnapshot)
        setRpcError(null)
      }
    }

    let stopEvents: (() => void) | undefined
    const ensureEventSubscription = () => {
      if (stopEvents) return
      try {
        stopEvents = ctx.client.rpc(QuotaRpc).events.on("updated", (event) => {
          applySnapshot(event.data)
        })
      } catch {
        // Server RPC may still be booting; will retry on next sync.
      }
    }

    const loadInitial = async () => {
      ensureEventSubscription()
      try {
        const res = await ctx.client.rpc(QuotaRpc).getSnapshot({})
        applySnapshot(res)
      } catch (err) {
        setRpcError(err instanceof Error ? err.message : "无法连接到额度服务")
      }
    }

    const triggerRefresh = async (showToast = false) => {
      setSnapshot((prev) => ({ ...prev, refreshing: true }))
      try {
        const res = await ctx.client.rpc(QuotaRpc).refresh({})
        applySnapshot(res)
        if (showToast) {
          const snap = snapshot()
          ctx.toast.show({
            title: ctx.t("toast.title"),
            description: computePillLabel(snap),
          })
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "刷新失败"
        setRpcError(msg)
        setSnapshot((prev) => ({ ...prev, refreshing: false }))
        if (showToast) {
          ctx.toast.show({
            title: ctx.t("toast.failed"),
            description: msg,
          })
        }
      }
    }

    void loadInitial()

    const bootRetryTimer = setTimeout(() => {
      if (!snapshot().updatedAt || rpcError()) {
        void loadInitial()
      }
    }, 3_500)

    const tickTimer = setInterval(() => {
      setNowMs(Date.now())
    }, 30_000)

    const syncTimer = setInterval(() => {
      void loadInitial()
    }, 90_000)

    onCleanup(() => {
      clearTimeout(bootRetryTimer)
      stopEvents?.()
      clearInterval(tickTimer)
      clearInterval(syncTimer)
    })

    ctx.add(Command, {
      id: "refresh",
      get title() {
        return ctx.t("command.refresh")
      },
      keywords: "quota balance api deepseek antigravity opencode free 额度 余额 免费",
      slash: { name: "quota" },
      run: () => void triggerRefresh(true),
    })

    ctx.add(ComposerPill, {
      id: "quota",
      order: 20,
      show: () => {
        const snap = snapshot()
        const now = nowMs()
        const rows: ComposerPillRow[] = []

        if (snap.antigravity.status === "ok") {
          for (const w of snap.antigravity.windows) {
            const countdown = formatCountdown(w.resetsAt, now)
            const detail = [`剩 ${formatPct(w.remainingPct)}`, countdown].filter(Boolean).join(" · ")
            rows.push({
              id: `agy-${w.name}`,
              label: w.name,
              detail,
              icon: windowIcon(w.remainingPct),
              tone: windowTone(w.remainingPct),
            })
          }
        } else {
          rows.push({
            id: "agy-status",
            label: "Antigravity (agy)",
            detail: snap.antigravity.error ?? "暂不可用",
            icon: "warning",
            tone: "warning",
          })
        }

        if (snap.deepseek.status === "ok") {
          if (snap.deepseek.balances.length === 0) {
            rows.push({
              id: "ds-empty",
              label: "DeepSeek 余额",
              detail: snap.deepseek.isAvailable ? "可用" : "余额不足",
              icon: snap.deepseek.isAvailable ? "circle-check" : "circle-x",
              tone: snap.deepseek.isAvailable ? "success" : "danger",
            })
          } else {
            for (const b of snap.deepseek.balances) {
              const totalNum = Number(b.total)
              const safeAmount = Number.isFinite(totalNum) ? totalNum : 0
              rows.push({
                id: `ds-${b.currency}`,
                label: `DeepSeek · ${formatMoney(b.currency, b.total)}`,
                detail: `充值 ${formatMoney(b.currency, b.toppedUp)} · 赠送 ${formatMoney(b.currency, b.granted)}`,
                icon: deepseekIcon(snap.deepseek.isAvailable, safeAmount),
                tone: deepseekTone(snap.deepseek.isAvailable, safeAmount),
              })
            }
          }
        } else if (snap.deepseek.status === "unconfigured") {
          rows.push({
            id: "ds-unconfigured",
            label: "DeepSeek 余额",
            detail: "未检测到 API Key",
            icon: "info",
          })
        } else {
          rows.push({
            id: "ds-error",
            label: "DeepSeek 余额",
            detail: snap.deepseek.error ?? "查询失败",
            icon: "warning",
            tone: "warning",
          })
        }

        const free = snap.opencodeFree
        if (free.status === "rate_limited") {
          const cd = formatCountdown(free.rateLimitedUntil, now)
          rows.push({
            id: "oc-free",
            label: "OpenCode 免费模型 · 限流中",
            detail: [cd, `今日 ${free.requestsToday} 次`].filter(Boolean).join(" · "),
            icon: "warning",
            tone: "warning",
          })
        } else {
          const headerPart =
            free.remainingHeader != null && free.limitHeader != null
              ? `余 ${free.remainingHeader}/${free.limitHeader}`
              : "动态限流 · 无固定上限"
          rows.push({
            id: "oc-free",
            label: `OpenCode 免费模型 (${free.freeModelCount}个)`,
            detail: `今日 ${free.requestsToday} 次 · ${headerPart}`,
            icon: "circle-check",
            tone: "success",
          })
        }

        if (rpcError()) {
          rows.push({
            id: "rpc-error",
            label: "连接状态",
            detail: rpcError() ?? "",
            icon: "warning",
            tone: "warning",
          })
        }

        rows.push({
          id: "updated-at",
          label: snap.refreshing ? "正在刷新..." : "上次刷新",
          detail: formatTimeHHMMSS(snap.updatedAt),
          icon: "clock",
        })

        rows.push({
          id: "refresh-now",
          label: snap.refreshing ? "刷新中..." : "立即刷新额度",
          detail: "/quota",
          icon: "refresh",
          run: () => void triggerRefresh(false),
        })

        const pillIcon: IconName = snap.refreshing ? "refresh" : "window-analytics"
        return {
          icon: pillIcon,
          label: computePillLabel(snap),
          tone: computePillTone(snap),
          title: ctx.t("pill.title"),
          rows,
        }
      },
    })
  },
})
