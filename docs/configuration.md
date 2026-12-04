# 配置说明

配置文件仅被 `batch` 与 `watch` 使用；`record` 与 `download` 只读取命令行参数。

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
| `reconnect` | 录制中断后是否自动重连 | `true` |
| `maxRetries` | 重连最大次数 | `3` |
| `retryDelay` | 重连间隔（毫秒） | `5000` |

### `watch`

| 字段 | 说明 | 默认 |
|---|---|---|
| `enabled` | 历史兼容字段，仍会写入默认配置，但已不影响 `batch` 行为 | `false` |
| `interval` | 每轮检查结束到下一轮开始之间的等待秒数 | `60` |
| `autoStart` | 检测到开播时是否自动开始录制 | `true` |

命令行 `-i` 会校验为 1 秒以上的整数；配置文件中的 `interval` 不做范围校验。

### `rooms`

房间数组，每项包含：

| 字段 | 说明 |
|---|---|
| `url` | 直播间 URL 或数字房间 ID |
| `quality` | 该房间的 API 画质，优先于 `recording.quality` |
| `enabled` | 是否参与批量/监听；省略视为 `true` |

约束：

- 所有房间必须有 `url`
- 同一房间 ID 不能重复
- `quality` 非法会报错

### `api`

| 字段 | 说明 |
|---|---|
| `cookies` | API 模式使用的 Cookie 字符串；为空时不发送 Cookie（程序不内置默认 Cookie） |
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
- `recording.quality` 若存在，必须属于允许值

其余字段（如 `watch.interval`、`recording.maxRetries`）不做范围校验，使用时按原值应用。

## 命令与配置的关系

```bash
# 使用默认配置
node dist/cli.js batch
node dist/cli.js watch

# 指定配置
node dist/cli.js batch -c /path/to/config.json
node dist/cli.js watch -c /path/to/config.json -i 30
```

- `batch` 只检查一轮，录制结束后退出；有失败时退出码为 `1`。
- `watch` 持续轮询，命令行 `-i` 覆盖配置中的 `interval`。
