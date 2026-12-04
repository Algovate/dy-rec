# 开发指南

## 项目结构

```
src/
├── api/              # 直播 API 客户端与签名
├── cli/              # 命令注册、参数解析与 handlers
├── config/           # 配置管理
├── core/             # 任务管理、流探测与浏览器控制
├── download/         # 短视频下载（采集 / 选流 / 传输 / 元数据）
├── monitor/          # 监控模块
├── recorders/        # 录制器
├── types/            # 类型定义
├── utils/            # 日志、错误、Cookie、二进制探测等
└── cli.ts            # CLI 入口（装配子命令）
scripts/              # 维护脚本（契约 fixture 采集）
test/                 # node:test 测试
```

## 开发命令

```bash
# 编译 TypeScript
npm run build

# 开发模式（直接运行 TS，无需编译）
npm run dev 379595210124

# 代码检查
npm run lint

# 自动修复代码问题
npm run lint:fix

# 格式化代码
npm run format

# 检查代码格式
npm run format:check

# 类型检查（不生成文件）
npm run type-check

# 环境与契约自检
node dist/cli.js doctor

# 重新采集契约 fixture（抖音改版后）
npm run fixture:record -- 'https://v.douyin.com/xxxxxx/'
```

## TypeScript 配置

项目使用 TypeScript 编写，配置文件为 `tsconfig.json`。

**重要**: 请使用 `npm run build` 或 `tsc`（不带参数）来编译项目，不要直接运行 `tsc src/cli.ts`，因为那样不会使用 `tsconfig.json` 配置。

## 开发流程

1. 克隆项目并安装依赖
2. 使用 `npm run dev` 进行开发（无需编译）
3. 使用 `npm run lint` 检查代码
4. 使用 `npm run build` 编译项目
5. 使用 `npm test` 跑测试（会先构建）

## 下载模块与契约维护

下载链路按层拆分，改动时尽量只动一层：

| 模块 | 职责 |
|---|---|
| `src/download/douyinVideoDetails.ts` | 拦截 detail 响应、解析候选流与 CDN 白名单 |
| `src/download/quality.ts` | 纯函数选流（档位、分辨率排序） |
| `src/download/douyinMedia.ts` | 探测轨道、匹配时长、注入式 probe、合并 |
| `src/download/browserSession.ts` | 启动浏览器、UA/视口/Cookie 注入、关闭 |
| `src/download/metadata.ts` | 页面元数据提取（标题 / 作者 / 发布时间） |
| `src/download/transfer.ts` | 单文件传输、Range 续传、stderr 进度 |
| `src/download/retry.ts` | 分阶段可重试判定与指数退避 |
| `src/download/videoDownloader.ts` | 编排：采集 → 落盘 → 合并，返回结构化结果 |
| `src/cli/parsers.ts` | CLI 参数校验与解析 |
| `src/cli/commands/*.ts` | 各子命令注册（record / watch / batch / download / doctor） |
| `src/cli/output.ts` | JSON 输出与带 Cookie 脱敏的 stderr 写入 |
| `src/cli/handlers/doctorHandler.ts` | 分层自检（浏览器 / FFmpeg / 正则 / 契约 / 实时探测） |

契约的唯一事实源是 `docs/contracts/douyin-web.md`。抖音改版时的标准动作：

1. `node dist/cli.js doctor` 判断是哪一层坏了
2. 若契约变化，`npm run fixture:record -- '<链接>'` 重采 fixture，对比 diff
3. 更新解析逻辑与契约文档，再跑 `npm test`

