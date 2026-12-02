# @rayho932/opencode-quota

[English](./README.md) | [简体中文](./README.zh-CN.md)

面向 **OpenCode Desktop v2**（`@opencode/plugin`）原生打造的通用实时 API 剩余额度监控插件。

自动适配你正在使用的各类 API（内置 **DeepSeek**、**OpenRouter**、**SiliconFlow 硅基流动**、**Moonshot / Kimi**、**Antigravity (`agy`)**、**OpenCode 内置免费模型**、**全平台通用限流头被动监听**，并支持在配置中接入**任意中转站 / 自定义余额接口**）——常驻 OpenCode 输入框上方，**查看额度 0 token 消耗**。

![opencode-quota 效果预览](./demo.png)

---

## 核心特性

- **输入框常驻状态条（`ComposerPill`，0 Token 查看）**
  - 实时显示各平台余量（如 `AGY 74% · DS ¥7.00 · OR $12.50`），按余量自动切换健康色（绿 / 黄 / 红）。
  - **界面内自由开关显示项**：点击弹窗底部的 **「自定义显示项」**，即可一键切换每个平台的展示方式（`状态栏 + 列表` / `仅列表显示` / `隐藏`），自动持久化保存。
- **自动适配多平台（未配置自动隐藏，零冗余）**
  - **主流余额 API 开箱即用**：DeepSeek、OpenRouter、SiliconFlow（硅基流动）、Moonshot（Kimi），自动通过 OpenCode 原生凭证接口或环境变量在内存中读取，零配置即用。
  - **Antigravity Bridge (`agy`)**：实时展示各额度窗口剩余百分比与重置倒计时。
  - **OpenCode 内置免费模型**：零额外请求统计今日调用次数、捕获网关限流头与 HTTP `429` 冷却倒计时。
  - **全平台被动限流追踪**：自动监听 OpenAI、Anthropic、Groq、Google 等任意模型响应中的 `x-ratelimit-*` / `anthropic-ratelimit-*` 与 `429 Retry-After`，无需额外 API 请求。
  - **自定义 HTTP 余额端点**：支持在 `opencode.json` 用几行 JSON 接入任意 OneAPI / NewAPI 中转站或自建余额接口。
- **高可用与安全**
  - 服务重载时自动指数退避重连，瞬时网络/连接抖动自动保留最近有效缓存不闪烁；绝不记录或落盘任何 API Key。
  - 同时支持 `/quota` 斜杠命令与 `quota_status` 对话查询工具（带进度条）。

---

## 安装方式

### 方式一：一条命令直装（最快）

```sh
opencode plugin add github:rayho932/opencode-quota#main
```

*（仓库已内置构建好的 `dist/gui-experimental.cjs`，直装即可生效。）*

### 方式二：让你的 AI Agent 自动安装

直接把下面这段指令发给 OpenCode（或任意 Coding Agent）：

```text
帮我安装 OpenCode v2 插件 https://github.com/rayho932/opencode-quota：
1. 运行 `opencode plugin add github:rayho932/opencode-quota#main`（或克隆到本地目录、运行 `npm install && npm run build`，先备份 ~/.config/opencode/opencode.json 后把正斜杠绝对路径加入 `plugins` 数组）。
2. 完成后提醒我在 OpenCode 中执行 `/reload`。
```

### 方式三：手动本地安装

```bash
git clone https://github.com/rayho932/opencode-quota.git
cd opencode-quota
npm install
npm run build
```

在 `~/.config/opencode/opencode.json` 中注册插件目录：

```json
{
  "plugins": [
    "/path/to/opencode-quota"
  ]
}
```

然后在 OpenCode 中输入 `/reload` 即可生效。

---

## 自定义配置与接入其他 API

内置平台无需配置即可自动识别。如需指定显示项，或接入任意其他中转站 / 余额 API，在 `opencode.json` 传入 `options` 即可：

```json
{
  "plugins": [
    {
      "package": "github:rayho932/opencode-quota#main",
      "options": {
        "refreshIntervalMs": 120000,
        "disabledProviders": [],
        "pillProviders": ["antigravity", "deepseek", "openrouter"],
        "customProviders": [
          {
            "id": "my-relay",
            "name": "我的中转站",
            "shortName": "中转",
            "url": "https://api.example.com/v1/dashboard/billing/credit_grants",
            "apiKeyEnv": "MY_RELAY_API_KEY",
            "valuePath": "total_available",
            "prefix": "$",
            "warnBelow": 5,
            "dangerBelow": 1
          }
        ]
      }
    }
  ]
}
```

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `refreshIntervalMs` | `120000` | 后台轮询间隔（毫秒，最小 `15000`）。 |
| `enabledProviders` | 全部 | 白名单，仅启用指定平台 ID（如 `["deepseek", "openrouter"]`）。 |
| `disabledProviders` | `[]` | 黑名单，禁用指定平台 ID。 |
| `pillProviders` | 自动 | 指定哪些平台显示在紧凑顶部状态栏。 |
| `customProviders` | `[]` | 声明式自定义 HTTP 余额端点列表（`valuePath` 支持点路径，如 `data.balance`）。 |
| `deepseekBaseUrl` / `openrouterBaseUrl` / `siliconflowBaseUrl` / `moonshotBaseUrl` | 官方地址 | 覆盖内置余额平台的 Base URL。 |
| `agyPath` / `bridgeUsageModulePath` | 自动探测 | 手动指定 `agy` 可执行文件或桥接 `usage.mjs` 路径。 |

内置平台 ID：`antigravity`、`deepseek`、`openrouter`、`siliconflow`、`moonshot`、`opencode-free`、`ratelimit:<providerID>`、`custom:<id>`。

---

## 使用方式

- **常驻状态条**：点击输入框上方胶囊查看明细、手动刷新，或点击 **「自定义显示项」** 自由选择显示哪些平台。
- **斜杠命令**：输入 `/quota` 立即强制刷新。
- **对话查询**：直接问“还剩多少 API 额度”（调用 `quota_status`）。
- **OpenCode 官方 Console / Go 账单**：直接按快捷键 **`B`** 查看。

---

## 开发命令

```bash
npm run typecheck   # TypeScript 类型检查
npm run build       # 构建 dist/gui-experimental.cjs
npm test            # 运行单元测试
```

## 开源协议

[MIT](./LICENSE)
