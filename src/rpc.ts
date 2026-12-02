import type { Rpc } from "@opencode/plugin/rpc"

const detailItemSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    detail: { type: "string" },
    remainingPct: { type: ["number", "null"] },
    resetsAt: { type: ["string", "null"] },
    tone: { type: "string", enum: ["success", "warning", "danger"] },
  },
  required: ["id", "label", "detail"],
  additionalProperties: true,
} as const

const providerSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    name: { type: "string" },
    shortName: { type: "string" },
    kind: { type: "string", enum: ["window", "balance", "free", "ratelimit", "custom"] },
    status: { type: "string", enum: ["ok", "unconfigured", "unavailable", "rate_limited", "error"] },
    summary: { type: "string" },
    tone: { type: "string", enum: ["success", "warning", "danger"] },
    items: { type: "array", items: detailItemSchema },
    error: { type: ["string", "null"] },
    autoShowInPill: { type: "boolean" },
    stale: { type: "boolean" },
  },
  required: ["id", "name", "shortName", "kind", "status", "summary", "items", "error", "autoShowInPill"],
  additionalProperties: true,
} as const

const preferencesSchema = {
  type: "object",
  properties: {
    hiddenProviders: { type: "array", items: { type: "string" } },
    pillHiddenProviders: { type: "array", items: { type: "string" } },
    pillPinnedProviders: { type: "array", items: { type: "string" } },
  },
  required: ["hiddenProviders", "pillHiddenProviders"],
  additionalProperties: true,
} as const

const snapshotSchema = {
  type: "object",
  properties: {
    version: { type: "number" },
    updatedAt: { type: ["string", "null"] },
    refreshing: { type: "boolean" },
    providers: { type: "array", items: providerSchema },
    preferences: preferencesSchema,
  },
  required: ["version", "updatedAt", "refreshing", "providers", "preferences"],
  additionalProperties: true,
} as const

const emptyObjectSchema = {
  type: "object",
  additionalProperties: true,
} as const

export const QuotaRpc = {
  id: "opencode-quota",
  methods: {
    getSnapshot: {
      input: emptyObjectSchema,
      output: snapshotSchema,
    },
    refresh: {
      input: emptyObjectSchema,
      output: snapshotSchema,
    },
    setPreferences: {
      input: preferencesSchema,
      output: snapshotSchema,
    },
  },
  events: {
    updated: {
      schema: snapshotSchema,
    },
  },
} as const satisfies Rpc.Definition
