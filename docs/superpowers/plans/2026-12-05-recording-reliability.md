# dy-capture 渐进重设计实施计划

**目标** 让监控在同场直播内恢复录制，统一录制生命周期，防止下载发布拼接错误或无法识别的媒体。

**范围** 保留 Node.js 18、现有 CLI 命令、配置、退出码和下载 JSON 既有字段。复用现有录制器、FFmpeg、下载管线和抖音解析逻辑。

## 1. 同场直播恢复

- [x] 在 `test/configCommands.test.mjs` 复现首次探流失败、房间继续在线时重新录制。
- [x] `RoomWatcher` 将已确认的在线观测传给 `watchRooms`，后者只在任务缺失且房间退避期结束时入队。未知状态保持最近一次确认，确认下播后停录并清除退避。
- [x] 用 `node --test test/configCommands.test.mjs` 验证恢复、并发和关停。

## 2. 共享录制会话

- [x] 验证单房间命令重连时重新探流，使用不同文件名，录制总时长跨重试生效。
- [x] 将探流、录制器选择、重试、停止、产物收集和元数据移入 `RecordingSession`。`TaskManager` 负责排队和并发，单房间 CLI 负责进度和信号。
- [x] 列出实际生成的文件，区分已完成和可能未收尾的文件。已有单文件元数据继续写入相同路径。
- [x] 用 `node --test test/recordOptions.test.mjs test/configCommands.test.mjs` 验证真实 FFmpeg、分段、不同输入协议和停止行为。

## 3. 安全续传与成品检查

- [x] 本地 HTTP 回归覆盖强 ETag 续传、错误范围、内容版本变化和从头下载。
- [x] `transfer.ts` 只在可确认资源身份和字节范围时追加。错误范围或 416 触发一次完整请求，长度不一致的文件不得发布。
- [x] 保留下载 JSON 的 `verified` 源流含义，新增 `artifactVerified`。当可使用 ffprobe 时，在原子发布前验证成品轨道和已知时长。
- [x] 跑 `npm test`、`npm run lint` 和 `git diff --check`，同步使用文档。
