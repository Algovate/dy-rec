# 使用指南

本文档按命令组织：先给出命令一览与调用方式，再逐个说明录制、批量/监听、下载、自检，最后是退出码、JSON 输出与环境变量。

## 命令一览

| 命令 | 作用 | 别名 |
|---|---|---|
| `record` | 录制单个直播间（默认命令，可省略） | `r` |
| `watch` | 持续监控配置中的房间，开播自动录制 | `w`、`monitor` |
| `batch` | 检查一次配置中的房间并录制，然后退出 | `b` |
| `download` | 下载短视频，支持多链接与批量 | `d`、`get` |
| `doctor` | 检查下载环境与抖音接口契约 | — |

全局选项：

- `-v, --verbose`：输出详细日志
- `-V, --version`：显示版本
- `-h, --help`：查看帮助，`dy-rec help <command>` 查看子命令

## 调用方式

```bash
# 直接用编译产物（本文档示例均用这种写法）
node dist/cli.js <command> [options]

# 全局安装后可直接用命令名
dy-rec <command> [options]

# 开发模式（无需编译）
npm run dev -- 379595210124
```

`record` 是默认命令，`node dist/cli.js 379595210124` 等价于 `node dist/cli.js record 379595210124`。

**npm 参数规则**：位置参数可以直接传（如 `npm start 379595210124`）；以 `-` 开头的参数需要用 `--` 分隔，避免被 npm 自身解析，例如 `npm start -- --verbose`。

## 录制直播 `record`

```bash
node dist/cli.js record <roomId> [options]
# 或省略 record
node dist/cli.js <roomId> [options]
```

`<roomId>` 为数字房间 ID 或 `live.douyin.com` 直播间链接。短视频链接请使用 `download`。

| 选项 | 说明 | 默认值 |
|---|---|---|
| `-o, --output <dir>` | 输出目录 | `./output/recordings` |
| `-m, --mode <mode>` | 检测模式：`api`、`browser`、`hybrid` | `hybrid` |
| `-q, --quality <quality>` | API 检测画质：`origin`、`uhd`、`hd`、`sd`、`ld` | `origin` |
| `--format <format>` | 输出格式：`mp4`、`ts`、`fmp4` | `fmp4` |
| `-d, --duration <seconds>` | 总录制时长（含分段），不填则录到直播结束或手动停止 | — |
| `--segment` | 启用分段录制 | 关闭 |
| `--segment-duration <seconds>` | 分段时长，指定后自动启用分段 | 启用分段时 `3600` |
| `--cookies <cookies>` | 抖音 Cookie 请求头 | 读取 `DY_REC_COOKIES` |
| `--cookies-file <path>` | 从文件读取单行 Cookie，与 `--cookies` 互斥 | — |

### 检测模式

- `hybrid`：API 优先，失败时回退浏览器模式（推荐）
- `api`：仅 API，需要显式提供 Cookie（程序不内置默认 Cookie）
- `browser`：仅浏览器，自动选择画质

浏览器模式会自动选择画质，此时 `-q` 只对 API 检测生效。

### 输出格式与分段

| 格式 | 边录边播 | 中断安全 | 说明 |
|---|---|---|---|
| `fmp4` | 是 | 是 | 默认，推荐大多数场景 |
| `ts` | 是 | 是 | 中断安全性最好 |
| `mp4` | 否 | 否 | 兼容性最好，中断会丢数据 |

启用分段后，`--duration` 控制总时长，`--segment-duration` 控制每段目标时长；实际切分点受直播流关键帧影响。

```bash
# 基本录制
node dist/cli.js record 379595210124 -o ./videos

# 指定 API 画质
node dist/cli.js record 379595210124 -q hd

# TS 格式（边录边播）
node dist/cli.js record 379595210124 --format ts

# 长时间录制：每 30 分钟一段
node dist/cli.js record 379595210124 --segment-duration 1800

# 录制 10 分钟后停止
node dist/cli.js record 379595210124 -d 600
```

## 批量与监听

两者都读取配置文件，默认路径 `config/config.json`；用 `-c` 显式指定时文件必须存在，省略 `-c` 且默认文件不存在时会生成空房间列表的示例配置。字段说明见 [配置说明](configuration.md)。

### `batch`：检查一次并录制

```bash
node dist/cli.js batch [options]
```

| 选项 | 说明 |
|---|---|
| `-c, --config <path>` | 配置文件路径，默认 `config/config.json` |

API 确认未开播的房间会跳过；只要有房间录制失败，进程退出码为 `1`。需要持续监控请用 `watch`。

### `watch`：持续监控

```bash
node dist/cli.js watch [options]
```

| 选项 | 说明 |
|---|---|
| `-c, --config <path>` | 配置文件路径 |
| `-i, --interval <seconds>` | 检查间隔，命令行优先于配置，默认 60 秒 |

每轮检查结束后才开始计时等待下一轮。

## 下载短视频 `download`

```bash
node dist/cli.js download <urls...> [options]
```

`<urls...>` 为一个或多个抖音视频链接（短链或完整链接）。也可以用 `--file` 从文件读取。

