import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DEFAULT_DOWNLOAD_QUALITY, type Quality } from '../constants.js';
import { hasBinary, ffmpegBinary, ffprobeBinary, missingBinaryError } from '../utils/binaries.js';
import { parseCookieHeader } from '../utils/cookies.js';
import { AppError } from '../utils/errors.js';
import { selectTracks } from './quality.js';
import type { VideoDetails } from './douyinVideoDetails.js';

export const DOUYIN_REFERER = 'https://www.douyin.com/';
const runCommand = promisify(execFile);

export interface MediaTrack {
  url: string;
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export type ProbeFn = (url: string, signal: AbortSignal) => Promise<MediaTrack>;

interface ExpectedTracks {
  duration?: number;
  hasAudio: boolean;
}

export interface MediaSources {
  videoUrl: string;
  audioUrl?: string;
  /** 是否已用 ffprobe 检查源流 */
  verified: boolean;
  expectedTracks?: ExpectedTracks;
}

export interface ResolveOptions {
  quality?: Quality;
  cookies?: string;
  /** 注入式探测函数，测试时可绕过真实的 ffprobe */
  probe?: ProbeFn;
  /** 是否具备探测能力（默认检查 ffprobe 是否可用） */
  probeAvailable?: () => Promise<boolean>;
}

function sameDuration(first: number, second: number): boolean {
  return Math.abs(first - second) <= 0.5;
}

function probeMedia(
  url: string,
  userAgent: string,
  signal: AbortSignal,
  cookies?: string
): Promise<MediaTrack> {
  const inputOptions = [
    '-rw_timeout',
    '8000000',
    '-user_agent',
    userAgent,
    '-referer',
    DOUYIN_REFERER,
  ];
  if (cookies && !/[\r\n]/.test(cookies)) {
    // FFmpeg matches the cookie against its Host header, including a non-default port.
    const { host } = new URL(url);
    const scopedCookies = parseCookieHeader(cookies)
      .map(({ name, value }) => `${name}=${value}; path=/; domain=${host};`)
      .join('\n');
    if (scopedCookies) inputOptions.push('-cookies', scopedCookies);
  }
  return readTracks(url, inputOptions, signal);
}

async function readTracks(
  source: string,
  inputOptions: string[],
  signal: AbortSignal
): Promise<MediaTrack> {
  const { stdout } = await runCommand(
    ffprobeBinary(),
    [
      '-v',
      'error',
      ...inputOptions,
      '-show_entries',
      'format=duration:stream=codec_type',
      '-of',
      'json',
      source,
    ],
    { timeout: 15000, signal }
  );
  const media: { format?: { duration?: string }; streams?: { codec_type: string }[] } =
    JSON.parse(stdout);
  return {
    url: source,
    duration: Number(media.format?.duration),
    hasVideo: media.streams?.some((stream) => stream.codec_type === 'video') ?? false,
    hasAudio: media.streams?.some((stream) => stream.codec_type === 'audio') ?? false,
  };
}

/**
 * 选出可下载的媒体源。
 *
 * 缺少 ffprobe 时：
 * - 视频无独立音轨 → 直接取最高优先级候选，标记 `verified: false`（无需 FFmpeg）
 * - 视频有独立音轨 → 抛出带安装指引的错误（合并必须有 FFmpeg）
 */
export async function resolveMediaSources(
  details: VideoDetails,
  userAgent: string,
  timeout: number,
  options: ResolveOptions = {}
): Promise<MediaSources> {
  const quality = options.quality ?? DEFAULT_DOWNLOAD_QUALITY;
  const candidates = selectTracks(details.tracks, quality);
  if (!candidates.length) throw new Error('未找到可用的视频流');

  const probeAvailable = options.probeAvailable
    ? await options.probeAvailable()
    : await hasBinary(ffprobeBinary());
  if (!probeAvailable) {
    if (details.hasSeparateAudio) throw missingBinaryError('ffprobe');
    return { videoUrl: candidates[0].url, verified: false };
  }

  const signal = AbortSignal.timeout(timeout);
  const probe: ProbeFn =
    options.probe ??
    ((url, probeSignal) => probeMedia(url, userAgent, probeSignal, options.cookies));
  let probeFailed = false;
  const inspect = async (url: string): Promise<MediaTrack | undefined> => {
    if (signal.aborted) return;
    try {
      return await probe(url, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw missingBinaryError('ffprobe');
      }
      probeFailed = true;
      return undefined;
    }
  };

  const selected = (video: MediaTrack, audioUrl?: string): MediaSources => ({
    videoUrl: video.url,
    ...(audioUrl ? { audioUrl } : {}),
    verified: true,
    expectedTracks: {
      hasAudio: video.hasAudio || audioUrl !== undefined,
      duration: details.duration ?? (video.duration > 0 ? video.duration : undefined),
    },
  });

  let videoOnly: MediaTrack | undefined;
  const audioProbes = new Map<string, MediaTrack | undefined>();
  for (const track of candidates) {
    if (signal.aborted) break;
    const video = await inspect(track.url);
    if (!video?.hasVideo || (details.duration && !sameDuration(video.duration, details.duration))) {
      continue;
    }
    if (video.hasAudio) return selected(video);

    videoOnly ??= video;
    for (const audioUrl of details.audioUrls) {
      if (signal.aborted) break;
      if (!audioProbes.has(audioUrl)) audioProbes.set(audioUrl, await inspect(audioUrl));
      const audio = audioProbes.get(audioUrl);
      if (audio?.hasAudio && !audio.hasVideo && sameDuration(audio.duration, video.duration)) {
        return selected(video, audio.url);
      }
    }
  }

  if (videoOnly && !details.hasSeparateAudio) {
    return selected(videoOnly);
  }
  if (signal.aborted) throw new Error('检查媒体流超时，请重试或增大 --timeout');
  if (probeFailed) throw new Error('读取抖音媒体流失败，请检查网络连接后重试');
  if (videoOnly) {
    throw new AppError('该视频声明了独立音轨，但无法读取时长匹配的音频流', 'CONTRACT_DRIFT');
  }
  throw new AppError('未找到与作品详情时长匹配的视频流', 'CONTRACT_DRIFT');
}

export async function verifyArtifact(
  outputPath: string,
  expected: ExpectedTracks,
  timeout: number
): Promise<void> {
  let media: MediaTrack;
  try {
    media = await readTracks(
      path.resolve(outputPath),
      ['-protocol_whitelist', 'file'],
      AbortSignal.timeout(timeout)
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw missingBinaryError('ffprobe');
    throw new AppError('无法读取下载成品的媒体信息', 'UNKNOWN', error);
  }

  if (
    !media.hasVideo ||
    (expected.hasAudio && !media.hasAudio) ||
    (expected.duration !== undefined && !sameDuration(media.duration, expected.duration))
  ) {
    throw new AppError('下载成品缺少所需轨道或时长与源流不符', 'UNKNOWN');
  }
}

export async function muxMedia(
  videoPath: string,
  audioPath: string,
  completedPath: string
): Promise<void> {
  await runCommand(ffmpegBinary(), [
    '-nostdin',
    '-y',
    '-v',
    'error',
    '-i',
    videoPath,
    '-i',
    audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    completedPath,
  ]);
}
