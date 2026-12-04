# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Changed

- 重构：下载管线拆分为 `retry` / `transfer` / `browserSession` / `metadata` 模块，CLI 命令注册拆分为 `cli/commands/*`；对外行为不变。

## [0.2.0] - 2026-12-04

### Added

- **下载画质档位**：`download -q/--quality`（`origin` / `uhd` / `hd` / `sd` / `ld`），默认选择最高分辨率；缺少满足上限的档位时退到最低可用档。
- **分阶段重试**：获取播放信息与下载媒体分别重试，指数退避 + 抖动；`--retries`（0-10，默认 2）；媒体传输支持 `Range` 断点续传。
- **静默与输出流规范**：`--quiet` 只在 stdout 输出最终路径，进度与日志全部走 stderr。
- **Cookie 支持**：`download` 支持 `--cookies` / `--cookies-file`，与 `record` 共享来源解析逻辑。
- **批量下载**：支持多 URL、`--file` 链接列表与 `--concurrency` 并发控制；单条失败不中断。
- **`doctor` 自检**：检查 Chromium、ffmpeg/ffprobe、CDN 正则与接口契约，`--url` 可做实时探测。
- **`--json` 输出与退出码**：结构化结果 + 约定退出码（0/1/2/3/4）。
- **契约 fixture**：`npm run fixture:record` 采集真实响应并脱敏，`test/fixtures/aweme-detail.json` 作为回归基线。
- **接口契约文档**：`docs/contracts/douyin-web.md`。

### Changed

- **FFmpeg 改为按需依赖**：仅在合并独立音轨时强制要求；缺少时普通视频仍可下载，并标记 `verified: false`。
- 下载元数据新增 `quality` 与 `verified` 字段。
- `metadata.version` 改为读取 `package.json`。

### Security

- 移除内置默认 Cookie；API 模式仅在显式提供 Cookie 时发送。

## [0.1.0] - 2025-12-10

### Added

- 抖音直播录制（API / 浏览器 / 混合模式）、FLV 与 HLS 录制、分段与多房间监控。
- 短视频下载（短链与完整链接）、分离音轨合并、下载元数据。