| 选项 | 说明 | 默认值 |
|---|---|---|
| `-o, --output <file>` | 输出文件路径，仅用于单个链接；相对路径位于 `--outdir` 下 | 以视频 ID 命名 |
| `--outdir <dir>` | 输出目录 | `./output/downloads` |
| `--file <path>` | 从文件读取链接，每行一个，`#` 开头为注释 | — |
| `--concurrency <count>` | 批量并发数（1–50） | `5` |
| `--timeout <seconds>` | 各网络阶段超时；媒体传输按无数据时间计时 | `30` |
| `--headful` | 显示浏览器窗口，便于调试 | 无头 |
| `--overwrite` | 覆盖已存在的视频与元数据 | 保留已有文件 |
| `-q, --quality <quality>` | 画质档位，见下表 | `origin` |
| `--retries <count>` | 重试次数（0–10），分阶段重试 | `2` |
| `--quiet` | stdout 只输出最终路径 | 否 |
| `--json` | stdout 输出结构化 JSON | 否 |
| `--cookies <cookies>` | Cookie 请求头，与 `--cookies-file` 互斥 | 读取 `DY_REC_COOKIES` |
| `--cookies-file <path>` | 从文件读取单行 Cookie | — |

### 画质档位

| 档位 | 选择规则 |
|---|---|
| `origin` | 所有档位中分辨率最高 |
| `uhd` | 优先 1080 及以上；没有则取最高可用 |
| `hd` | ≤720 中的最高档 |
| `sd` | ≤480 中的最高档 |
| `ld` | 最低可用档 |

若没有满足上限的档位，`hd` / `sd` 退到最低可用档，而不是直接失败。

### 下载行为

- 默认保留已有文件；目标已存在时报错，需要替换时加 `--overwrite`
- 失败按阶段重试：获取播放信息、下载媒体分别判定；403/404、输出已存在、缺少依赖、链接无效等确定性错误**不会**重试
- 服务端支持 `Range` 时，媒体传输可在重试之间断点续传
- 普通视频缺少 FFmpeg 也能下载（跳过音画校验并提示）；只有音轨独立、需要合并时才强制要求 FFmpeg
- 批量下载单条失败不中断其余任务，结束后按失败条数汇总

### 示例

```bash
# 单条短链
node dist/cli.js download 'https://v.douyin.com/xxxxxx/'

# 完整链接 + 指定文件名
node dist/cli.js download 'https://www.douyin.com/video/1234567890' -o my_video.mp4

# 限制画质
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' -q hd

# 只取路径，便于脚本
file=$(node dist/cli.js download --quiet 'https://v.douyin.com/xxxxxx/')

# 多个链接
node dist/cli.js download 'https://v.douyin.com/a/' 'https://v.douyin.com/b/'

# 从文件批量下载
node dist/cli.js download --file urls.txt --concurrency 3

# 受限视频带 Cookie
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' --cookies-file ./cookie.txt

# 自动化：JSON 输出
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' --json
```

## 自检 `doctor`

```bash
node dist/cli.js doctor
```

检查项：

- Chromium 是否可用
- `ffprobe` / `ffmpeg` 是否可用（缺失只影响分离音轨视频）
- CDN 正则是否仍匹配已知域名
- 契约 fixture 能否被当前解析层解析

输出 `✓` 为通过、`!` 为警告、`✗` 为失败。存在 `✗` 时退出码为 `1`，警告不影响退出码。

```bash
# 额外用真实链接探测一次浏览器与契约（不下载媒体）
node dist/cli.js doctor --url 'https://v.douyin.com/xxxxxx/'

# 指定其他 fixture 路径
node dist/cli.js doctor --fixture ./test/fixtures/aweme-detail.json
```

抖音改版后，用 `npm run fixture:record -- '<链接>'` 重新采集契约基线，详见 [接口契约](contracts/douyin-web.md)。

## 退出码与 JSON 输出

| 退出码 | 含义 |
|---|---|
| `0` | 成功 |
| `1` | 一般失败：网络/HTTP 错误、输出已存在、批量混合失败 |
| `2` | 参数错误：选项非法、链接无法解析 |
| `3` | 缺少依赖：如分离音轨需要 FFmpeg |
| `4` | 契约漂移：页面有效但读不到播放信息，疑似抖音改版 |

`download --json` 输出：

```json
{
  "total": 1,
  "succeeded": 1,
  "failed": 0,
  "results": [
    {
      "url": "https://v.douyin.com/xxxxxx/",
      "success": true,
      "outputPath": "./output/downloads/123.mp4",
      "videoId": "123"
    }
  ]
}
```

失败项在 `results` 中包含 `success: false`、`error` 与 `code`。退出码优先沿用失败分类：单一失败类型时为对应的 `2/3/4`，多种类型混合时为 `1`。

## 环境变量

| 变量 | 作用 |
|---|---|
| `DY_REC_COOKIES` | 未传 `--cookies` / `--cookies-file` 时使用的 Cookie |
| `FFMPEG_PATH` | 指定 ffmpeg 可执行文件路径 |
| `FFPROBE_PATH` | 指定 ffprobe 可执行文件路径 |

Cookie 优先级：`--cookies-file` > `--cookies` > `DY_REC_COOKIES`；`--cookies-file` 与 `--cookies` 互斥。

## 相关文档

- [配置说明](configuration.md) - 配置文件字段与批量/监听
- [接口契约](contracts/douyin-web.md) - 下载依赖的端点、字段与 CDN 规则
- [开发指南](development.md) - 项目结构与模块职责
- [故障排除](troubleshooting.md) - 常见问题与退出码速查
