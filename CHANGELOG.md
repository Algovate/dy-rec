# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [Unreleased]

### Changed

- **破坏性变更**：npm 包名由 `dy-rec` 改为 `dy-capture`，全局命令也改为 `dy-capture`。升级时请更新脚本和定时任务中的命令，并将 Cookie 环境变量 `DY_REC_COOKIES` 改为 `DY_CAPTURE_COOKIES`。
- 重构：下载管线拆分为 `retry` / `transfer` / `browserSession` / `metadata` 模块，CLI 命令注册拆分为 `cli/commands/*`，对外行为不变。
- 文档：整体重写，按「快速开始 → 录制 → 下载 → 配置 → 故障排除 → 开发 → 契约」组织。

## [0.2.0] - 2026-12-04

### Added

- 下载画质档位：`download -q/--quality`，支持 `origin`、`uhd`、`hd`、`sd`、`ld`，默认最高分辨率。
- 分阶段重试：获取播放信息与下载媒体分别判定，指数退避 + 抖动，`--retries` 默认 2；媒体传输支持 `Range` 断点续传。
- 输出流规范：`--quiet` 只在 stdout 输出最终路径，进度与日志走 stderr。
- Cookie 支持：`download` 支持 `--cookies` / `--cookies-file`，与 `record` 共享解析逻辑。
- 批量下载：多 URL、`--file` 链接列表、`--concurrency` 并发控制，单条失败不中断。
- `doctor` 自检：检查 Chromium、ffmpeg / ffprobe、CDN 正则与接口契约，`--url` 可实时探测。
- `--json` 输出与约定退出码（0 / 1 / 2 / 3 / 4）。
- 契约 fixture：`npm run fixture:record` 采集真实响应并脱敏，作为回归基线。
- 接口契约文档：`docs/contracts/douyin-web.md`。

### Changed

- FFmpeg 改为按需依赖：仅在合并独立音轨时强制要求，缺少时普通视频仍可下载并标记 `verified: false`。
- 下载元数据新增 `quality` 与 `verified` 字段。
- `metadata.version` 改为读取 `package.json`。
- 补充 `engines.node >= 18`。

### Security

- 移除内置默认 Cookie；API 模式仅在显式提供 Cookie 时发送。

## [0.1.0] - 2025-12-10

### Added

- 抖音直播录制：API / 浏览器 / 混合模式，FLV 与 HLS 录制，分段与多房间监控。
- 短视频下载：短链与完整链接、分离音轨合并、下载元数据。
