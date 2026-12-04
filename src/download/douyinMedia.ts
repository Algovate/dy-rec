import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DOUYIN_VIDEO_BASE_URL } from '../constants.js';
import type { VideoDetails } from './douyinVideoDetails.js';

export const DOUYIN_REFERER = DOUYIN_VIDEO_BASE_URL + '/';
const runCommand = promisify(execFile);

interface MediaTrack {
  url: string;
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface MediaSources {
  videoUrl: string;
  audioUrl?: string;
}

function sameDuration(first: number, second: number): boolean {
  return Math.abs(first - second) <= 0.5;
}

async function probeMedia(
  url: string,
  userAgent: string,
  signal: AbortSignal
): Promise<MediaTrack> {
  const { stdout } = await runCommand(
    process.env.FFPROBE_PATH || 'ffprobe',
    [
      '-v',
      'error',
      '-rw_timeout',
      '8000000',
      '-user_agent',
      userAgent,
      '-referer',
      DOUYIN_REFERER,
      '-show_entries',
      'format=duration:stream=codec_type',
      '-of',
      'json',
      url,
    ],
    { timeout: 15000, signal }
  );
  const media: { format?: { duration?: string }; streams?: { codec_type: string }[] } =
    JSON.parse(stdout);
  return {
    url,
    duration: Number(media.format?.duration),
    hasVideo: media.streams?.some((stream) => stream.codec_type === 'video') ?? false,
    hasAudio: media.streams?.some((stream) => stream.codec_type === 'audio') ?? false,
  };
}

export async function resolveMediaSources(
  details: VideoDetails,
  userAgent: string,
  timeout: number
): Promise<MediaSources> {
  const signal = AbortSignal.timeout(timeout);
  let probeFailed = false;
  const inspect = async (url: string): Promise<MediaTrack | undefined> => {
    if (signal.aborted) return;
    try {
      return await probeMedia(url, userAgent, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error('找不到 ffprobe，请安装 FFmpeg 或设置 FFPROBE_PATH');
      }
      probeFailed = true;
      return undefined;
    }
  };

  let videoOnly: MediaTrack | undefined;
  const audioProbes = new Map<string, MediaTrack | undefined>();
  for (const url of details.videoUrls) {
    if (signal.aborted) break;
    const video = await inspect(url);
    if (!video?.hasVideo || (details.duration && !sameDuration(video.duration, details.duration))) {
      continue;
    }
    if (video.hasAudio) return { videoUrl: video.url };

    videoOnly ??= video;
    for (const audioUrl of details.audioUrls) {
      if (signal.aborted) break;
      if (!audioProbes.has(audioUrl)) audioProbes.set(audioUrl, await inspect(audioUrl));
      const audio = audioProbes.get(audioUrl);
      if (audio?.hasAudio && !audio.hasVideo && sameDuration(audio.duration, video.duration)) {
        return { videoUrl: video.url, audioUrl: audio.url };
      }
    }
  }

  if (videoOnly && !details.hasSeparateAudio) return { videoUrl: videoOnly.url };
  if (signal.aborted) throw new Error('检查媒体流超时，请重试或增大 --timeout');
  if (videoOnly) throw new Error('该视频声明了独立音轨，但无法读取时长匹配的音频流');
  if (probeFailed) throw new Error('读取抖音媒体流失败，请检查网络连接后重试');
  throw new Error('未找到与作品详情时长匹配的视频流');
}

export async function muxMedia(
  videoPath: string,
  audioPath: string,
  completedPath: string
): Promise<void> {
  await runCommand(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-nostdin',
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
