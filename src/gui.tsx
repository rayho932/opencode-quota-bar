import { createSignal, onCleanup } from "solid-js"
import { Command, ComposerPill, Plugin, type ComposerPillRow, type IconName } from "@opencode/plugin/gui"
import { QuotaRpc } from "./rpc.ts"
import {
  computePillLabel,
  computePillTone,
  emptySnapshot,
  formatCountdown,
  getVisibleProviders,
  isProviderActive,
  type DisplayPreferences,
  type PillTone,
  type QuotaSnapshot,
} from "./types.ts"

function toneIcon(tone: PillTone | undefined): IconName {
  if (tone === "danger") return "circle-x"
  if (tone === "warning") return "warning"
  if (tone === "success") return "circle-check"
  return "info"
}

function formatTimeHHMMSS(iso: string | null): string {
  if (!iso) return "尚未刷新"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "尚未刷新"
  return date.toLocaleTimeString("zh-CN", { hour12: false })
}

function isValidSnapshot(next: unknown): next is QuotaSnapshot {
  return Boolean(
    next &&
      typeof next === "object" &&
      Array.isArray((next as QuotaSnapshot).providers) &&
      (next as QuotaSnapshot).preferences &&
      typeof (next as QuotaSnapshot).preferences === "object",
  )
}

type ProviderVisibility = "pill_and_list" | "list_only" | "hidden"

function getVisibility(providerId: string, autoShowInPill: boolean, prefs: DisplayPreferences): ProviderVisibility {
  if (prefs.hiddenProviders.includes(providerId)) return "hidden"
  if (prefs.pillHiddenProviders.includes(providerId) || !autoShowInPill) {
    return prefs.pillHiddenProviders.includes(providerId) ? "list_only" : "pill_and_list"
  }
  return "pill_and_list"
}

