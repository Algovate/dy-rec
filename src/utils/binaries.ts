/**
 * 外部可执行文件探测
 *
 * 下载链路只在「需要合并独立音轨」时才强制依赖 FFmpeg，
 * 因此这里提供带缓存的可用性检测，避免每次下载都重复探测。
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AppError } from './errors.js';

const runCommand = promisify(execFile);

/** 缓存键包含解析后的路径，避免 FFMPEG_PATH/FFPROBE_PATH 变化时命中陈旧结果 */
const availability = new Map<string, boolean>();

export function ffmpegBinary(): string {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

export function ffprobeBinary(): string {
  return process.env.FFPROBE_PATH || 'ffprobe';
}

/**
 * 判断可执行文件是否可用（带缓存）
 */
export async function hasBinary(binary: string): Promise<boolean> {
  const cached = availability.get(binary);
  if (cached !== undefined) return cached;

  let available = true;
  try {
    await runCommand(binary, ['-version'], { timeout: 5000 });
  } catch {
    available = false;
  }
  availability.set(binary, available);
  return available;
}

/**
 * 仅供测试使用：清除探测缓存
 */
export function resetBinaryCache(): void {
  availability.clear();
}

/**
 * 构造「缺少 FFmpeg」的明确错误，包含安装指引
 */
export function missingBinaryError(tool: 'ffmpeg' | 'ffprobe'): Error {
  const install =
    'macOS 可执行 `brew install ffmpeg`，Debian/Ubuntu 可执行 `sudo apt install ffmpeg`';
  return new AppError(
    `该视频的音轨与视频流相互独立，合并需要 FFmpeg（当前缺少 ${tool}）。` +
      `${install}，或用 FFMPEG_PATH / FFPROBE_PATH 指向可执行文件后重试。`,
    'MISSING_DEPENDENCY'
  );
}
