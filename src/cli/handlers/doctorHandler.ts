import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { getErrorMessage } from '../../utils/errors.js';
import { hasBinary, ffmpegBinary, ffprobeBinary } from '../../utils/binaries.js';
import { Logger } from '../../utils/logger.js';
import {
  MEDIA_CDN_URL,
  loadVideoDetails,
  parseVideoDetails,
} from '../../download/douyinVideoDetails.js';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

export const DEFAULT_FIXTURE_PATH = new URL(
  '../../../test/fixtures/aweme-detail.json',
  import.meta.url
);

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/**
 * 校验 CDN 正则仍能识别已知的媒体域名，并拒绝普通页面地址。
 */
export function checkCdnPattern(): DoctorCheck {
  const samples: [string, boolean][] = [
    ['https://v26-web.douyinvod.com/video/placeholder', true],
    ['https://v11-weba.douyinvod.com/video/placeholder', true],
    ['https://v11-web.douyinvod.com/video/placeholder', true],
    ['https://www.douyin.com/play', false],
    ['https://example.invalid/video', false],
  ];
  const mismatched = samples.filter(([url, expected]) => MEDIA_CDN_URL.test(url) !== expected);
  if (mismatched.length) {
    return {
      name: 'CDN 正则',
      status: 'fail',
      detail: `未按预期匹配: ${mismatched.map(([url]) => url).join(', ')}`,
    };
  }
  return { name: 'CDN 正则', status: 'ok', detail: `${samples.length} 个样本全部匹配预期` };
}

/**
 * 用真实响应 fixture 校验解析层契约；默认 fixture 缺失时提示警告。
 */
export async function checkContractFixture(fixturePath?: string | URL): Promise<DoctorCheck> {
  const target = fixturePath ?? DEFAULT_FIXTURE_PATH;
  const location = typeof target === 'string' ? target : target.pathname;

  if (!existsSync(target)) {
    return {
      name: '契约 fixture',
      status: fixturePath === undefined ? 'warn' : 'fail',
      detail: `未找到 ${location}，可运行 npm run fixture:record -- <抖音链接> 生成基线`,
    };
  }

  try {
    const payload = JSON.parse(await readFile(target, 'utf8')) as {
      aweme_detail?: { aweme_id?: string };
    };
    const videoId = payload.aweme_detail?.aweme_id;
    if (!videoId) {
      return { name: '契约 fixture', status: 'fail', detail: '缺少 aweme_detail.aweme_id' };
    }

    const details = parseVideoDetails(payload, videoId);
    if (!details) {
      return {
        name: '契约 fixture',
        status: 'fail',
        detail: '解析结果为 undefined：aweme_detail.video 结构可能已变化',
      };
    }
    if (!details.tracks.length) {
      return { name: '契约 fixture', status: 'fail', detail: '没有解析出任何候选视频流' };
    }
    if (!details.tracks.every((track) => MEDIA_CDN_URL.test(track.url))) {
      return {
        name: '契约 fixture',
        status: 'fail',
        detail: '存在未被 CDN 正则匹配的媒体地址',
      };
    }

    const gears = new Set(details.tracks.map((track) => track.gearName).filter(Boolean));
    return {
      name: '契约 fixture',
      status: 'ok',
      detail: `${details.tracks.length} 条候选流 / ${gears.size} 个码率档 / 时长 ${details.duration ?? '未知'}s / 独立音轨 ${
        details.hasSeparateAudio ? '是' : '否'
      }`,
    };
  } catch (error) {
    return { name: '契约 fixture', status: 'fail', detail: getErrorMessage(error) };
  }
}

export async function checkChromium(): Promise<DoctorCheck> {
  try {
    const executable = puppeteer.executablePath();
    if (!existsSync(executable)) {
      return {
        name: 'Chromium',
        status: 'fail',
        detail: `未找到浏览器：${executable}（运行 npx puppeteer browsers install chrome）`,
      };
    }
    const browser = await puppeteer.launch({
      headless: true,
      timeout: 10_000,
      protocolTimeout: 10_000,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    await browser.close();
    return { name: 'Chromium', status: 'ok', detail: executable };
  } catch (error) {
    return { name: 'Chromium', status: 'fail', detail: getErrorMessage(error) };
  }
}

export async function checkFfprobe(): Promise<DoctorCheck> {
  const binary = ffprobeBinary();
  if (await hasBinary(binary)) {
    return { name: 'ffprobe', status: 'ok', detail: binary };
  }
  return {
    name: 'ffprobe',
    status: 'warn',
    detail: `未找到 ${binary}：普通视频仍可下载，但会跳过音画校验；分离音轨的视频会失败`,
  };
}

export async function checkFfmpeg(): Promise<DoctorCheck> {
  const binary = ffmpegBinary();
  if (await hasBinary(binary)) {
    return { name: 'ffmpeg', status: 'ok', detail: binary };
  }
  return {
    name: 'ffmpeg',
    status: 'warn',
    detail: `未找到 ${binary}：仅在合并独立音轨时需要，缺失时对应视频会失败`,
  };
}

/**
 * 用真实链接探测一次浏览器 + 契约，不下载媒体
 */
export async function probeLive(url: string): Promise<DoctorCheck> {
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
  try {
    browser = await puppeteer.launch({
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
    const page = await browser.newPage();
    await page.setUserAgent(USER_AGENT);
    const details = await loadVideoDetails(page, url, 30000);

    return {
      name: '实时探测',
      status: 'ok',
      detail: `videoId ${details.videoId}，${details.tracks.length} 条候选流，独立音轨 ${
        details.hasSeparateAudio ? '是' : '否'
      }`,
    };
  } catch (error) {
    return { name: '实时探测', status: 'fail', detail: getErrorMessage(error) };
  } finally {
    await browser?.close();
  }
}

function format(check: DoctorCheck): string {
  const mark = check.status === 'ok' ? '✓' : check.status === 'warn' ? '!' : '✗';
  return `${mark} ${check.name}: ${check.detail}`;
}

export async function runDoctor(options: { url?: string; fixture?: string }): Promise<number> {
  const checks: DoctorCheck[] = [
    await checkChromium(),
    await checkFfprobe(),
    await checkFfmpeg(),
    checkCdnPattern(),
    await checkContractFixture(options.fixture),
  ];
  if (options.url) checks.push(await probeLive(options.url));

  Logger.log('');
  for (const check of checks) Logger.log(format(check));

  const failures = checks.filter((check) => check.status === 'fail').length;
  const warnings = checks.filter((check) => check.status === 'warn').length;
  Logger.log('');
  Logger.log(`结果: ${failures} 失败 / ${warnings} 警告 / ${checks.length} 项检查`);
  return failures > 0 ? 1 : 0;
}
