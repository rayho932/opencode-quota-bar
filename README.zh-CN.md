# opencode-quota-bar

[English](./README.md) | [简体中文](./README.zh-CN.md)

**OpenCode Desktop v2** 输入框常驻 API 实时剩余额度状态条插件，**查看 0 Token 消耗**。

![opencode-quota-bar 效果预览](./demo.png)

## 效果

- **输入框上方常驻状态条**（如 `AGY 74% · DS ¥7.00 · OR $12.50`），按余量自动切换绿 / 黄 / 红状态色。
- **自动适配已配置的 API**（未配置的自动隐藏）：内置 **DeepSeek**、**OpenRouter**、**SiliconFlow 硅基流动**、**Moonshot (Kimi)**、**Antigravity (`agy`)**、**OpenCode 免费模型**，自动捕获 OpenAI / Anthropic / Groq 等任意平台的限流头，也支持接入**任意自定义余额接口**。
- **界面内自由开关**：点开状态条里的 **「自定义显示项」** 即可切换每个平台的显示状态，或输入 `/quota` 立即刷新。

## Antigravity 轮询（安全默认）

AGY 额度是通过官方 CLI 读取的（`agy -p "/usage" --output-format json`），不走 HTTP、也不依赖 bridge。为避免看起来像自动化循环，它按慢速节奏刷新，中间复用上次成功的快照：

- `antigravityRefreshIntervalMs` — 默认 `1800000`（30 分钟），最小 `60000`
- `antigravityAutoRefresh: false` — 完全关闭后台刷新，只在 `/quota` 和 `quota_status({ refresh: true })` 时启动 `agy`

```json
{
  "plugins": [
    {
      "package": "github:rayho932/opencode-quota-bar#main",
      "options": { "antigravityRefreshIntervalMs": 1800000 }
    }
  ]
}
```

其他平台（DeepSeek、OpenRouter 等）仍按 `refreshIntervalMs` 正常刷新。

## 安装

### 一条命令安装（推荐）

```sh
opencode plugin add github:rayho932/opencode-quota-bar#main
```

### 或者直接发给 OpenCode 安装

```text
运行 `opencode plugin add github:rayho932/opencode-quota-bar#main` 安装额度插件，装完提醒我执行 `/reload`。
```

### 或者手动写入 `~/.config/opencode/opencode.json`

```json
{
  "plugins": ["github:rayho932/opencode-quota-bar#main"]
}
```

安装完成后在 OpenCode 中输入 `/reload` 即可生效。

<details>
<summary>可选：接入自定义中转站 / 余额接口</summary>

```json
{
  "plugins": [
    {
      "package": "github:rayho932/opencode-quota-bar#main",
      "options": {
        "refreshIntervalMs": 120000,
        "customProviders": [
          {
            "id": "my-relay",
            "name": "我的中转站",
            "shortName": "中转",
            "url": "https://api.example.com/v1/dashboard/billing/credit_grants",
            "apiKeyEnv": "MY_RELAY_API_KEY",
            "valuePath": "total_available",
            "prefix": "$"
          }
        ]
      }
    }
  ]
}
```

</details>
