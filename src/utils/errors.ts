/**
 * Error handling utilities
 */

export class AppError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly cause?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class StreamDetectionError extends AppError {
  constructor(message: string, cause?: unknown) {
    super(message, 'STREAM_DETECTION_ERROR', cause);
    this.name = 'StreamDetectionError';
  }
}

export class RecordingError extends AppError {
  constructor(message: string, cause?: unknown) {
    super(message, 'RECORDING_ERROR', cause);
    this.name = 'RecordingError';
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, cause?: unknown) {
    super(message, 'CONFIGURATION_ERROR', cause);
    this.name = 'ConfigurationError';
  }
}

export class FfmpegError extends AppError {
  constructor(
    message: string,
    public readonly exitCode: number,
    public readonly stderr?: string,
    cause?: unknown
  ) {
    super(message, 'FFMPEG_ERROR', cause);
    this.name = 'FfmpegError';
  }
}

export class StreamValidationError extends AppError {
  constructor(
    message: string,
    public readonly status: number,
    cause?: unknown
  ) {
    super(message, 'STREAM_VALIDATION_ERROR', cause);
    this.name = 'StreamValidationError';
  }
}

/**
 * Extract error message from unknown error
 */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return String(error);
}

/**
 * 下载链路的可归类错误，决定 CLI 退出码与 --json 的 error.code
 */
export type DownloadErrorCode =
  | 'INVALID_INPUT'
  | 'OUTPUT_EXISTS'
  | 'MISSING_DEPENDENCY'
  | 'CONTRACT_DRIFT'
  | 'NETWORK'
  | 'HTTP_ERROR'
  | 'UNKNOWN';

/** 退出码约定：0 成功 / 1 一般失败 / 2 参数错误 / 3 依赖缺失 / 4 契约漂移 */
export const EXIT_CODE_BY_ERROR: Record<DownloadErrorCode, number> = {
  INVALID_INPUT: 2,
  OUTPUT_EXISTS: 1,
  MISSING_DEPENDENCY: 3,
  CONTRACT_DRIFT: 4,
  NETWORK: 1,
  HTTP_ERROR: 1,
  UNKNOWN: 1,
};

export function classifyDownloadError(error: unknown): DownloadErrorCode {
  if (error instanceof AppError && error.code && error.code in EXIT_CODE_BY_ERROR) {
    return error.code as DownloadErrorCode;
  }

  const message = getErrorMessage(error);
  if (/未能读取目标视频的播放信息|aweme_detail|解析结果/.test(message)) return 'CONTRACT_DRIFT';
  if (/作品详情时长匹配|声明了独立音轨/.test(message)) return 'CONTRACT_DRIFT';
  if (/输出文件已存在/.test(message)) return 'OUTPUT_EXISTS';
  if (/FFmpeg|ffprobe/.test(message)) return 'MISSING_DEPENDENCY';
  if (/读取抖音媒体流失败/.test(message)) return 'NETWORK';

  const sysCode = (error as NodeJS.ErrnoException | undefined)?.code;
  if (typeof sysCode === 'string' && /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)/.test(sysCode)) {
    return 'NETWORK';
  }
  if ((error as { response?: unknown }).response) return 'HTTP_ERROR';
  if ((error as { status?: number }).status !== undefined) return 'HTTP_ERROR';
  return 'UNKNOWN';
}

export function getExitCode(error: unknown): number {
  return EXIT_CODE_BY_ERROR[classifyDownloadError(error)];
}
