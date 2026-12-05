# 开发指南

## 准备

```bash
node -v        # 18+
npm install
npm run build
```

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm run build` | 编译 TypeScript 到 `dist/` |
| `npm run dev -- <args>` | 用 tsx 直接运行源码（无需编译） |
| `npm run lint` | ESLint 检查 |
| `npm run format` | Prettier 格式化 |
| `npm run type-check` | 类型检查（不产出文件） |
| `npm test` | 先构建，再跑 `node --test` |
| `npm run fixture:record -- '<链接>'` | 重新采集契约 fixture |

跑单个测试文件：

```bash
npm run build
node --test test/cli.test.mjs
```

## 架构分层

```text
CLI（commander）
  └─ cli/commands/*        命令注册与参数
       └─ cli/handlers/*   用例编排（录制、批量、下载、自检）
            ├─ core/*      流探测、任务管理、浏览器控制
            ├─ api/*       直播 API 与签名
            ├─ recorders/* FFmpeg 录制器
            └─ download/*  短视频采集、选流、传输、元数据
```

原则：

- 命令层只做参数解析与输出，业务逻辑落在 handlers。
- 下载链路的解析、选流、传输、重试各自独立，改动时尽量只动一层。
- 纯逻辑（选流、Cookie 解析、重试判定）不依赖网络与外部进程，便于单测。

## 模块职责

| 路径 | 职责 |
|---|---|
| `src/cli.ts` | 程序装配、全局选项、退出码处理 |
| `src/cli/commands/` | 各子命令注册（record / watch / batch / download / doctor） |
| `src/cli/parsers.ts` | 参数校验与解析 |
| `src/cli/output.ts` | JSON 输出、stderr 写入与 Cookie 脱敏 |
| `src/cli/handlers/` | 录制、批量、下载、自检的用例编排 |
| `src/download/douyinVideoDetails.ts` | 拦截 detail 响应、解析候选流与 CDN 白名单 |
| `src/download/quality.ts` | 纯函数选流（档位与分辨率排序） |
| `src/download/douyinMedia.ts` | 源流探测、轨道匹配、音视频合并与成品检查 |
| `src/download/browserSession.ts` | 浏览器启动与 UA / 视口 / Cookie 准备 |
| `src/download/metadata.ts` | 页面元数据提取 |
| `src/download/transfer.ts` | 单文件传输、Range 续传、stderr 进度 |
| `src/download/retry.ts` | 分阶段可重试判定与指数退避 |
| `src/download/videoDownloader.ts` | 采集 → 落盘 → 合并的编排 |
| `src/core/recordingSession.ts` | 三个录制入口共享的探流、重连、停止与产物清单 |
| `src/core/taskManager.ts` | 录制会话的并发限制与房间去重 |
| `src/monitor/roomWatcher.ts` | 轮询并报告已确认的直播状态 |
| `src/api/` | 直播 API 客户端与签名 |
| `src/recorders/` | FLV / HLS / 分段录制器 |
| `src/config/configManager.ts` | 配置加载、校验与生成 |
| `src/utils/` | 日志、错误码、Cookie、二进制探测等 |
| `scripts/record-detail-fixture.mjs` | 采集并脱敏契约 fixture |

## 测试

- 使用 Node 内置 `node:test`，测试文件位于 `test/*.mjs`，针对 `dist/` 运行。
- 录制器测试会实际调用 FFmpeg；下载测试通过本地 HTTP 服务与 mock 浏览器，不依赖外网。
- 契约测试用 `test/fixtures/aweme-detail.json` 检查解析器与已保存样本的兼容性。线上契约用 `doctor --url <链接>` 探测。

提交前至少执行：

```bash
npm run lint && npm run type-check && npm test
```

## 契约维护

唯一事实源是 `docs/contracts/douyin-web.md`。抖音改版时的标准动作：

1. `node dist/cli.js doctor --url '<链接>'` 检查真实链接的采集和详情解析。默认自检检查本地依赖、固定样本和 fixture
2. `npm run fixture:record -- '<链接>'` 重采 fixture，对比 diff
3. 更新解析逻辑与契约文档
4. `npm test` 回归

fixture 采集脚本会脱敏：只保留解析依赖字段，URL 只保留 CDN 主机名。

## 发布

1. 更新 `package.json` 的 `version` 与 `CHANGELOG.md`
2. 确认 `npm run lint && npm run type-check && npm test` 全绿
3. 打 `v*` tag，发布 npm 包
4. CI 在 Node 18 / 20 / 22 上运行同样的检查（见 `.github/workflows/ci.yml`）

## 约定

- **下载输出**以 stdout 返回路径或一个 JSON 汇总。参数解析错误写入 stderr，stdout 为空。
- **退出码**：`0` 成功、`1` 一般失败、`2` 参数错误、`3` 依赖缺失、`4` 契约漂移。
- **安全**：不内置默认 Cookie；日志与错误中不得出现 Cookie 明文。
- **重试**：确定性错误（链接无效、契约漂移、缺少依赖、输出已存在）不重试。
