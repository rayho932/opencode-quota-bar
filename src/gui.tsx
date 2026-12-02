import { For, Show, createMemo, createSignal, onCleanup } from "solid-js"
import { Command, ComposerPill, Plugin, type IconName } from "@opencode/plugin/gui"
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

function toneColor(tone: PillTone | undefined): string {
  if (tone === "danger") return "var(--icon-critical-base, #ef4444)"
  if (tone === "warning") return "var(--icon-warning-base, #eab308)"
  if (tone === "success") return "var(--icon-success-base, #22c55e)"
  return "currentColor"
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
  if (prefs.pillHiddenProviders.includes(providerId)) return "list_only"
  const pinned = prefs.pillPinnedProviders ?? []
  if (!autoShowInPill && !pinned.includes(providerId)) return "list_only"
  return "pill_and_list"
}

function cycleVisibility(
  providerId: string,
  autoShowInPill: boolean,
  prefs: DisplayPreferences,
): DisplayPreferences {
  const current = getVisibility(providerId, autoShowInPill, prefs)
  const hidden = new Set(prefs.hiddenProviders)
  const pillHidden = new Set(prefs.pillHiddenProviders)
  const pillPinned = new Set(prefs.pillPinnedProviders ?? [])

  if (current === "pill_and_list") {
    hidden.delete(providerId)
    pillPinned.delete(providerId)
    pillHidden.add(providerId)
  } else if (current === "list_only") {
    pillHidden.delete(providerId)
    pillPinned.delete(providerId)
    hidden.add(providerId)
  } else {
    hidden.delete(providerId)
    pillHidden.delete(providerId)
    if (!autoShowInPill) pillPinned.add(providerId)
  }

  return {
    hiddenProviders: Array.from(hidden),
    pillHiddenProviders: Array.from(pillHidden),
    pillPinnedProviders: Array.from(pillPinned),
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
        const pillIcon: IconName = snap.refreshing || reconnecting() ? "refresh" : "window-analytics"
        return {
          icon: pillIcon,
          label: computePillLabel(snap),
          tone: computePillTone(snap),
          title: ctx.t("pill.title"),
        }
      },
      menu: () => {
        const [manageMode, setManageMode] = createSignal(false)

        const visibleProviderIds = createMemo(() => getVisibleProviders(snapshot()).map((p) => p.id))
        const detectedProviderIds = createMemo(() =>
          snapshot()
            .providers.filter(isProviderActive)
            .map((p) => p.id),
        )

        const findProvider = (id: string) => snapshot().providers.find((p) => p.id === id)

        return (
          <div
            style={{
              display: "flex",
              "flex-direction": "column",
              gap: "8px",
              padding: "6px 8px",
              "font-size": "12px",
              "line-height": "1.4",
            }}
          >
            {/* Header */}
            <div
              style={{
                display: "flex",
                "align-items": "center",
                "justify-content": "space-between",
                gap: "8px",
                "padding-bottom": "6px",
                "border-bottom": "1px solid rgba(128, 128, 128, 0.2)",
              }}
            >
              <span style={{ "font-weight": "600", "font-size": "12px" }}>
                {manageMode() ? "自定义显示项" : ctx.t("pill.title")}
              </span>
              <div style={{ display: "flex", "align-items": "center", gap: "2px" }}>
                <ctx.ui.IconButton
                  icon="refresh"
                  size="small"
                  label={ctx.t("command.refresh")}
                  busy={snapshot().refreshing}
                  onClick={() => void triggerRefresh(false)}
                />
                <ctx.ui.IconButton
                  icon="sliders"
                  size="small"
                  label="自定义显示项"
                  pressed={manageMode()}
                  onClick={() => setManageMode((v) => !v)}
                />
              </div>
            </div>

            {/* Content */}
            <Show
              when={!manageMode()}
              fallback={
                <div style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
                  <div style={{ opacity: "0.65", "font-size": "11px" }}>
                    点击右侧按钮连续切换，不关闭窗口：
                  </div>

                  <Show
                    when={detectedProviderIds().length > 0}
                    fallback={
                      <div style={{ opacity: "0.7", padding: "6px 0" }}>
                        暂未检测到可用平台，请先绑定 API 或点击右上角刷新。
                      </div>
                    }
                  >
                    <For each={detectedProviderIds()}>
                      {(id) => {
                        const provider = () => findProvider(id)
                        const visibility = () => {
                          const p = provider()
                          return p ? getVisibility(p.id, p.autoShowInPill, snapshot().preferences) : "hidden"
                        }
                        const stateLabel = () => {
                          const vis = visibility()
                          if (vis === "hidden") return "○ 已隐藏"
                          if (vis === "list_only") return "◐ 仅列表"
                          return "● 状态栏+列表"
                        }
                        return (
                          <div
                            style={{
                              display: "flex",
                              "align-items": "center",
                              "justify-content": "space-between",
                              gap: "8px",
                              padding: "2px 0",
                            }}
                          >
                            <span
                              style={{
                                overflow: "hidden",
                                "text-overflow": "ellipsis",
                                "white-space": "nowrap",
                                opacity: visibility() === "hidden" ? "0.55" : "1",
                              }}
                            >
                              {provider()?.name ?? id}
                            </span>
                            <ctx.ui.Button
                              size="small"
                              variant={visibility() === "hidden" ? "ghost-muted" : "neutral"}
                              onClick={() => {
                                const p = provider()
                                if (!p) return
                                void updatePreferences(
                                  cycleVisibility(p.id, p.autoShowInPill, snapshot().preferences),
                                )
                              }}
                            >
                              {stateLabel()}
                            </ctx.ui.Button>
                          </div>
                        )
                      }}
                    </For>
                  </Show>

                  <div
                    style={{
                      display: "flex",
                      "align-items": "center",
                      "justify-content": "space-between",
                      gap: "8px",
                      "padding-top": "6px",
                      "border-top": "1px solid rgba(128, 128, 128, 0.2)",
                    }}
                  >
                    <ctx.ui.Button
                      size="small"
                      variant="ghost-muted"
                      onClick={() =>
                        void updatePreferences({
                          hiddenProviders: [],
                          pillHiddenProviders: [],
                          pillPinnedProviders: [],
                        })
                      }
                    >
                      恢复默认
                    </ctx.ui.Button>
                    <ctx.ui.Button size="small" variant="contrast" onClick={() => setManageMode(false)}>
                      完成
                    </ctx.ui.Button>
                  </div>
                </div>
              }
            >
              <div style={{ display: "flex", "flex-direction": "column", gap: "8px" }}>
                <Show
                  when={visibleProviderIds().length > 0}
                  fallback={
                    <div style={{ opacity: "0.7", padding: "6px 0" }}>
                      {snapshot().refreshing
                        ? "正在探测已配置的 API..."
                        : "未检测到已配置的额度来源（支持 DeepSeek / OpenRouter / SiliconFlow / Moonshot / AGY / 免费模型）"}
                    </div>
                  }
                >
                  <For each={visibleProviderIds()}>
                    {(providerId) => {
                      const p = () => findProvider(providerId)
                      const itemIds = createMemo(() => (p()?.items ?? []).map((item) => item.id))
                      const findItem = (itemId: string) => p()?.items.find((item) => item.id === itemId)
                      return (
                        <Show when={p()}>
                          {(provider) => (
                            <div style={{ display: "flex", "flex-direction": "column", gap: "6px" }}>
                              <Show
                                when={itemIds().length > 0}
                                fallback={
                                  <div
                                    style={{
                                      display: "flex",
                                      "align-items": "center",
                                      "justify-content": "space-between",
                                      gap: "8px",
                                    }}
                                  >
                                    <div style={{ display: "flex", "align-items": "center", gap: "6px", "min-width": "0" }}>
                                      <span
                                        style={{
                                          color: toneColor(provider().tone ?? "warning"),
                                          display: "inline-flex",
                                          "flex-shrink": "0",
                                        }}
                                      >
                                        <ctx.ui.Icon name={toneIcon(provider().tone ?? "warning")} size="small" />
                                      </span>
                                      <span style={{ "font-weight": "500" }}>{provider().name}</span>
                                    </div>
                                    <span style={{ opacity: "0.72", "font-size": "11px" }}>
                                      {provider().error ?? provider().summary ?? "暂不可用"}
                                    </span>
                                  </div>
                                }
                              >
                                <For each={itemIds()}>
                                  {(itemId) => {
                                    const item = () => findItem(itemId)
                                    const itemTone = () => item()?.tone ?? provider().tone
                                    const detailText = () => {
                                      const cur = item()
                                      if (!cur) return ""
                                      const countdown = formatCountdown(cur.resetsAt, nowMs())
                                      const staleTag = provider().stale ? "缓存" : ""
                                      return [cur.detail, countdown, staleTag].filter(Boolean).join(" · ")
                                    }
                                    const pct = () => {
                                      const val = item()?.remainingPct
                                      return val != null ? Math.max(0, Math.min(100, val)) : null
                                    }
                                    return (
                                      <div style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                                        <div
                                          style={{
                                            display: "flex",
                                            "align-items": "center",
                                            "justify-content": "space-between",
                                            gap: "8px",
                                          }}
                                        >
                                          <div
                                            style={{
                                              display: "flex",
                                              "align-items": "center",
                                              gap: "6px",
                                              "min-width": "0",
                                            }}
                                          >
                                            <span
                                              style={{
                                                color: toneColor(itemTone()),
                                                display: "inline-flex",
                                                "flex-shrink": "0",
                                              }}
                                            >
                                              <ctx.ui.Icon name={toneIcon(itemTone())} size="small" />
                                            </span>
                                            <span
                                              style={{
                                                "font-weight": "500",
                                                overflow: "hidden",
                                                "text-overflow": "ellipsis",
                                                "white-space": "nowrap",
                                              }}
                                            >
                                              {item()?.label ?? ""}
                                            </span>
                                          </div>
                                          <span
                                            style={{
                                              opacity: "0.75",
                                              "font-size": "11px",
                                              "white-space": "nowrap",
                                              "font-variant-numeric": "tabular-nums",
                                            }}
                                          >
                                            {detailText()}
                                          </span>
                                        </div>

                                        <Show when={pct() !== null}>
                                          <div
                                            style={{
                                              height: "3px",
                                              "border-radius": "999px",
                                              background: "rgba(128, 128, 128, 0.2)",
                                              overflow: "hidden",
                                            }}
                                          >
                                            <div
                                              style={{
                                                height: "100%",
                                                width: `${pct() ?? 0}%`,
                                                background: toneColor(itemTone()),
                                                transition: "width 180ms ease",
                                              }}
                                            />
                                          </div>
                                        </Show>
                                      </div>
                                    )
                                  }}
                                </For>
                              </Show>
                            </div>
                          )}
                        </Show>
                      )
                    }}
                  </For>
                </Show>

                <Show when={reconnecting()}>
                  <div
                    style={{
                      display: "flex",
                      "align-items": "center",
                      "justify-content": "space-between",
                      gap: "8px",
                      padding: "4px 6px",
                      "border-radius": "6px",
                      background: "rgba(234, 179, 8, 0.12)",
                    }}
                  >
                    <span style={{ color: toneColor("warning"), "font-size": "11px" }}>连接恢复中...</span>
                    <ctx.ui.Button size="small" variant="ghost" onClick={() => void syncSnapshot(true)}>
                      重连
                    </ctx.ui.Button>
                  </div>
                </Show>

                {/* Footer */}
                <div
                  style={{
                    display: "flex",
                    "align-items": "center",
                    "justify-content": "space-between",
                    gap: "8px",
                    "padding-top": "6px",
                    "border-top": "1px solid rgba(128, 128, 128, 0.2)",
                    "font-size": "11px",
                    opacity: "0.75",
                  }}
                >
                  <span style={{ "font-variant-numeric": "tabular-nums" }}>
                    {snapshot().refreshing
                      ? "正在刷新..."
                      : `上次刷新 ${formatTimeHHMMSS(snapshot().updatedAt)}`}
                  </span>
                  <span>/quota</span>
                </div>
              </div>
            </Show>
          </div>
        )
      },
    })
  },
})
