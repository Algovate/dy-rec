# 使用指南

## 基本命令

```bash
# 录制单个直播间 (默认命令)
node dist/cli.js 379595210124
# 或者显式使用 record 命令
node dist/cli.js record 379595210124

# 开发模式（无需编译）
npm run dev 379595210124
```

**注意**: 以 `-` 开头的参数需用 `--` 分隔（如 `npm start -- --verbose`）；普通位置参数可直接传，如 `npm start 379595210124`。

用 `dy-rec --help` 查看命令列表，用 `dy-rec help <command>` 查看具体选项（`dy-rec` 为全局安装后的命令；本文档示例统一用 `node dist/cli.js`）。全局选项 `-v, --verbose` 开启详细日志，`-V, --version` 显示软件包版本。

## 命令选项

### `record` - 单房间录制

```bash
node dist/cli.js record <roomId> [options]
# 或直接
node dist/cli.js <roomId> [options]
```

**参数**:
- `<roomId>`: 抖音直播间 ID 或 URL (必填)

**选项**:

| 选项 | 说明 | 默认值 |
|------|------|--------|
| `-o, --output <dir>` | 输出目录 | `./output/recordings` |
| `-m, --mode <mode>` | 检测模式: `api`, `browser`, `hybrid` | `hybrid` |
| `-q, --quality <quality>` | API 检测画质，可选 `origin`、`uhd`、`hd`、`sd`、`ld` | `origin` |
| `--format <format>` | 输出格式: `mp4`, `ts`, `fmp4` | `fmp4` |
| `-d, --duration <seconds>` | 总录制时长（秒），包括分段录制 | 录到直播结束或手动停止 |
| `--segment` | 启用分段录制 | - |
| `--segment-duration <seconds>` | 分段时长（秒），指定后自动启用分段 | 启用分段时为 3600 |
| `--cookies <cookies>` | 抖音 Cookie 请求头 | 读取 `DY_REC_COOKIES` |
| `--cookies-file <path>` | 从文件读取单行 Cookie 请求头 | - |

`record` 可简写为 `r`，也可以省略。直播录制需要数字房间 ID 或 `live.douyin.com` 直播间链接。抖音短视频的完整链接或分享链接请传给 `download`。使用 `--cookies-file` 时请省略 `--cookies`。

#### 检测模式说明

- `hybrid`: API 优先，失败时自动回退到浏览器模式（推荐）
- `api`: 仅使用 API 模式（可能需要 Cookie）
- `browser`: 仅使用浏览器模式，自动选择画质。混合模式回退到浏览器时也使用自动画质。

#### 输出格式说明

- `fmp4`: Fragmented MP4，支持边录边播，中断安全（推荐）
- `ts`: MPEG-TS 格式，支持边录边播，中断安全
- `mp4`: 标准 MP4 格式，兼容性最好，但中断会丢失数据

分段录制也支持这三种格式。启用分段后，`--duration` 控制总时长，`--segment-duration` 控制每段的目标时长。实际切分点会受直播流的关键帧位置影响。

### `batch` - 配置文件批量处理

```bash
node dist/cli.js batch [options]
```

**选项**:

- `-c, --config <path>`: 配置文件路径 (默认: `config/config.json`)

`batch` 可简写为 `b`。它检查一次配置中的房间，录完后打印结果并退出。API 确认未开播的房间会跳过，任务失败时退出码为 1。浏览器模式无法确认未开播时，会将未检测到直播流报告为失败。持续监控请使用 `watch`。

### `watch` - 监听模式

```bash
node dist/cli.js watch [options]
```

**选项**:

- `-c, --config <path>`: 配置文件路径 (默认: `config/config.json`)
- `-i, --interval <sec>`: 检查间隔（秒）

`watch` 的别名是 `w` 和 `monitor`。命令行间隔优先于配置，默认 60 秒。每轮检查结束后才开始计时等待下一轮。为 `batch` 或 `watch` 显式传入 `--config` 时，文件必须存在。

### `download` - 短视频下载

```bash
node dist/cli.js download <urls...> [options]
```

**参数**:
- `<urls...>`: 一个或多个抖音视频链接（必填，支持短链和完整链接）

**选项**:

- `-o, --output <file>`: 输出文件路径，仅用于单个链接。相对路径必须位于 `--outdir` 下，绝对路径直接使用。省略时以视频 ID 命名。
- `--outdir <dir>`: 输出目录 (默认: `./output/downloads`)
- `--file <path>`: 从文件读取链接列表，每行一个，`#` 开头为注释
- `--concurrency <count>`: 批量下载并发数（1-50，默认 5）
- `--timeout <seconds>`: 各网络阶段的超时上限（默认 30 秒）。媒体传输按无数据时间计时。
- `--headful`: 显示浏览器窗口（用于调试）
- `--overwrite`: 下载成功后替换已有视频和元数据。默认保留已有文件，目标视频已存在时会报错。
- `-q, --quality <quality>`: 下载画质档位，默认 `origin`（最高可用）。`uhd` 优先 1080 及以上，`hd` / `sd` 分别优先 ≤720 / ≤480 中的最高档，`ld` 取最低档；没有满足上限的档时退到最低可用档。
- `--retries <count>`: 失败重试次数（0-10，默认 2）。获取播放信息与下载媒体分阶段重试；媒体传输在服务端支持 `Range` 时断点续传。
- `--quiet`: 只在 stdout 输出最终文件路径，日志与进度写入 stderr，便于脚本使用。
- `--json`: 以 JSON 输出结构化结果（stdout），不再打印路径；适合自动化流水线。
- `--cookies <cookies>` / `--cookies-file <path>`: 访问受限或需登录视频的 Cookie header，二者互斥；也可通过环境变量 `DY_REC_COOKIES` 提供。

