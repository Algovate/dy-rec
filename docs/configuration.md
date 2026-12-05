# 配置说明

配置文件供 `batch` 和 `watch` 使用。`record` 和 `download` 接受命令行参数，并支持通过 `DY_CAPTURE_COOKIES` 提供 Cookie。

## 位置与加载规则

| 场景 | 行为 |
|---|---|
| 默认路径 | `config/config.json` |
| 未传 `-c` 且默认文件不存在 | 自动生成示例配置（空房间列表） |
| 显式传 `-c` 但文件不存在 | 报错退出 |
| 显式传 `-c` | 必须为可解析的 JSON，且通过字段校验 |

## 示例

```json
{
  "mode": "hybrid",
  "output": {
    "dir": "./output/recordings",
    "format": "fmp4",
    "segmentDuration": 3600,
    "segmentEnabled": false
  },
  "recording": {
    "quality": "origin",
    "reconnect": true,
    "maxRetries": 3,
    "retryDelay": 5000
  },
  "watch": {
    "enabled": false,
    "interval": 60,
    "autoStart": true
  },
  "rooms": [
    {
      "url": "https://live.douyin.com/379595210124",
      "quality": "origin",
      "enabled": true
    }
  ],
  "api": {
    "cookies": "",
    "proxy": null
  },
  "browser": {
    "headless": true
  }
}
```

## 字段说明

### `mode`

检测模式，可选 `hybrid`、`api`、`browser`，默认 `hybrid`。语义与命令行 `-m` 一致。

### `output`

| 字段 | 说明 | 默认 |
|---|---|---|
| `dir` | 录制输出目录 | `./output/recordings` |
| `format` | 输出格式：`mp4`、`ts`、`fmp4` | `fmp4` |
| `segmentDuration` | 分段时长（秒） | `3600` |
| `segmentEnabled` | 是否启用分段 | `false` |

### `recording`

| 字段 | 说明 | 默认 |
|---|---|---|
| `quality` | API 检测画质：`origin`、`uhd`、`hd`、`sd`、`ld` | `origin` |
| `reconnect` | 录制会话中断后是否自动重连 | `true` |
| `maxRetries` | 会话内最大重连次数，取非负安全整数 | `3` |
| `retryDelay` | 会话重连和监控任务重新入队前的等待时间，取 0–2,147,483,647 毫秒的整数 | `5000` |

`watch.autoStart` 开启时，即使 `recording.reconnect` 为 `false`，仍可在下一次符合条件的轮询中启动新的录制会话。

### `watch`

| 字段 | 说明 | 默认 |
|---|---|---|
| `enabled` | 历史兼容字段，仍会写入默认配置，但已不影响 `batch` 行为 | `false` |
| `interval` | 每轮检查结束到下一轮开始之间的等待秒数 | `60` |
| `autoStart` | 在线且没有录制任务时，是否自动按退避规则启动录制 | `true` |

`watch` 启动时校验实际使用的间隔，取值为 1–2,147,483 秒的整数。命令行 `-i` 优先于配置。

### `rooms`

房间数组，每项包含：

| 字段 | 说明 |
|---|---|
| `url` | 字符串，填写直播间 URL 或数字房间 ID |
| `quality` | 该房间的 API 画质，优先于 `recording.quality` |
| `enabled` | 是否参与批量/监听；省略视为 `true` |

启动 `batch` 或 `watch` 至少需要一个启用的房间。每个启用房间须有有效的 `url`，规范化后的房间 ID 须唯一，填写的 `quality` 须属于允许值。

### `api`

| 字段 | 说明 |
|---|---|
| `cookies` | 用于直播 API、浏览器探流和录制请求的 Cookie 字符串。为空时省略 Cookie |
| `proxy` | 可选代理配置，传给 axios；`null` 表示不使用 |

### `browser`

| 字段 | 说明 | 默认 |
|---|---|---|
| `headless` | 浏览器模式是否无头 | `true` |

## 校验规则

加载时会检查：

- 顶层必须包含 `mode`、`output`、`recording`、`rooms`
- `rooms` 必须是对象数组
- `mode` 必须属于允许值
- 提供的 `output.format` 必须是 `mp4`、`ts` 或 `fmp4`
- 非空的 `recording.quality` 必须属于允许值
- 提供了 `recording.maxRetries` 或 `recording.retryDelay` 时，校验上表所列范围。省略或填 `null` 时，运行时使用默认值

命令启动时还会校验启用的房间。`watch` 会额外校验轮询间隔。

## 命令与配置的关系

```bash
# 使用默认配置
node dist/cli.js batch
node dist/cli.js watch

# 指定配置
node dist/cli.js batch -c /path/to/config.json
node dist/cli.js watch -c /path/to/config.json -i 30
```

- `batch` 按最多 5 个并发会话处理房间。房间在出队时探流，所有任务结束后汇总退出，有录制失败时退出码为 `1`。
- `watch` 持续轮询，命令行 `-i` 覆盖配置中的 `interval`。
