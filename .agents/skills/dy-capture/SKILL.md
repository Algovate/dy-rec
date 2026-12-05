---
name: dy-capture
description: 用 dy-capture CLI 下载抖音短视频、按指定时长录制抖音直播，或排查已有下载和录制任务。适用于用户提供视频链接、直播间链接或房间 ID 后要求实际操作的任务。
---

# 使用 dy-capture

在 dy-capture 仓库根目录使用 `node dist/cli.js`。如果还没构建，安装依赖并运行 `npm run build`。仓库外可用已安装的 `dy-capture` 替换示例中的 `node dist/cli.js`。选项以对应子命令的 `--help` 为准。

## 下载短视频

```sh
node dist/cli.js download --json --outdir "$OUTPUT_DIR" "$VIDEO_URL"
```

接受抖音短链和完整视频链接。多条链接可作位置参数传入，也可用 `--file "$URL_LIST"`。只有单条链接可以用 `--output` 指定文件名。默认保留已有文件，用户明确要求替换时才加 `--overwrite`。

等待命令结束。下载处理阶段的 stdout 是一份 JSON，日志在 stderr。检查退出码和 `results[].success`，逐条报告成功项的 `outputPath` 或失败项的 `error`。参数解析失败可能没有 JSON，直接读 stderr。退出码和校验字段见[下载指南](../../../docs/downloading.md#退出码)。

## 限时录制直播

```sh
node dist/cli.js record "$ROOM" --duration "$DURATION_SECONDS" --output "$OUTPUT_DIR"
```

`ROOM` 是用户给出的数字房间 ID 或 `live.douyin.com` 直播间链接。将用户要求的时长转换为整数秒。`record` 省略时长会持续到下播或手动停止，短时验证应指定一个明确时长。

启动日志表示一次录制尝试。通过 FFmpeg 进度或输出文件增长确认正在写入。等待退出和产物清单；需要核实可读性时，可对生成的文件运行 `ffprobe -v error -show_streams "$FILE"`。提前结束时发送 `SIGINT` 或 `SIGTERM` 并等待收尾，按实际状态报告完整或部分文件。

用户明确需要从配置启动多个房间或持续监控时，见[直播录制指南](../../../docs/recording.md)。`batch` 和 `watch` 默认会读取当前目录的 `config/config.json`，仓库示例含已启用房间。验证指定房间时用 `-c` 提供对应配置。

## 排查失败

- 依赖或环境错误时运行 `node dist/cli.js doctor`。指定视频采集失败时，可用 `doctor --url "$VIDEO_URL"` 探测页面详情；下载是否成功仍由 `download` 的结果确认。
- 直播 API 返回空响应时，`hybrid` 录制可以尝试浏览器探流。`watch` 的未知状态也可触发浏览器回退，是否开始写入仍看录制进度和文件。
- 需要登录态且用户已提供本地 Cookie 文件时，为 `record`、`watch` 或 `download` 加 `--cookies-file "$COOKIE_FILE"`。`batch` 从配置读取 `api.cookies`。认证文件放在仓库外，输出和报告中只引用文件路径。
- 常见错误和依赖安装见[故障排除](../../../docs/troubleshooting.md)。
