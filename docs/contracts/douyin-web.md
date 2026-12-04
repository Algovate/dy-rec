# 抖音网页端契约（短视频下载）

> 本文件是 **dy-rec 与 douyin-dl 共同依赖的单一事实源**。两个仓库使用同一个未公开接口和同一套 CDN 识别规则；抖音改版时会同时击穿两者，因此契约变化必须在此登记。

## 1. 接口

| 项 | 值 |
|---|---|
| 端点 | `https://www.douyin.com/aweme/v1/web/aweme/detail/` |
| 触发方式 | 浏览器打开视频页（`/video/<id>` 或 `modal_id=<id>`）后由页面自身发起 |
| 依赖 | 页面携带 `X-Bogus` / `a_bogus` 等签名参数；**不要**自行构造请求 |
| 获取方式 | Puppeteer/Playwright 拦截响应，读取 JSON |

实现位置：`src/download/douyinVideoDetails.ts`（`waitForVideoDetails`）。

## 2. 解析层依赖的字段

只允许依赖下表中的字段；新增依赖需同时更新 fixture 与本文档。

| 字段 | 类型 | 用途 | 缺失时的影响 |
|---|---|---|---|
| `aweme_detail.aweme_id` | string | 与页面 URL 中的 videoId 校验一致 | 直接判定为不匹配，跳过该响应 |
| `aweme_detail.video.duration` | number（毫秒） | 转秒后用于候选流时长校验 | 跳过时长校验，可能选中错误码率 |
| `video.play_addr.url_list` | string[] / object | 兜底媒体地址 | 该来源不可用 |
| `video.play_addr_h264.url_list` | 同上 | 兜底媒体地址（H.264） | 同上 |
| `video.play_addr_265.url_list` | 同上 | 兜底媒体地址（H.265） | 同上 |
| `video.bit_rate[].gear_name` | string | 解析分辨率（`_<width>_`，如 `normal_720_0`） | 分辨率未知，选流退化 |
| `video.bit_rate[].play_addr.url_list` | 同上 | 分档媒体地址 | 该档不可用 |
| `video.bit_rate_audio[].audio_meta.url_list` | 同上 | 独立音轨地址 | 无法合并，判定为无独立音轨 |

实测 `gear_name` 形态：`normal_720_0`、`low_720_0`、`low_540_0`、`lower_540_0`、`adapt_low_540_0`、`adapt_lowest_720_1`、`adapt_540_1`、`adapt_lower_540_1`。解析规则为「取第一个 `_<数字>_`」，数字范围 1–4320。

## 3. 媒体 CDN

- 主机形态：`v<NN>-web[a-z]*.douyinvod.com`（实测 `v26-web`、`v11-weba`、`v11-web`）
- 识别正则：`^https://v\d+-web[a-z]*\.douyinvod\.com/`
- 非该域名的地址一律丢弃（详情页会混入 `douyin.com` 页面地址与第三方占位）

实现位置：`src/download/douyinVideoDetails.ts` 的 `MEDIA_CDN_URL`；`dy-rec doctor` 会跑固定样本自检。

## 4. 契约 fixture 工作流

```bash
# 采集一次真实响应（抖音改版后重跑即可刷新基线）
npm run fixture:record -- 'https://v.douyin.com/xxxxxx/'
```

- 输出：`test/fixtures/aweme-detail.json`
- 脱敏规则（见 `scripts/record-detail-fixture.mjs`）：
  - 只保留上表中的字段，作者、文案、封面、音乐、统计等一律丢弃
  - `aweme_id` 替换为固定占位值
  - 媒体 URL 只保留原始 CDN 主机名，路径与查询串替换为 `placeholder-<n>`（非 CDN 域名替换为 `example.invalid`）
- 判读：`npm test` 中 `contractFixture` 用例变红 = 结构或 CDN 规则发生变化

**采集时机**：任何一次抖音改版后、以及归档 douyin-dl 之前。fixture 必须在改版前落库，否则前后无法对比。

## 5. 分层归因（`dy-rec doctor`）

| 检查项 | 失败含义 | 下一步 |
|---|---|---|
| Chromium | 浏览器不可用 | `npx puppeteer browsers install chrome` |
| ffprobe / ffmpeg | 可选依赖缺失 | 仅分离音轨视频受影响，按提示安装 |
| CDN 正则 | 域名形态变化 | 更新 `MEDIA_CDN_URL` + fixture |
| 契约 fixture | 字段结构变化 | 重采 fixture，对比 diff 定位字段 |
| 实时探测（`--url`） | 采集层/页面层问题 | 检查链接有效性、登录态、Cookie |

## 6. 变更记录

| 日期 | 变更 | 来源 |
|---|---|---|
| 2026-12-04 | 首次记录：detail 端点、8 档 `bit_rate`、CDN 主机形态、fixture 工作流 | 真实响应采集（短链视频，8 档 / 22 条候选 URL / 无独立音轨） |
