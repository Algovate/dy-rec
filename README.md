# dy-capture

抖音直播录制与短视频下载命令行工具。

- **直播**：单房间录制、批量录制、持续监控，API / 浏览器 / 混合三种检测模式，FLV 与 HLS 录制，MP4 / TS / fMP4 输出，分段与自动重连。
- **下载**：画质档位、分阶段重试、断点续传、Cookie、批量并发，以及 JSON 输出与约定退出码。
- **自检**：`doctor` 检查本地依赖、CDN 规则样本和契约 fixture。加 `--url` 可探测真实视频链接。

## 环境要求

| 依赖 | 版本 / 说明 |
|---|---|
| Node.js | 18 或更高 |
| `ffmpeg` | 直播录制和合并独立音轨时必需 |
| `ffprobe` | 检查下载源流和成品。声明独立音轨的视频必须安装，普通视频可跳过检查 |
| npm 或 yarn | 安装依赖 |

## 安装

```bash
git clone git@github.com:Algovate/dy-rec.git dy-capture
cd dy-capture
npm install
npm run build
```

可选：全局链接后可直接使用 `dy-capture` 命令。

```bash
npm link
dy-capture --version
```

## 60 秒上手

```bash
# 1. 环境与契约自检
node dist/cli.js doctor

# 2. 录制直播间（record 是默认命令，可省略）
node dist/cli.js 379595210124

# 3. 下载短视频
node dist/cli.js download 'https://v.douyin.com/xxxxxx/'

# 4. 持续监控配置中的房间
node dist/cli.js watch
```

产物默认位置：录制在 `./output/recordings`，下载在 `./output/downloads`。

## 文档

| 文档 | 内容 |
|---|---|
| [快速开始](docs/getting-started.md) | 环境检查、第一次录制与下载、命令调用方式 |
| [直播录制](docs/recording.md) | `record` / `batch` / `watch`、检测模式、输出格式、分段 |
| [短视频下载](docs/downloading.md) | 选项、画质、重试与续传、批量、JSON 与退出码 |
| [配置说明](docs/configuration.md) | 配置文件字段、默认值与校验规则 |
| [故障排除](docs/troubleshooting.md) | 按故障域组织的问题定位与处理 |
| [开发指南](docs/development.md) | 架构分层、模块职责、测试与契约维护 |
| [接口契约](docs/contracts/douyin-web.md) | 下载依赖的端点、字段与 CDN 规则 |

## 版本记录

见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

[MIT](LICENSE)
