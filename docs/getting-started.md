# 快速开始

## 1. 检查环境

```bash
node -v            # 需要 18 或更高
ffmpeg -version    # 直播录制和独立音轨合并需要
ffprobe -version   # 检查下载源流和成品，声明独立音轨的视频必须安装
npm run build
node dist/cli.js --version
```

## 2. 运行自检

```bash
node dist/cli.js doctor
```

输出中：

- `✓` 通过
- `!` 警告。自检仍可成功，部分功能可能受限
- `✗` 失败（退出码为 `1`，需要先修复）

```bash
# 用真实视频链接检查浏览器采集和详情解析
node dist/cli.js doctor --url 'https://v.douyin.com/xxxxxx/'

# 指定其他契约 fixture（文件缺失时自检失败）
node dist/cli.js doctor --fixture ./test/fixtures/aweme-detail.json
```

常见失败与处理方式见 [故障排除](troubleshooting.md)。

## 3. 第一次录制

```bash
node dist/cli.js 379595210124
```

- `record` 是默认命令，`node dist/cli.js <roomId>` 等价于显式 `record`。
- 房间参数可以是数字 ID，也可以是 `live.douyin.com` 直播间链接。
- 默认使用 `hybrid` 模式：API 优先，失败自动回退浏览器。
- 产物写入 `./output/recordings`，文件名形如 `douyin_<roomId>_<主播名>_<时间>.mp4`，并伴随同名的 `.json` 元数据。

按 `Ctrl+C` 可停止录制。

## 4. 第一次下载

```bash
node dist/cli.js download 'https://v.douyin.com/xxxxxx/'
```

- 支持短链与完整视频链接；也支持一次传多个链接或 `--file` 读取列表。
- 默认选择最高分辨率，产物写入 `./output/downloads`，以视频 ID 命名。
- 同时生成 `<文件名>.json`，其中 `verified` 表示源流是否已检查，`artifactVerified` 表示本地成品是否已检查。
- 默认不覆盖已有文件；需要替换时加 `--overwrite`。

完整选项见 [短视频下载](downloading.md)。

## 5. 命令调用方式

```bash
# 直接用编译产物（各文档示例统一用这种写法）
node dist/cli.js <command> [options]

# 全局安装或 npm link 之后
dy-capture <command> [options]
```

**npm 参数规则**：位置参数可直接传给脚本（如 `npm start 379595210124`）；以 `-` 开头的参数需要用 `--` 分隔，避免被 npm 自身解析，例如 `npm start -- --verbose 379595210124`。

## 下一步

- 录制模式、格式与分段：[直播录制](recording.md)
- 下载画质、重试与批量：[短视频下载](downloading.md)
- 批量与监听所需的配置文件：[配置说明](configuration.md)
- 遇到问题：[故障排除](troubleshooting.md)
