import type { HTTPResponse, Page } from 'puppeteer';
import { DOUYIN_VIDEO_BASE_URL } from '../constants.js';
import { AppError } from '../utils/errors.js';

export const MEDIA_CDN_URL = /^https:\/\/v\d+-web[a-z]*\.douyinvod\.com\//;

interface PlaybackAddress {
  url_list?: string[] | Record<string, string>;
}

interface VideoDetailResponse {
  aweme_detail?: {
    aweme_id?: string;
    video?: {
      duration?: number;
      play_addr?: PlaybackAddress;
      play_addr_h264?: PlaybackAddress;
      play_addr_265?: PlaybackAddress;
      bit_rate?: { gear_name?: string; play_addr?: PlaybackAddress }[];
      bit_rate_audio?: { audio_meta?: PlaybackAddress }[];
    };
  };
}

/**
 * 单个候选视频流。`resolution` 来自 `bit_rate[].gear_name`，
 * 无法解析时为 undefined —— 选流时排在已知分辨率之后。
 */
export interface VideoTrack {
  url: string;
  resolution?: number;
  gearName?: string;
}

export interface VideoDetails {
  videoId: string;
  duration?: number;
  tracks: VideoTrack[];
  audioUrls: string[];
  hasSeparateAudio: boolean;
}

function cdnUrls(addresses: (PlaybackAddress | undefined)[]): string[] {
  const urls = addresses.flatMap((address) => Object.values(address?.url_list ?? {}));
  return [...new Set(urls.filter((url) => typeof url === 'string' && MEDIA_CDN_URL.test(url)))];
}

/**
 * 从 `gear_name`（如 `normal_720_0`）解析分辨率。
 * 解析失败返回 undefined，绝不抛错 —— 老视频可能没有 gear_name。
 */
export function parseResolution(gearName?: string): number | undefined {
  if (!gearName) return undefined;
  const match = /_(\d+)_/.exec(gearName);
  if (!match) return undefined;
  const value = Number(match[1]);
  return value > 0 && value <= 4320 ? value : undefined;
}

export function parseVideoDetails(payload: unknown, videoId: string): VideoDetails | undefined {
  const item = (payload as VideoDetailResponse | null)?.aweme_detail;
  if (item?.aweme_id !== videoId || !item.video) return;
  const video = item.video;
  const bitRates = Array.isArray(video.bit_rate) ? video.bit_rate : [];
  const audioRates = Array.isArray(video.bit_rate_audio) ? video.bit_rate_audio : [];

  const tracks: VideoTrack[] = [];
  const seen = new Set<string>();
  const addTracks = (addresses: (PlaybackAddress | undefined)[], gearName?: string): void => {
    for (const url of cdnUrls(addresses)) {
      if (seen.has(url)) continue;
      seen.add(url);
      const track: VideoTrack = { url };
      const resolution = parseResolution(gearName);
      if (resolution !== undefined) track.resolution = resolution;
      if (gearName) track.gearName = gearName;
      tracks.push(track);
    }
  };

  // 先收集带分辨率的码率档，再补上无分辨率信息的默认地址，
  // 这样同一 URL 重复出现时保留信息更完整的版本。
  for (const rate of bitRates) addTracks([rate?.play_addr], rate?.gear_name);
  addTracks([video.play_addr_h264, video.play_addr, video.play_addr_265]);

  if (!tracks.length) return;

  return {
    videoId,
    duration:
      typeof video.duration === 'number' && video.duration > 0 ? video.duration / 1000 : undefined,
    tracks,
    audioUrls: cdnUrls(audioRates.map((rate) => rate?.audio_meta)),
    hasSeparateAudio: audioRates.length > 0,
  };
}

export async function loadVideoDetails(
  page: Page,
  pageUrl: string,
  timeout: number
): Promise<VideoDetails> {
  const controller = new AbortController();
  let detailTimer: NodeJS.Timeout | undefined;
  try {
    // Subscribe before navigation so a response arriving before DOMContentLoaded is captured.
    const [details] = await Promise.all([
      waitForVideoDetails(page, controller.signal),
      page
        .goto(pageUrl, { waitUntil: 'domcontentloaded', timeout })
        .catch((error) => {
          if (!error.message.includes('net::ERR_ABORTED')) throw error;
        })
        .then(() => {
          if (!controller.signal.aborted) {
            detailTimer = setTimeout(() => controller.abort(), timeout);
          }
        }),
    ]);
    if (!details) {
      // 页面是否已进入视频详情页，决定这是「链接无效」还是「契约漂移」
      const finalUrl = typeof page.url === 'function' ? page.url() : '';
      const reachedVideo = /\/video\/\d+/.test(finalUrl) || /[?&]modal_id=\d+/.test(finalUrl);
      throw new AppError(
        '未能读取目标视频的播放信息，请检查链接或增大 --timeout 后重试',
        reachedVideo ? 'CONTRACT_DRIFT' : 'INVALID_INPUT'
      );
    }
    return details;
  } finally {
    clearTimeout(detailTimer);
    controller.abort();
  }
}

async function waitForVideoDetails(
  page: Page,
  signal: AbortSignal
): Promise<VideoDetails | undefined> {
  const matches = new WeakMap<HTTPResponse, VideoDetails>();
  try {
    const response = await page.waitForResponse(
      async (response) => {
        const url = new URL(response.url());
        if (
          url.origin !== DOUYIN_VIDEO_BASE_URL ||
          url.pathname !== '/aweme/v1/web/aweme/detail/' ||
          !response.ok()
        )
          return false;
        const pageUrl = new URL(page.url());
        const videoId =
          pageUrl.pathname.match(/^\/video\/(\d+)(?:\/|$)/)?.[1] ??
          pageUrl.searchParams.get('modal_id');
        if (!videoId || !/^\d+$/.test(videoId)) return false;

        const payload = await response.json().catch(() => undefined);
        const details = parseVideoDetails(payload, videoId);
        if (!details) return false;
        matches.set(response, details);
        return true;
      },
      { timeout: 0, signal }
    );
    return matches.get(response);
  } catch (error) {
    if (signal.aborted || page.isClosed()) return;
    throw error;
  }
}
