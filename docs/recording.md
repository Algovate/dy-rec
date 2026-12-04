# 直播录制

三个命令共用一套配置与检测逻辑：

| 命令 | 场景 | 行为 |
|---|---|---|
| `record` | 录制单个直播间 | 前台录制，直到直播结束、达到时长或手动停止 |
| `batch` | 批量检查一次 | 检查配置中的房间，录制开播的，结束后退出 |
| `watch` | 持续监控 | 按间隔轮询配置中的房间，开播自动录制 |

## `record`：单房间录制

```bash
node dist/cli.js record <roomId> [options]
# record 可省略
node dist/cli.js <roomId> [options]
```

`<roomId>` 为数字房间 ID 或 `live.douyin.com` 直播间链接。短视频链接请使用 `download`。

### 选项

| 选项 | 说明 | 默认值 |
|---|---|---|
| `-o, --output <dir>` | 输出目录 | `./output/recordings` |
| `-m, --mode <mode>` | 检测模式：`api`、`browser`、`hybrid` | `hybrid` |
| `-q, --quality <quality>` | API 检测画质：`origin`、`uhd`、`hd`、`sd`、`ld` | `origin` |
| `--format <format>` | 输出格式：`mp4`、`ts`、`fmp4` | `fmp4` |
| `-d, --duration <seconds>` | 总录制时长（含分段）；不填则录到直播结束 | — |
| `--segment` | 启用分段录制 | 关闭 |
| `--segment-duration <seconds>` | 分段时长；指定后自动启用分段 | 启用分段时 `3600` |
| `--cookies <cookies>` | 抖音 Cookie 请求头 | 读取 `DY_REC_COOKIES` |
| `--cookies-file <path>` | 从文件读取单行 Cookie，与 `--cookies` 互斥 | — |

### 检测模式

- `hybrid`：API 优先，失败时回退浏览器（推荐）。回退到浏览器时使用自动画质。
- `api`：仅使用 API。抖音 API 需要 Cookie，程序不内置默认 Cookie，需通过 `--cookies`、`--cookies-file` 或 `DY_REC_COOKIES` 提供。
- `browser`：仅使用浏览器，自动选择画质；此时 `-q` 不生效。

### 输出格式

| 格式 | 边录边播 | 中断安全 | 说明 |
|---|---|---|---|
| `fmp4` | 是 | 是 | 默认，推荐大多数场景 |
| `ts` | 是 | 是 | 中断安全性最好 |
| `mp4` | 否 | 否 | 兼容性最好，中断会丢失数据 |

### 分段录制

- `--segment` 开启分段，按默认 3600 秒切分。
- `--segment-duration <秒>` 指定分段时长，同时自动开启分段。
- 分段与 `--duration` 可组合：`--duration` 控制总时长，分段控制单文件时长。
- 实际切分点受直播流关键帧位置影响，单段时长可能略有偏差。

### 产物

文件名形如：

```text
douyin_<roomId>_<主播名>_<时间戳>.mp4
douyin_<roomId>_<主播名>_<时间戳>_001.mp4   # 分段时
```

同时写入同名 `.json` 元数据（房间、画质、开始/结束时间、文件大小等）。`fmp4` 与 `mp4` 均使用 `.mp4` 扩展名，`ts` 使用 `.ts`。

### 示例

```bash
# 基本录制
node dist/cli.js record 379595210124 -o ./videos

# 指定 API 画质
node dist/cli.js record 379595210124 -q hd

# TS 格式
node dist/cli.js record 379595210124 --format ts

# 长时间录制：每 30 分钟一段
node dist/cli.js record 379595210124 --segment-duration 1800

# 录制 10 分钟后停止
node dist/cli.js record 379595210124 -d 600

# 需要登录态时带 Cookie
node dist/cli.js record 379595210124 --cookies-file ./cookie.txt
```

## `batch`：检查一次并录制

```bash
node dist/cli.js batch [-c <path>]
```

| 选项 | 说明 |
|---|---|
| `-c, --config <path>` | 配置文件路径，默认 `config/config.json` |

行为：

- API 确认未开播的房间跳过。
- 只要有房间录制失败，退出码为 `1`；结束时打印汇总（completed / offline / failed / stopped）。
- 浏览器模式无法确认未开播时，会将「未检测到直播流」按失败处理。

## `watch`：持续监控

```bash
node dist/cli.js watch [-c <path>] [-i <seconds>]
```

| 选项 | 说明 |
|---|---|
| `-c, --config <path>` | 配置文件路径 |
| `-i, --interval <seconds>` | 检查间隔；命令行优先于配置，默认 60 秒 |

每轮检查结束后才开始计时等待下一轮，避免检查耗时导致间隔漂移。

## Cookie 与环境变量

| 来源 | 说明 |
|---|---|
| `--cookies-file <path>` | 最高优先级，读取文件内容并去除首尾空白 |
| `--cookies <header>` | 与 `--cookies-file` 互斥 |
| `DY_REC_COOKIES` | 以上两者都未提供时使用 |

Cookie 必须为单行；含换行会直接报错。

## 相关文档

- 配置文件字段：[配置说明](configuration.md)
- 下载功能：[短视频下载](downloading.md)
- 问题排查：[故障排除](troubleshooting.md)
