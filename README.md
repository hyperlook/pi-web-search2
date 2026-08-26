# pi-web-search2

Provider-native web search and URL context extension for [pi](https://github.com/earendil-works/pi-coding-agent).

支持 Google Gemini、Google Antigravity、xAI / Grok、OpenAI 以及 Anthropic 的原生模型联网搜索，并在 Gemini 模型下提供独占的多模态 / URL 上下文分析工具。

---

## ✨ 特性 (Features)

- **原生提供商联网搜索 (`web_search`)**：无需第三方搜索 API Key（如 Tavily / Serper），直接复用各大模型厂商的原生 Grounding / Web Search 能力。
- **xAI / Grok 搜索增强**：原生调用 xAI Responses API，同时启用 `web_search` 和 `x_search`（支持 X / Twitter 实时社交资讯与全网内容搜索），自动提取并解析内联引用与数据源。
- **Google & Antigravity 搜索改进**：
  - 支持 Google Gemini 原生 Google Search Grounding。
  - **支持 Antigravity 免费配额通道**：直接复用 Pi 内置的 Antigravity OAuth 凭证（通过 `/login antigravity`），主模型可随意选择（如 Claude / GPT），搜索单独走 Gemini 3.7 Flash 免费配额，零额外 API 开销。
- **Gemini 独占 URL Context 分析 (`url_context`)**：支持一次性解析多达 20 个公开 URL（网页、文档、图片以及 YouTube 视频理解），并在非 Gemini 模型下自动动态隐藏工具以节省 Token。
- **独立搜索模型路由**：可通过 `~/.pi/agent/web-search.json` 指定专用的搜索模型，避免意外的高昂 API 费用。

---

## 🛠️ 支持的工具 (Tools)

### 1. `web_search`

根据当前模型或独立配置文件自动调用对应的原生搜索 API：

| 提供商 (Provider) | 搜索实现 (Search Implementation) | 特性说明 |
|---|---|---|
| **Google Gemini** | Grounding with Google Search | 原生 Google 检索与引用增强 |
| **Google Antigravity** | Gemini 3.7 Flash Grounding (OAuth) | 免 API Key，走 Pi 内置 Antigravity 授权通道 |
| **xAI / Grok** | Responses API `web_search` + `x_search` | 支持网页搜索与 X (Twitter) 实时动态检索 |
| **OpenAI / Codex** | Responses API `web_search_call` | 结构化搜索与内联引用 |
| **Anthropic** | Messages API Web Search | 原生 Claude 搜索支持 |

> 💡 支持在查询时传入最多 20 个附加 URL 同时进行检索与内容对照分析。

### 2. `url_context` (Gemini 专属)

深度分析最多 20 个公开 URL（网页内容、在线文档、图片及 YouTube 视频原生解析）。
- 当主对话使用非 Gemini 模型时，该工具会自动从活动工具列表中移除，切换回 Gemini 时自动恢复。

---

## 📦 安装 (Installation)

```bash
pi install git:github.com/hyperlook/pi-web-search2
```

或者本地加载：
```bash
pi -e ./path/to/pi-web-search
```

---

## ⚙️ 配置与使用 (Configuration & Usage)

### 默认模式（随当前模型）

无需任何额外配置。在 Pi 中切换到受支持的模型后，`web_search` 将自动使用当前提供商的原生搜索能力。
例如使用 Grok 时会自动走 xAI 凭据，使用 Gemini 时自动走 Google 凭据。

---

### 独立专用搜索模型配置

如果你想在主对话使用任一模型（如 `claude-3-7-sonnet` 或 `gpt-4o`），而将联网搜索单独路由给速度更快、成本更低或具备专属优势的模型，可在 `~/.pi/agent/web-search.json` 中进行配置：

#### 方案 A：使用 Antigravity / Gemini 3.7 Flash（推荐，免费配额）

主对话模型可以使用任何模型，搜索单独走 Pi 内置的 Antigravity 免费配额：

```json
{
  "provider": "antigravity",
  "model": "gemini-3.7-flash-tiered"
}
```

> **使用前提**：在 Pi 中运行 `/login antigravity` 完成授权即可，无需额外 API Key，跨平台支持 macOS / Linux / Windows。

#### 方案 B：使用 xAI / Grok（实时社交与网页搜索）

```json
{
  "provider": "xai",
  "model": "grok-4.6"
}
```

#### 方案 C：使用 OpenAI / GPT

```json
{
  "provider": "openai",
  "model": "gpt-5.1"
}
```

#### 方案 D：使用 Google Gemini

```json
{
  "provider": "google",
  "model": "gemini-2.5-flash"
}
```

> **注意**：如果配置文件存在，`web_search` 将优先使用配置的模型。若配置的模型不可用或当前模型不支持原生搜索，工具将返回明确错误提示，绝不静默跨模型扣费。

---

## 🧪 测试 (Testing)

```bash
# 复制环境变量模板
cp .env.example .env

# 运行单元测试
npm test

# 运行实际搜索测试
npm run test:real:web-search

# 运行 URL Context 测试
npm run test:real:url-context
```

---

## 📄 开源协议 (License)

MIT

