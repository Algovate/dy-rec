# 故障排除

## 先跑自检

```bash
node dist/cli.js doctor
```

| 符号 | 含义 | 退出码影响 |
|---|---|---|
| `✓` | 通过 | 无 |
| `!` | 警告（功能可能受限） | 无 |
| `✗` | 失败 | 使退出码变为 `1` |

默认 `doctor` 检查 Chromium、ffprobe、ffmpeg、固定 CDN 正则样本与本地契约 fixture。用 `--url <链接>` 可额外检查浏览器能否获取并解析该视频的详情。

---

## 依赖与安装

### 找不到 FFmpeg 或 ffprobe

直播录制需要 ffmpeg。下载使用 ffprobe 检查源流和成品，声明独立音轨的视频必须通过源流检查。选中的音视频轨道分开时，还需要 ffmpeg 合并。普通视频在缺少 ffprobe 时仍可下载。

```bash
ffmpeg -version
ffprobe -version
```

- macOS：`brew install ffmpeg`
- Ubuntu / Debian：`sudo apt install ffmpeg`
- Windows：从 [FFmpeg 官网](https://ffmpeg.org/download.html) 下载并配置 PATH

也可用 `FFMPEG_PATH` / `FFPROBE_PATH` 指向具体可执行文件。

### 找不到 Chromium

浏览器模式与下载都依赖浏览器：

```bash
npx puppeteer browsers install chrome
```

### Node 版本过低

需要 Node 18 或更高：

```bash
node -v
```

---

## 命令行与参数

### `npm start` 传参

位置参数可直接传；以 `-` 开头的参数需要 `--` 分隔，避免被 npm 解析：

```bash
npm start 379595210124
npm start -- --verbose 379595210124
```

### 退出码为 2

参数错误：选项值非法、缺少必填参数、链接无法解析。查看 stderr 中的具体报错；`--help` 可确认允许的取值。

### 未知选项

选项名拼写错误会直接报错并以退出码 `2` 结束。注意 `--cookies` 与 `--cookies-file` 互斥。

---

## 录制

### API 模式失败

程序不再内置默认 Cookie，`api` 模式必须显式提供：

```bash
node dist/cli.js 379595210124 -m api --cookies-file cookie.txt
```

或使用默认的 `hybrid` 模式，它会自动回退浏览器。

### 录制经常中断

1. 使用 `--format fmp4` 或 `--format ts`（中断安全）
2. `batch` 和 `watch` 可检查配置中的 `recording.reconnect`。单房间 `record` 默认在录制中断后重连
3. 使用分段录制：`--segment`
4. 检查网络稳定性

### 输出路径出现重复层级

例如 `downloads/downloads/`，通常是相对路径被拼接两次：

- 录制：配置 `output.dir` 统一写相对路径（如 `./output/recordings`）或统一写绝对路径
- 下载：`--outdir` 只写目录；`-o` 只写文件名时不要再带目录

### 浏览器模式启动失败

1. 确认 Chromium 可用（见上文）
2. 下载时用 `--headful` 观察浏览器实际行为
3. 批量/监听可将配置项 `browser.headless` 设为 `false`
4. 检查代理与防火墙

---

## 下载

### 退出码速查

| 退出码 | 原因 | 处理 |
|---|---|---|
| `0` | 成功 | — |
| `1` | 网络 / HTTP 错误、输出已存在、批量混合失败 | 重试；需要替换时加 `--overwrite`；查看 stderr 的逐条 `[失败]` |
| `2` | 参数错误、链接无法解析 | 检查选项与链接；短链需可正常打开 |
| `3` | 缺少必要的 ffprobe 或 ffmpeg | 安装缺少的工具，或设置对应的 `FFMPEG_PATH` / `FFPROBE_PATH` |
| `4` | 契约漂移：页面有效但读不到播放信息 | 用该链接运行 `doctor --url`，必要时重采 fixture |

### 文件已存在

默认不覆盖。确认要替换时：

```bash
node dist/cli.js download '<链接>' --overwrite
```

### 下载到没有声音的视频

先确认原视频有声音，再查看产物元数据的 `verified` 和 `artifactVerified`。若为 `false`，运行 `doctor` 查看 ffprobe 是否可用，并可用 `ffprobe -v error -show_streams <文件路径>` 检查本地文件是否含音轨。下载在缺少合并所需依赖时会以退出码 `3` 失败。

### 下载很慢或超时

- `--timeout` 控制单阶段超时（默认 30 秒），弱网可适当增大
- 默认重试 2 次。资源版本和响应范围可确认时会续传，具体条件见[断点续传](downloading.md#断点续传)
- 403/404 属于不可重试错误，重试不会改善

---

## 契约漂移

页面或接口字段变化时，下载可能返回退出码 `4`。默认自检只验证本地样本，线上排查应从同一个失败链接的实时探测开始。

处理流程：

```bash
# 1. 对失败的真实链接做实时探测
node dist/cli.js doctor --url '<抖音视频链接>'

# 2. 重新采集真实响应（脱敏后写入 test/fixtures/aweme-detail.json）
npm run fixture:record -- '<抖音视频链接>'

# 3. 对比 diff，更新解析逻辑与 docs/contracts/douyin-web.md

# 4. 回归
npm test
```

契约字段与 CDN 规则见 [接口契约](contracts/douyin-web.md)。

---

## 调试技巧

```bash
# 详细日志
node dist/cli.js download '<链接>' -v

# 观察浏览器行为
node dist/cli.js download '<链接>' --headful

# 只探测契约，不下载
node dist/cli.js doctor --url '<链接>'
```
