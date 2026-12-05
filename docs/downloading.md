# 短视频下载

```bash
node dist/cli.js download <urls...> [options]
```

`<urls...>` 为一个或多个抖音视频链接（短链或完整链接），也可用 `--file` 从文件读取。

## 选项

| 选项 | 说明 | 默认值 |
|---|---|---|
| `-o, --output <file>` | 输出文件路径，仅用于单个链接；相对路径位于 `--outdir` 下 | 以视频 ID 命名 |
| `--outdir <dir>` | 输出目录 | `./output/downloads` |
| `--file <path>` | 从文件读取链接，每行一个，`#` 开头为注释 | — |
| `--concurrency <count>` | 批量并发数，取值 1–50 | `5` |
| `--timeout <seconds>` | 各网络阶段超时；媒体传输按无数据时间计时 | `30` |
| `--headful` | 显示浏览器窗口，便于调试 | 无头 |
| `--overwrite` | 覆盖已存在的视频与元数据 | 保留已有文件 |
| `-q, --quality <quality>` | 画质档位，见下表 | `origin` |
| `--retries <count>` | 重试次数，取值 0–10 | `2` |
| `--quiet` | stdout 只输出最终路径 | 否 |
| `--json` | stdout 输出结构化 JSON | 否 |
| `--cookies <cookies>` | Cookie 请求头，与 `--cookies-file` 互斥 | 读取 `DY_CAPTURE_COOKIES` |
| `--cookies-file <path>` | 从文件读取单行 Cookie | — |

`download` 的别名是 `d` 和 `get`。

## 画质档位

抖音为每个视频提供多档码率，档位按分辨率选择：

| 档位 | 规则 |
|---|---|
| `origin` | 所有档位中分辨率最高 |
| `uhd` | 优先 1080 及以上；没有则取最高可用 |
| `hd` | 优先尝试 ≤720 的档位，从高到低 |
| `sd` | 优先尝试 ≤480 的档位，从高到低 |
| `ld` | 最低可用档 |

`hd` 和 `sd` 的阈值用于排序。如果没有符合阈值的档位，先尝试最低可用档。如果符合阈值的候选流均未通过检查，也可能选用高于阈值的档位。

注意：档位基于 `gear_name` 解析出的分辨率，并非码率；分辨率未知的档位排在已知档位之后。

## 行为说明

### 产物与元数据

- 默认文件名 `<videoId>.mp4`；`-o` 可指定文件名（单链接）。
- 同时写入 `<文件名>.json`，包含标题、作者、发布时间、来源链接、画质、`verified` 和 `artifactVerified`。
- `verified` 表示是否用 ffprobe 检查了源流。`artifactVerified` 表示发布前是否用 ffprobe 检查了本地成品的轨道与已知时长。两者都依赖 ffprobe，成品检查的范围是媒体结构和轨道信息。

### 重试

- 分两阶段：获取播放信息（capture）与下载媒体（transfer），分别判定是否可重试。
- 可重试：网络错误、超时、429、5xx。
- 不重试：403/404 等客户端错误、输出文件已存在、缺少依赖、链接无效、契约漂移。
- 退避策略：基础等待从 500 毫秒起按指数增长，最多 8 秒。应用 ±20% 抖动后，单次等待最长 9.6 秒。

### 断点续传

重试时使用强 ETag 和 `If-Range` 确认资源版本，只有 `206` 的资源、范围和长度都吻合时才追加。缺少可用 ETag、范围不一致或收到 `416` 时，改用完整请求。续传只在本次下载的重试之间生效。

### FFmpeg 依赖

- 普通视频无需 FFmpeg。缺少 ffprobe 时仍可下载，跳过源流和成品的媒体检查。
- 声明独立音轨的视频需要 ffprobe 检查源流。选中的视频与音频分开时，还需要 ffmpeg 合并。缺少必要工具时以退出码 `3` 失败。
- 可通过 `FFMPEG_PATH` / `FFPROBE_PATH` 指定可执行文件。

### 批量

- 多链接或 `--file` 时按 `--concurrency` 并发。
- 单条失败不中断其余任务；结束时汇总，有失败则退出码非 0。
- `-o` 只能用于单条链接，批量请使用 `--outdir`。

## 输出流约定

| 模式 | stdout | stderr |
|---|---|---|
| 默认 | 最终文件路径（单条一行；批量逐行） | 日志、进度、警告 |
| `--quiet` | 只输出成功产物的路径 | 同上 |
| `--json` | 一个 JSON 文档 | 同上 |

媒体传输进度每秒最多在 stderr 刷新一次。命令进入下载处理后，`--json` 会输出一个汇总文档，成功和失败项均可查询。选项拼写、取值或互斥选项等解析错误直接写入 stderr，返回退出码 `2`，stdout 为空。

## 退出码

| 退出码 | 含义 |
|---|---|
| `0` | 成功 |
| `1` | 一般失败：网络 / HTTP 错误、输出已存在、成品校验失败、批量混合失败 |
| `2` | 参数错误：选项非法、链接无法解析 |
| `3` | 缺少必要的 ffprobe 或 ffmpeg |
| `4` | 契约漂移：页面有效但读不到播放信息，疑似抖音改版 |

批量下载时，如果所有失败项映射到同一个退出码，就返回该码。失败项映射到不同退出码时返回 `1`。

## JSON 输出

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
      "videoId": "123",
      "verified": true,
      "artifactVerified": true
    }
  ]
}
```

失败项包含 `success: false`、`error` 与 `code`（与退出码对应的错误码）。

## 示例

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

## 相关文档

- 下载依赖的接口与 CDN 规则：[接口契约](contracts/douyin-web.md)
- 环境与契约自检：[故障排除](troubleshooting.md) 中的 `doctor` 部分
- 配置文件中没有下载相关字段；下载参数均在命令行上指定
