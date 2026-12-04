import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DOUYIN_VIDEO_BASE_URL } from '../constants.js';
import { Logger } from '../utils/logger.js';

export const DOUYIN_REFERER = DOUYIN_VIDEO_BASE_URL + '/';
const runCommand = promisify(execFile);

interface MediaTrack {
  url: string;
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

interface Playback {
  duration: number;
  hasAudio: boolean;
}

export interface MediaSources {
  videoUrl: string;
  audioUrl?: string;
}

function sameDuration(first: number, second: number): boolean {
  return Math.abs(first - second) <= 0.5;
}

async function probeMedia(url: string, userAgent: string): Promise<MediaTrack> {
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
    { timeout: 15000 }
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
  candidates: Iterable<string>,
  playback: Playback | undefined,
  userAgent: string
): Promise<MediaSources> {
  const probes = await Promise.allSettled(
    Array.from(candidates, (url) => probeMedia(url, userAgent))
  );
  const tracks = probes.flatMap((probe) => (probe.status === 'fulfilled' ? [probe.value] : []));
  const videos = tracks.filter(
    (track) => track.hasVideo && (!playback || sameDuration(track.duration, playback.duration))
  );
  const video = videos.find((track) => track.hasAudio) ?? videos[0];
  if (!video) {
    throw new Error('无法识别与网页播放时长匹配的视频流，请确认 ffprobe 已安装');
  }

  const audio = video.hasAudio
    ? undefined
    : tracks.find(
        (track) => track.hasAudio && !track.hasVideo && sameDuration(track.duration, video.duration)
      );
  if (!video.hasAudio && !audio) {
    if (playback?.hasAudio || probes.some((probe) => probe.status === 'rejected')) {
      throw new Error('未能获取完整音轨，请重试下载');
    }
    Logger.warn('[VideoDownloader] 播放请求中未找到匹配的音轨，将保存纯视频文件');
  }

  return { videoUrl: video.url, audioUrl: audio?.url };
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
