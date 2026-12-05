# dy-capture Agent 指南

dy-capture 是一个 TypeScript CLI，用于录制抖音直播和下载短视频。用户要求实际下载、录制或排查运行故障时，使用 [dy-capture Skill](.agents/skills/dy-capture/SKILL.md)。以下开发命令从仓库根目录运行。

## 准备环境

```sh
PUPPETEER_SKIP_DOWNLOAD=1 npm ci
npm run build
```

本地测试需要 FFmpeg。真实浏览器探流还需要 Chromium，安装见 [故障排除](docs/troubleshooting.md)。

## 修改与验证

- 修改 CLI 参数、别名或输出时，先查 `src/cli.ts`、`src/cli/commands/` 和 `src/cli/handlers/`，再按受影响的命令检查 `test/cli.test.mjs` 或 `test/jsonAndExitCodes.test.mjs`。
- 修改录制和监控时，复用 `src/core/recordingSession.ts` 的生命周期逻辑。检查 `test/recordOptions.test.mjs` 和 `test/configCommands.test.mjs` 中的停止、分段与重连覆盖。
- 修改视频采集、媒体选择或传输时，见 [接口契约](docs/contracts/douyin-web.md) 和 [开发指南](docs/development.md)。优先使用本地 HTTP 服务、mock 浏览器或脱敏样本复现问题。
- 用临时目录存放验证产物和配置，尤其是 `batch` 或 `watch` 用的房间列表。测试数据和诊断日志使用脱敏后的 Cookie 和签名 URL。
- 测试运行的是 `dist/`。单测前先执行 `npm run build`；完整验证用 `npm run lint && npm run type-check && npm test`。报告实际运行过的检查，并注明是否验证了真实抖音链路。