function cycleVisibility(providerId: string, prefs: DisplayPreferences): DisplayPreferences {
  const hidden = new Set(prefs.hiddenProviders)
  const pillHidden = new Set(prefs.pillHiddenProviders)

  if (hidden.has(providerId)) {
    // hidden -> pill_and_list
    hidden.delete(providerId)
    pillHidden.delete(providerId)
  } else if (pillHidden.has(providerId)) {
    // list_only -> hidden
    pillHidden.delete(providerId)
    hidden.add(providerId)
  } else {
    // pill_and_list -> list_only
    pillHidden.add(providerId)
  }

  return {
    hiddenProviders: Array.from(hidden),
    pillHiddenProviders: Array.from(pillHidden),
  }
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
    const [reconnecting, setReconnecting] = createSignal(false)
    const [manageMode, setManageMode] = createSignal(false)

    let stopEvents: (() => void) | undefined
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let reconnectAttempt = 0
    let disposed = false

    const applySnapshot = (next: unknown) => {
      if (isValidSnapshot(next)) {
        setSnapshot(next)
        setReconnecting(false)
        reconnectAttempt = 0
        if (reconnectTimer) {
          clearTimeout(reconnectTimer)
          reconnectTimer = undefined
        }
      }
    }

    const resubscribeEvents = () => {
      stopEvents?.()
      stopEvents = undefined
      try {
        stopEvents = ctx.client.rpc(QuotaRpc).events.on("updated", (event) => {
          applySnapshot(event.data)
        })
      } catch {
        // Will retry automatically on next reconnect cycle.
      }
    }

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer) return
      setReconnecting(true)
      const delays = [1500, 3000, 5000, 8000, 15000]
      const delay = delays[Math.min(reconnectAttempt, delays.length - 1)] ?? 15000
      reconnectAttempt += 1
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined
        if (!disposed) void syncSnapshot(true)
      }, delay)
    }

    const syncSnapshot = async (forceResubscribe = false) => {
      if (disposed) return
      if (forceResubscribe || !stopEvents) {
        resubscribeEvents()
      }
      try {
        const res = await ctx.client.rpc(QuotaRpc).getSnapshot({})
        applySnapshot(res)
      } catch {
        // Server may be reloading; drop stale listener and retry quickly with backoff.
        stopEvents?.()
        stopEvents = undefined
        scheduleReconnect()
      }
    }

    const triggerRefresh = async (showToast = false) => {
      setSnapshot((prev) => ({ ...prev, refreshing: true }))
      try {
        if (!stopEvents) resubscribeEvents()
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
        setSnapshot((prev) => ({ ...prev, refreshing: false }))
        stopEvents?.()
        stopEvents = undefined
        scheduleReconnect()
        if (showToast) {
          ctx.toast.show({
            title: ctx.t("toast.failed"),
            description: err instanceof Error ? err.message : "正在重连额度服务...",
          })
        }
      }
    }

    const updatePreferences = async (nextPrefs: DisplayPreferences) => {
      setSnapshot((prev) => ({ ...prev, preferences: nextPrefs }))
      try {
        const res = await ctx.client.rpc(QuotaRpc).setPreferences(nextPrefs)
        applySnapshot(res)
      } catch {
        scheduleReconnect()
      }
    }

    void syncSnapshot(true)

    const tickTimer = setInterval(() => {
      setNowMs(Date.now())
    }, 30_000)

    const syncTimer = setInterval(() => {
      void syncSnapshot(reconnecting())
    }, 60_000)

    const onFocus = () => {
      if (reconnecting() || !snapshot().updatedAt) {
        void syncSnapshot(true)
      }
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("focus", onFocus)
    }

    onCleanup(() => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      stopEvents?.()
      clearInterval(tickTimer)
      clearInterval(syncTimer)
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("focus", onFocus)
      }
    })

    ctx.add(Command, {
      id: "refresh",
      get title() {
        return ctx.t("command.refresh")
      },
      keywords: "quota balance api deepseek antigravity openrouter siliconflow moonshot opencode 额度 余额",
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

        if (manageMode()) {
          const detected = snap.providers.filter(isProviderActive)
          if (detected.length === 0) {
            rows.push({
              id: "manage-empty",
              label: "暂未检测到可用平台",
              detail: "请先在 OpenCode 绑定 API 或点击刷新",
              icon: "info",
            })
          } else {
            for (const p of detected) {
              const vis = getVisibility(p.id, p.autoShowInPill, snap.preferences)
              const stateText =
                vis === "hidden" ? "○ 已隐藏（点击恢复）" : vis === "list_only" ? "◐ 仅列表显示" : "● 状态栏 + 列表"
              rows.push({
                id: `toggle-${p.id}`,
                label: p.name,
                detail: stateText,
                icon: vis === "hidden" ? "circle-x" : vis === "list_only" ? "info" : "circle-check",
                tone: vis === "hidden" ? undefined : "success",
                run: () => void updatePreferences(cycleVisibility(p.id, snap.preferences)),
              })
            }
          }

          rows.push({
            id: "manage-reset",
            label: "恢复默认显示",
            detail: "全部自动适配",
            icon: "refresh",
            run: () => void updatePreferences({ hiddenProviders: [], pillHiddenProviders: [] }),
          })

          rows.push({
            id: "manage-done",
            label: "完成设置",
            detail: "返回额度视图",
            icon: "circle-check",
            tone: "success",
            run: () => setManageMode(false),
          })
        } else {
          const visible = getVisibleProviders(snap)

          if (visible.length === 0) {
            rows.push({
              id: "quota-empty",
              label: snap.refreshing ? "正在探测已配置的 API..." : "未检测到已配置的额度来源",
              detail: "支持 DeepSeek / OpenRouter / SiliconFlow / Moonshot / AGY / 免费模型",
              icon: "info",
            })
          } else {
            for (const p of visible) {
              if (p.items.length > 0) {
                for (const item of p.items) {
                  const countdown = formatCountdown(item.resetsAt, now)
                  const staleTag = p.stale ? "缓存" : ""
                  const detail = [item.detail, countdown, staleTag].filter(Boolean).join(" · ")
                  rows.push({
                    id: `${p.id}:${item.id}`,
                    label: item.label,
                    detail,
                    icon: toneIcon(item.tone ?? p.tone),
                    tone: item.tone ?? p.tone,
                  })
                }
              } else {
                rows.push({
                  id: `${p.id}:status`,
                  label: p.name,
                  detail: p.error ?? p.summary ?? "暂不可用",
                  icon: toneIcon(p.tone ?? "warning"),
                  tone: p.tone ?? "warning",
                })
              }
            }
          }

          if (reconnecting()) {
            rows.push({
              id: "rpc-reconnecting",
              label: "连接恢复中...",
              detail: "服务重载后将自动重连",
              icon: "refresh",
              tone: "warning",
              run: () => void syncSnapshot(true),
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

          rows.push({
            id: "manage-display",
            label: "自定义显示项",
            detail: "选择状态栏/列表展示内容",
            icon: "sliders",
            run: () => setManageMode(true),
          })
        }

        const pillIcon: IconName = snap.refreshing || reconnecting() ? "refresh" : "window-analytics"
        return {
          icon: pillIcon,
          label: computePillLabel(snap),
          tone: computePillTone(snap),
          title: manageMode() ? "自定义额度显示项" : ctx.t("pill.title"),
          rows,
        }
      },
    })
  },
})
