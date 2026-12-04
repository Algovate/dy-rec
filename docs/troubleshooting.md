# 故障排除

## npm start 参数问题

普通位置参数可以直接传给脚本；只有以 `-` 开头的参数需要用 `--` 分隔，否则可能被 npm 自己解析：

```bash
# ✅ 位置参数可直接传
npm start 379595210124

# ✅ 以 - 开头的参数需要 -- 分隔
npm start -- --verbose

# ✅ 或直接运行编译后的代码
node dist/cli.js 379595210124
```

## FFmpeg 或 ffprobe 未找到

录制功能强依赖 FFmpeg 与 ffprobe，请确保它们已安装并配置到 PATH。

短视频下载的依赖是**按需**的：只有视频的音轨独立、需要合并时才会强制要求 FFmpeg。缺少 FFmpeg 时，普通视频会跳过音画校验并继续下载（输出中会提示）。如果你希望始终校验音画，请安装 FFmpeg。

```bash
ffmpeg -version
ffprobe -version
```

如果未安装，请根据你的操作系统安装 FFmpeg：

- **macOS**: `brew install ffmpeg`
- **Ubuntu/Debian**: `sudo apt install ffmpeg`
- **Windows**: 从 [FFmpeg 官网](https://ffmpeg.org/download.html) 下载并配置到 PATH

下载命令也支持用 `FFMPEG_PATH` 和 `FFPROBE_PATH` 指定对应的可执行文件。

## 编译错误

如果遇到编译错误，确保使用正确的命令：

```bash
# ✅ 正确：使用 npm run build
npm run build

# ❌ 错误：直接运行 tsc src/cli.ts（不会使用 tsconfig.json）
tsc src/cli.ts
```

## API 模式失败

推荐使用 `hybrid` 模式（默认），它会自动在 API 模式失败时回退到浏览器模式。

如果强制使用 `-m api` 模式失败，可能的原因：

1. **需要 Cookie**: 抖音 API 有反爬虫机制，且程序不再内置默认 Cookie，`api` 模式必须显式提供
   ```bash
   node dist/cli.js 379595210124 -m api --cookies-file cookie.txt
   ```

2. **API 已更新**: 抖音可能更新了 API 格式，此时应使用浏览器模式

3. **网络问题**: 检查网络连接和防火墙设置

**建议**: 使用默认的 `hybrid` 模式，无需额外配置即可正常工作。

## 下载退出码速查

| 退出码 | 可能原因 | 处理 |
|---|---|---|
| `0` | 成功 | — |
| `1` | 网络/HTTP 错误、输出文件已存在、批量混合失败 | 重试；或加 `--overwrite`；看 stderr 中的逐条 `[失败]` |
| `2` | 参数错误、链接无法解析 | 检查命令选项与链接；短链需完整可访问 |
| `3` | 缺少 FFmpeg（分离音轨需合并） | 安装 FFmpeg，或设置 `FFMPEG_PATH` / `FFPROBE_PATH` |
| `4` | 契约漂移：页面有效但读不到播放信息 | 跑 `node dist/cli.js doctor`，必要时重采 fixture |

更多说明见 [使用指南](usage.md#退出码与-json-输出)。

## 输出路径重复问题

出现 `downloads/downloads/` 这类重复层级，通常是把相对路径又拼了一次：

1. 短视频下载：`--outdir` 只写目录（如 `--outdir downloads`）；`-o` 只写文件名时不要再带目录
2. 录制：配置文件 `output.dir` 用相对路径（如 `./downloads`），或统一用绝对路径，避免两者混用

## 录制中断

如果录制经常中断，可以尝试：

1. 使用 `--format fmp4` 或 `--format ts` 格式（中断安全）
2. 启用自动重连（配置文件中设置 `reconnect: true`）
3. 检查网络连接稳定性
4. 使用分段录制（`--segment`）

## 浏览器模式启动失败

如果浏览器模式启动失败：

1. 确保已安装 Chromium/Chrome
2. 检查系统权限设置
3. 下载短视频时用 `download --headful` 查看浏览器窗口。批量录制或监听时可设置配置项 `browser.headless` 为 `false`。
4. 检查防火墙和代理设置

