/**
 * 采集真实的 `aweme/v1/web/aweme/detail/` 响应，脱敏后落盘为契约 fixture。
 *
 * 只保留解析层依赖的字段（aweme_id / duration / play_addr* / bit_rate / bit_rate_audio），
 * 其余作者、文案、封面、统计等信息一律丢弃；媒体 URL 归一化为占位路径，
 * 保留原始 CDN 主机名以便校验正则。
 *
 * 用法：
 *   node scripts/record-detail-fixture.mjs <抖音视频链接> [输出路径]
 *
 * 抖音改版后重跑一次即可刷新基线；diff 会直接反映字段结构的变化。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const DEFAULT_URL = 'https://v.douyin.com/cjMcPws-aYM/';
const DEFAULT_OUT = 'test/fixtures/aweme-detail.json';
const DETAIL_PATH = '/aweme/v1/web/aweme/detail/';
const CDN_HOST = /^https:\/\/v\d+-web[a-z]*\.douyinvod\.com/;

const pageUrl = process.argv[2] || DEFAULT_URL;
const outputPath = process.argv[3] || DEFAULT_OUT;

let assetCounter = 0;
function normalizeUrl(value) {
  if (typeof value !== 'string') return value;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return value;
  }
  if (!CDN_HOST.test(value)) {
    if (parsed.protocol !== 'https:') return value;
    return `https://example.invalid/asset/${++assetCounter}`;
  }
  const kind = parsed.pathname.includes('audio') ? 'audio' : 'video';
  return `${parsed.origin}/${kind}/placeholder-${++assetCounter}`;
}

function normalizeList(urlList) {
  if (!urlList) return urlList;
  if (Array.isArray(urlList)) return urlList.map(normalizeUrl);
  return Object.fromEntries(
    Object.entries(urlList).map(([key, value]) => [key, normalizeUrl(value)])
  );
}

function pickAddress(address) {
  return address?.url_list ? { url_list: normalizeList(address.url_list) } : undefined;
}

function buildFixture(payload) {
  const detail = payload?.aweme_detail;
  if (!detail?.video) throw new Error('响应中缺少 aweme_detail.video，无法生成 fixture');

  const video = detail.video;
  const fixtureVideo = { duration: video.duration };

  for (const key of ['play_addr', 'play_addr_h264', 'play_addr_265']) {
    const address = pickAddress(video[key]);
    if (address) fixtureVideo[key] = address;
  }

  const bitRates = Array.isArray(video.bit_rate) ? video.bit_rate : [];
  fixtureVideo.bit_rate = bitRates
    .map((rate) => ({ gear_name: rate?.gear_name, play_addr: pickAddress(rate?.play_addr) }))
    .filter((rate) => rate.play_addr);

  const audioRates = Array.isArray(video.bit_rate_audio) ? video.bit_rate_audio : [];
  if (audioRates.length) {
    fixtureVideo.bit_rate_audio = audioRates
      .map((rate) => ({ audio_meta: pickAddress(rate?.audio_meta) }))
      .filter((rate) => rate.audio_meta);
  }

  return {
    _meta: {
      capturedAt: new Date().toISOString(),
      sourcePage: pageUrl,
      note: '真实响应经脱敏：仅保留解析依赖字段，URL 已替换为占位路径',
    },
    aweme_detail: { aweme_id: '7000000000000000001', video: fixtureVideo },
  };
}

async function main() {
  const browser = await puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-zygote',
      '--disable-blink-features=AutomationControlled',
    ],
  });
  try {
    const page = await browser.newPage();
    await page.setUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    );

    const detailResponse = page.waitForResponse(
      (response) => {
        try {
          const url = new URL(response.url());
          return url.pathname === DETAIL_PATH && response.ok();
        } catch {
          return false;
        }
      },
      { timeout: 30000 }
    );

    await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((error) => {
      if (!/ERR_ABORTED/.test(error.message)) throw error;
    });

    const response = await detailResponse;
    const payload = await response.json();
    const fixture = buildFixture(payload);

    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, JSON.stringify(fixture, null, 2) + '\n', 'utf8');

    const tracks = fixture.aweme_detail.video.bit_rate.length;
    console.log(`fixture 写入: ${outputPath}`);
    console.log(
      `bit_rate 档位: ${tracks}，独立音轨: ${fixture.aweme_detail.video.bit_rate_audio ? '是' : '否'}`
    );
  } finally {
    await browser.close();
  }
}

await main();
