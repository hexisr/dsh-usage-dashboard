# DSH Usage Dashboard

一个只在本机运行的 token / 花费看板，读取 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的 `.zstd` 会话日志，按天汇总输入、缓存命中、输出 token 和估算费用。

没有数据库、没有前端框架、没有外部 CDN，也不会上传任何数据。

![dashboard](screenshot.png)

## 基于什么 / 实现了什么

**基于**：DSH 在 `~/.dsh` 下保存的 `.zstd` 会话日志（JSON Lines，多帧 zstd）；Node.js 内置的 `node:zlib`、`node:http` 和 Canvas 2D。

**实现**：

- 递归扫描 `DSH_HOME` 下的 `.zstd` 文件，跳过 `node_modules` / `dsh-runtimes` / `attachments`；
- 解码多帧 zstd，逐行解析 `usage`（`inputTokens` / `cacheReadTokens` / `outputTokens`）；
- 按本地日期聚合请求数、token 和费用；
- 按高峰 / 空闲时段套用价格表（默认 DeepSeek 列表价，CNY / 1M tokens）；
- 提供 `/api/usage` JSON 和一个零依赖的 Canvas 看板；
- 30 秒缓存 + 手动刷新，默认只监听 `127.0.0.1`。

> 费用是按价格表**估算**，不是账单；实际扣费以平台为准。

---

## 快速开始

需要 Node.js **22.13+**（要 `zstdDecompressSync`）。

```bash
npm start
# http://127.0.0.1:3300/
```

默认读取 `~/.dsh`。Windows 下就是 `C:\Users\<you>\.dsh`。

自定义：

```powershell
$env:DSH_HOME = "D:\dsh\.dsh"
$env:PORT = "3300"
$env:HOST = "127.0.0.1"
npm start
```

```bash
DSH_HOME=/home/me/.dsh PORT=3300 npm start
```

---

## 价格表

默认价格在 `src/scan.mjs` 的 `DEFAULT_PRICING` 里，按 DeepSeek 公开列表价（CNY / 1M tokens）：

| 时段 | 缓存命中 | 缓存未命中 | 输出 |
|---|---|---|---|
| 空闲 | 0.02 | 1.0 | 4.0 |
| 高峰 | 0.04 | 2.0 | 8.0 |

高峰默认是工作日 `09:00–12:00`、`14:00–18:00`（本地时区）。

要覆盖，写一个 JSON 并设置 `PRICING_FILE`：

```json
{
  "currency": "CNY",
  "unit": "per_million_tokens",
  "peakHours": [[9, 12], [14, 18]],
  "default": {
    "offpeak": { "cacheHit": 0.02, "cacheMiss": 1.0, "output": 4.0 },
    "peak": { "cacheHit": 0.04, "cacheMiss": 2.0, "output": 8.0 }
  },
  "models": {
    "my-relay-model": {
      "offpeak": { "cacheHit": 0.5, "cacheMiss": 3.0, "output": 9.0 },
      "peak": { "cacheHit": 1.0, "cacheMiss": 6.0, "output": 18.0 }
    }
  }
}
```

```powershell
$env:PRICING_FILE = ".\pricing.json"
npm start
```

---

## 接口

`GET /api/usage` 返回：

```json
{
  "ok": true,
  "dshHome": "C:\\Users\\me\\.dsh",
  "files": 12,
  "messages": 345,
  "summary": {
    "today": "2026-12-09",
    "todayTokens": 123456,
    "todayCost": 0.42,
    "last7Tokens": 1234567,
    "last7Cost": 3.21,
    "totalTokens": 9876543,
    "totalCost": 21.5
  },
  "days": [{ "date": "2026-12-09", "input": 1, "cacheRead": 2, "output": 3, "tokens": 6, "cost": 0.01, "requests": 4 }],
  "models": [{ "model": "deepseek-flash", "tokens": 6, "cost": 0.01, "requests": 4 }],
  "pricing": { "currency": "CNY", "unit": "per_million_tokens" }
}
```

`GET /healthz` 返回 `{"ok":true}`。

---

## 测试

```bash
npm test
```

覆盖：

- 高峰 / 空闲单价；
- 多天聚合；
- 多帧 zstd 解码。

---

## 安全与限制

- 默认只监听 `127.0.0.1:3300`，没有登录；**不要直接暴露到公网**。需要远程看就用 SSH 隧道：
  ```bash
  ssh -N -L 3300:127.0.0.1:3300 <user>@<server>
  ```
- 只读 `.zstd` 日志，不修改 DSH 数据。
- 只统计带 `usage` 的日志行；工具调用、系统事件等不计费。
- 多用户 / 多账号共用一个 `~/.dsh` 时，数字会合并。
- 日志轮转/删除后，历史总量会随之减少；看板不是永久账本。
- 价格表是估算；模型名未命中 `models` 时回退到 `default`。

---

## 引用与第三方

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)：日志格式与会话来源；本仓库不打包 DSH。
- [Node.js](https://nodejs.org/)（MIT）：运行时和 `zstd` / `http` 模块。
- 本项目与 DeepSeek 官方无隶属或背书关系。

## License

MIT
