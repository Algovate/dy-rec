# 抖音网页端契约（短视频下载）

本文件是 dy-capture 与 douyin-dl 共同依赖的单一事实源。两者使用同一个未公开接口与同一套 CDN 识别规则，抖音改版会同时影响两者，因此契约变化必须在此登记。

## 1. 接口

| 项 | 值 |
|---|---|
| 端点 | `https://www.douyin.com/aweme/v1/web/aweme/detail/` |
| 触发方式 | 浏览器打开视频页（`/video/<id>` 或 `modal_id=<id>`）后由页面自身发起 |
| 依赖 | 页面携带 `X-Bogus` / `a_bogus` 等签名参数，**不要**自行构造请求 |
| 获取方式 | 用 Puppeteer 或 Playwright 拦截响应并读取 JSON |

实现位置：`src/download/douyinVideoDetails.ts` 的 `waitForVideoDetails`。

## 2. 解析层依赖的字段

新增依赖需同时更新 fixture 与本文件。

| 字段 | 类型 | 用途 | 缺失影响 |
|---|---|---|---|
| `aweme_detail.aweme_id` | string | 与页面 URL 中的 videoId 校验一致 | 判定为不匹配，跳过该响应 |
| `aweme_detail.video.duration` | number（毫秒） | 转秒后用于候选流时长校验 | 跳过时长校验，可能选错档位 |
| `video.play_addr.url_list` | string[] 或 object | 兜底媒体地址 | 该来源不可用 |
| `video.play_addr_h264.url_list` | 同上 | 兜底媒体地址（H.264） | 同上 |
| `video.play_addr_265.url_list` | 同上 | 兜底媒体地址（H.265） | 同上 |
| `video.bit_rate[].gear_name` | string | 解析分辨率，形如 `normal_720_0` | 分辨率未知，选流退化 |
| `video.bit_rate[].play_addr.url_list` | 同上 | 分档媒体地址 | 该档不可用 |
| `video.bit_rate_audio` | object[] | 非空数组表示作品声明了独立音轨 | 缺失或为空时视为未声明独立音轨 |
| `video.bit_rate_audio[].audio_meta.url_list` | string[] 或 object | 独立音轨地址 | 该条目无法提供合并所需的音频 URL |

作品声明了独立音轨，但未提供可用的音频 URL 时，仍可选用通过校验且自带音轨的视频流。如果只找到无声视频流且无法匹配独立音轨，下载可能以契约漂移（`CONTRACT_DRIFT`，退出码 `4`）失败。

### 分辨率解析

- 规则：取 `gear_name` 中第一个 `_<数字>_`，数字需在 1–4320 之间，否则视为未知。
- 实测形态：`normal_720_0`、`low_720_0`、`low_540_0`、`lower_540_0`、`adapt_low_540_0`、`adapt_lowest_720_1`、`adapt_540_1`、`adapt_lower_540_1`。
- 同一档位会给出多个镜像 URL；解析层保留全部，选流时按顺序尝试。

## 3. 媒体 CDN

- 主机形态：`v<NN>-web[a-z]*.douyinvod.com`（实测 `v26-web`、`v11-weba`、`v11-web`）
- 识别正则：`^https://v\d+-web[a-z]*\.douyinvod\.com/`
- 非该域名的地址一律丢弃（详情页会混入页面地址与第三方占位）

实现位置：`src/download/douyinVideoDetails.ts` 的 `MEDIA_CDN_URL`；`doctor` 会用固定样本自检。

## 4. 契约 fixture

```bash
# 采集真实响应（抖音改版后重跑即可刷新基线）
npm run fixture:record -- 'https://v.douyin.com/xxxxxx/'
```

- 输出：`test/fixtures/aweme-detail.json`
- 脱敏规则（见 `scripts/record-detail-fixture.mjs`）：
  - 只保留第 2 节列出的字段；作者、文案、封面、音乐、统计等一律丢弃
  - `aweme_id` 替换为固定占位值
  - 媒体 URL 只保留原始 CDN 主机名，路径与查询串替换为 `placeholder-<n>`
  - 非 CDN 域名替换为 `example.invalid`
- 契约测试验证解析器和 CDN 规则与入库样本的兼容性。线上变化使用真实链接探测，并对比新旧 fixture

采集时机：抖音改版后、以及 douyin-dl 归档前。fixture 必须在改版前入库，否则前后无法对比。

## 5. 失败归因

`dy-capture doctor` 按层输出：

| 检查项 | 失败含义 | 下一步 |
|---|---|---|
| Chromium | 浏览器不可用 | `npx puppeteer browsers install chrome` |
| ffprobe / ffmpeg | 媒体检查或独立音轨合并依赖缺失 | 根据下载需求安装对应工具 |
| CDN 正则 | 固定 URL 样本与当前正则不符 | 对照样本检查 `MEDIA_CDN_URL` |
| 契约 fixture | 本地样本无法通过契约检查 | 检查样本、解析器和 CDN 规则 |
| 实时探测（`--url`） | 采集层或页面层问题 | 先确认链接可在未登录的浏览器中打开 |

## 6. 运行注意

- 媒体 URL 带时效签名，不能长期缓存或复用；每次下载都应重新采集。
- 不要自行构造 detail 请求；签名参数由页面生成。
- 同一作品的不同档位、不同镜像共用 `aweme_id` 与时长，选流需以时长校验为约束。

## 7. 变更记录

| 日期 | 变更 | 来源 |
|---|---|---|
| 2026-12-04 | 首次记录：detail 端点、8 档 `bit_rate`、CDN 主机形态、fixture 工作流 | 真实响应采集（短链视频，8 档 / 22 条候选 URL / 无独立音轨） |
