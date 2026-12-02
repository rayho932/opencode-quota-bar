import { Rpc } from "@opencode/plugin/rpc"

const balanceSchema = {
  type: "object",
  properties: {
    currency: { type: "string" },
    total: { type: "string" },
    granted: { type: "string" },
    toppedUp: { type: "string" },
  },
  required: ["currency", "total", "granted", "toppedUp"],
  additionalProperties: false,
} as const

const deepseekSchema = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "unconfigured", "error"] },
    isAvailable: { type: "boolean" },
    balances: { type: "array", items: balanceSchema },
    summary: { type: "string" },
    error: { type: ["string", "null"] },
  },
  required: ["status", "isAvailable", "balances", "summary", "error"],
  additionalProperties: false,
} as const

const windowSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    remainingPct: { type: ["number", "null"] },
    usedPct: { type: ["number", "null"] },
    resetsAt: { type: ["string", "null"] },
    spanSeconds: { type: ["number", "null"] },
  },
  required: ["name", "remainingPct", "usedPct", "resetsAt", "spanSeconds"],
  additionalProperties: false,
} as const

const antigravitySchema = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "unavailable", "error"] },
    windows: { type: "array", items: windowSchema },
    lowestRemainingPct: { type: ["number", "null"] },
    summary: { type: "string" },
    error: { type: ["string", "null"] },
  },
  required: ["status", "windows", "lowestRemainingPct", "summary", "error"],
  additionalProperties: false,
} as const

const opencodeFreeSchema = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "rate_limited", "unavailable"] },
    freeModelCount: { type: "number" },
    requestsToday: { type: "number" },
    lastModel: { type: ["string", "null"] },
    rateLimitedUntil: { type: ["string", "null"] },
    remainingHeader: { type: ["number", "null"] },
    limitHeader: { type: ["number", "null"] },
    summary: { type: "string" },
    note: { type: "string" },
  },
  required: [
    "status",
    "freeModelCount",
    "requestsToday",
    "lastModel",
    "rateLimitedUntil",
    "remainingHeader",
    "limitHeader",
    "summary",
    "note",
  ],
  additionalProperties: false,
} as const

const snapshotSchema = {
  type: "object",
  properties: {
    updatedAt: { type: ["string", "null"] },
    refreshing: { type: "boolean" },
    deepseek: deepseekSchema,
    antigravity: antigravitySchema,
    opencodeFree: opencodeFreeSchema,
  },
  required: ["updatedAt", "refreshing", "deepseek", "antigravity", "opencodeFree"],
  additionalProperties: false,
} as const

const emptyObjectSchema = {
  type: "object",
  additionalProperties: false,
} as const

export const QuotaRpc = Rpc.define({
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
  },
  events: {
    updated: {
      schema: snapshotSchema,
    },
  },
})