`download` 的别名是 `d` 和 `get`。

stdout 只输出最终文件路径（其余内容走 stderr），因此可以这样用：

```bash
file=$(node dist/cli.js download --quiet 'https://v.douyin.com/xxxxxx/')
```

下载器默认选择最高分辨率档位。只有当视频的音轨独立、需要合并时才强依赖 `ffmpeg`；缺少 FFmpeg 时，普通视频会跳过音画校验并给出提示，而不是直接失败。

批量下载：

```bash
# 多个链接
node dist/cli.js download 'https://v.douyin.com/a/' 'https://v.douyin.com/b/'

# 从文件读取链接（每行一个，# 为注释）
node dist/cli.js download --file urls.txt --concurrency 3

# 只输出成功产物的路径
node dist/cli.js download --file urls.txt --quiet
```

批量模式下单条失败不会中断其余任务，结束时以失败条数汇总。退出码沿用失败分类（单一类型时可能是 2/3/4）；多种类型混合时为 1。

### `doctor` - 环境与契约自检

```bash
node dist/cli.js doctor
```

输出各项检查结果：Chromium、ffprobe、ffmpeg、CDN 正则、契约 fixture。任何 `✗` 项都会让退出码变为 1；`!` 只是警告。

```bash
# 额外用真实链接探测一次浏览器与契约（不下载媒体）
node dist/cli.js doctor --url 'https://v.douyin.com/xxxxxx/'
```

抖音改版后，用 `npm run fixture:record -- '<链接>'` 重新采集契约基线，详见 [契约文档](contracts/douyin-web.md)。

## 退出码与 JSON 输出

| 退出码 | 含义 |
|---|---|
| `0` | 成功 |
| `1` | 一般失败（网络、HTTP 错误、输出已存在；批量中混合失败也归此类） |
| `2` | 参数错误（命令选项非法、链接无法解析） |
| `3` | 缺少依赖（如分离音轨需要 FFmpeg） |
| `4` | 契约漂移（页面有效但读不到播放信息，疑似抖音改版） |

`--json` 输出结构：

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

失败项的 `results` 会包含 `success: false`、`error` 与 `code`（取值同退出码表对应的错误码）。单条失败时，退出码沿用该失败的分类；批量混合失败时退出码为 `1`。

## 输出格式选择

| 格式 | 边录边播 | 中断安全 | 兼容性 | 推荐场景 |
|------|---------|---------|--------|---------|
| fmp4 (默认) | ✅ | ✅ | ⭐⭐⭐ | 大多数场景（推荐） |
| ts | ✅ | ✅ | ⭐⭐ | 需要最大中断安全性 |
| mp4 | ❌ | ❌ | ⭐⭐⭐ | 短时间录制，追求最大兼容性 |
| 分段录制 | ✅ | ✅ | ⭐⭐⭐ | 超长时间录制（数小时） |

### 长时间录制建议

- **1-2 小时**: 使用 `--format fmp4` 或 `--format ts`
- **数小时**: 使用 `--segment --segment-duration 1800`（每 30 分钟一段）

## 常用示例

### 录制单个直播间

```bash
node dist/cli.js 379595210124 -o ./videos
```

### 使用 TS 格式（边录边播，中断安全）

```bash
node dist/cli.js 379595210124 --format ts
```

### 分段录制（每 30 分钟一段）

```bash
node dist/cli.js 379595210124 --segment-duration 1800
```

### 使用配置文件批量处理

```bash
node dist/cli.js batch
```

### 监听模式（自动监控房间，开播时自动录制）

```bash
node dist/cli.js watch
```

### 下载短视频

```bash
# 支持短链
node dist/cli.js download 'https://v.douyin.com/xxxxxx/'

# 完整链接
node dist/cli.js download 'https://www.douyin.com/video/1234567890'

# 指定输出文件名
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' -o my_video.mp4

# 指定输出目录
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' --outdir downloads

# 限制画质并只输出路径（适合脚本）
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' -q hd --quiet

# 访问受限视频
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' --cookies-file ./cookie.txt

# 自动化：输出 JSON（成功/失败都可解析）
node dist/cli.js download 'https://v.douyin.com/xxxxxx/' --json
```
