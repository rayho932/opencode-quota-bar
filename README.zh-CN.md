# opencode-quota

[English](./README.md) | [简体中文](./README.zh-CN.md)

面向 **OpenCode Desktop v2**（`@opencode/plugin`）原生打造的实时 API 剩余额度监控插件。

直接在 OpenCode 输入框上方常驻展示 **DeepSeek 官方余额**、**Antigravity Bridge (`agy`) 剩余窗口额度** 与 **OpenCode 内置免费模型限流状态**——**查看额度 0 token 消耗**。

![opencode-quota 效果预览](./demo.png)

---

## 核心特性

- **输入框常驻实时状态条（`ComposerPill`，0 Token 查看）**
  - 常驻显示在 OpenCode Desktop 输入框上方（例如 `AGY 74% · DS ¥7.00`）。
  - 根据余量自动切换健康色（正常绿 / 低额黄 / 告急红）。
  - 点击即可展开全部额度窗口、重置倒计时、余额构成与**立即刷新额度**按钮。
- **多服务商支持**
  - **DeepSeek 官方余额**：通过 OpenCode v2 官方 API `ctx.integration.connection.resolve("deepseek")` 内存级读取凭证（兜底读取 `DEEPSEEK_API_KEY`），请求 `GET /user/balance`，展示总余额、充值余额与赠送余额。
  - **Antigravity Bridge (`agy`)**：复用 `opencode-antigravity-bridge` 的 `usage.mjs`，展示所有额度窗口的剩余百分比与重置倒计时（如 `Gemini · 5 hours`、`Gemini · 7 days`、`Claude & GPT`）。
  - **OpenCode 内置免费模型**：通过 `ctx.model.list()` 自动发现 `$0` 免费模型，并借助 `ctx.session.hook("http.response")` 零额外请求监听本机今日调用次数（持久化于 `ctx.storage`）、网关 `x-ratelimit-*` 响应头以及 HTTP `429` 冷却倒计时。
- **斜杠命令 & 对话工具**
  - 支持 `/quota` 斜杠命令与命令面板快捷刷新（带 Toast 摘要通知）。
  - 注册 `quota_status` 工具，支持在对话中随时查询（输出带 `█████████░░░ 74%` 文本进度条的 Markdown 报表）。
- **轻量、安全、原生 V2 架构**
  - 采用 OpenCode v2 Server + Typed RPC（`./rpc`）+ Desktop GUI（`./gui-experimental`）前后端推送架构。
  - 内置单飞并发去重（single-flight）、定时轮询（默认 2 分钟）与对话结束后防抖刷新。
  - 零硬编码密钥、不持久化任何 API Key 或 OAuth Token。

---

## 环境要求

- **OpenCode Desktop v2**（`>= 2.4.x`）
- **Node.js** `>= 22.6`
- 可选依赖：
  - 已在 OpenCode 连接 DeepSeek（或配置环境变量 `DEEPSEEK_API_KEY`）
  - 已安装 `agy` CLI 与 `opencode-antigravity-bridge` 插件（用于 Antigravity 额度查询）

---

## 安装与配置

### 方式一：让你的 AI Agent 自动安装（推荐）

直接把下面这段指令发给你的 OpenCode（或任意 Coding Agent）：

```text
帮我安装 OpenCode v2 插件 https://github.com/rayho932/opencode-quota：
1. 将仓库克隆到 ~/.config/opencode/local-plugins/opencode-quota（或我的本地插件目录）。
2. 在插件目录中运行 `npm install && npm run build`。
3. 先备份 ~/.config/opencode/opencode.json，再把插件绝对路径（使用正斜杠）添加到 `plugins` 数组并校验 JSON 合法性。
4. 完成后提醒我在 OpenCode 中执行 `/reload`。
```

### 方式二：手动安装

1. 克隆仓库并构建 Desktop GUI 产物：

```bash
git clone https://github.com/rayho932/opencode-quota.git
cd opencode-quota
npm install
npm run build
```

2. 在 OpenCode 配置文件（`~/.config/opencode/opencode.json`）中注册本地插件目录：

```json
{
  "plugins": [
    "/path/to/opencode-quota"
  ]
}
```

> Windows 建议使用正斜杠路径，例如 `"C:/Users/<你的用户名>/projects/opencode-quota"`。

3. 在 OpenCode 中输入 `/reload`（或重启 OpenCode Desktop）即可生效。

---

## 可选插件参数

可在 `opencode.json` 中按需传入 `options`：

```json
{
  "plugins": [
    {
      "package": "/path/to/opencode-quota",
      "options": {
        "refreshIntervalMs": 120000,
        "deepseekBaseUrl": "https://api.deepseek.com",
        "agyPath": "",
        "bridgeUsageModulePath": ""
      }
    }
  ]
}
```

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `refreshIntervalMs` | `120000` | 后台定时刷新间隔（毫秒，最小 `15000`）。 |
| `deepseekBaseUrl` | `https://api.deepseek.com` | 自定义 DeepSeek API Base URL。 |
| `agyPath` | 自动探测 | 手动指定 `agy` 可执行文件路径（也支持环境变量 `AGY_BIN`）。 |
| `bridgeUsageModulePath` | 自动探测 | 手动指定 `opencode-antigravity-bridge/usage.mjs` 路径。 |

---

## 使用方式

- **常驻状态条**：直接查看输入框上方胶囊；点击展开详情或手动立即刷新。
- **斜杠命令**：输入 `/quota` 立即强制刷新并弹出摘要提示。
- **对话查询**：直接问“还剩多少 API 额度”，Agent 会调用 `quota_status` 返回完整报表。
- **OpenCode Console / Go 账单**：直接按 OpenCode 内置快捷键 **`B`** 即可查看官方余额与订阅限额。

---

## 开发命令

```bash
npm run typecheck   # TypeScript 类型检查
npm run build       # 使用 Vite + SolidJS 构建 dist/gui-experimental.cjs
npm test            # 运行单元测试（node:test）
```

### 目录结构

```text
src/
├── index.ts                 # OpenCode v2 Server 插件（RPC、HTTP 钩子、工具注册）
├── gui.tsx                  # OpenCode Desktop v2 GUI 插件（ComposerPill、/quota）
├── rpc.ts                   # Server 与 GUI 共享的强类型 RPC 契约
├── service.ts               # 单飞防并发缓存与防抖刷新调度器
├── types.ts                 # 快照数据结构、状态条摘要与 Markdown 渲染
└── providers/
    ├── deepseek.ts          # DeepSeek /user/balance 查询器
    ├── antigravity.ts       # Antigravity (agy) 窗口额度查询器
    └── opencode-free.ts     # OpenCode 内置免费模型被动追踪器（今日次数 / 429 / 限流头）
```

---

## 说明

- `./gui-experimental` 依赖 OpenCode v2 实验性 Desktop GUI 插件接口；升级 OpenCode 大版本后如有变动，重新执行 `npm run build` 即可。

## 开源协议

[MIT](./LICENSE)
