import type { HTTPResponse, Page } from 'puppeteer';
import { DOUYIN_VIDEO_BASE_URL } from '../constants.js';

const MEDIA_CDN_URL = /^https:\/\/v\d+-web[a-z]*\.douyinvod\.com\//;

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
      bit_rate?: { play_addr?: PlaybackAddress }[];
      bit_rate_audio?: { audio_meta?: PlaybackAddress }[];
    };
  };
}

export interface VideoDetails {
  videoId: string;
  duration?: number;
  videoUrls: string[];
  audioUrls: string[];
  hasSeparateAudio: boolean;
}

function cdnUrls(addresses: (PlaybackAddress | undefined)[]): string[] {
  const urls = addresses.flatMap((address) => Object.values(address?.url_list ?? {}));
  return [...new Set(urls.filter((url) => typeof url === 'string' && MEDIA_CDN_URL.test(url)))];
}

export function parseVideoDetails(payload: unknown, videoId: string): VideoDetails | undefined {
  const item = (payload as VideoDetailResponse | null)?.aweme_detail;
  if (item?.aweme_id !== videoId || !item.video) return;
  const video = item.video;
  const bitRates = Array.isArray(video.bit_rate) ? video.bit_rate : [];
  const audioRates = Array.isArray(video.bit_rate_audio) ? video.bit_rate_audio : [];
  const videoUrls = cdnUrls([
    video.play_addr_h264,
    video.play_addr,
    video.play_addr_265,
    ...bitRates.map((rate) => rate?.play_addr),
  ]);
  if (!videoUrls.length) return;

  return {
    videoId,
    duration:
      typeof video.duration === 'number' && video.duration > 0 ? video.duration / 1000 : undefined,
    videoUrls,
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
      throw new Error('未能读取目标视频的播放信息，请检查链接或增大 --timeout 后重试');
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
