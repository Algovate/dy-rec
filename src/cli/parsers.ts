import { InvalidArgumentError, type Command } from 'commander';
import { MAX_DOWNLOAD_CONCURRENCY, MAX_DOWNLOAD_RETRIES, MAX_TIMER_SECONDS } from '../constants.js';
import { getErrorMessage } from '../utils/errors.js';
import { extractRoomId } from '../utils/roomId.js';

export function seconds(value: string): number {
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_TIMER_SECONDS
  ) {
    throw new InvalidArgumentError(`Expected an integer from 1 to ${MAX_TIMER_SECONDS} seconds.`);
  }
  return parsed;
}

export function retryCount(value: string): number {
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < 0 ||
    parsed > MAX_DOWNLOAD_RETRIES
  ) {
    throw new InvalidArgumentError(`Expected an integer from 0 to ${MAX_DOWNLOAD_RETRIES}.`);
  }
  return parsed;
}

export function concurrencyCount(value: string): number {
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_DOWNLOAD_CONCURRENCY
  ) {
    throw new InvalidArgumentError(`Expected an integer from 1 to ${MAX_DOWNLOAD_CONCURRENCY}.`);
  }
  return parsed;
}

export function recordRoom(value: string): string {
  const input = value.trim();
  if (!input) throw new InvalidArgumentError('请输入直播间 ID 或链接。');
  if (/^(?:https?:\/\/)?(?:www\.)?douyin\.com\/video\//i.test(input)) {
    throw new InvalidArgumentError('短视频链接请使用 download <url>。');
  }
  if (
    /^(?:https?:\/\/)?v\.douyin\.com\//i.test(input) ||
    (/^[\w-]{8,}$/.test(input) && /[a-z]/i.test(input) && /\d/.test(input))
  ) {
    throw new InvalidArgumentError(
      '录制直播需要数字房间 ID 或 live.douyin.com 直播间链接。短视频请使用 download <完整链接>。'
    );
  }
  if (/^[a-z][\w-]*$/i.test(input)) {
    throw new InvalidArgumentError(`Unknown command '${input}'. See --help.`);
  }
  try {
    extractRoomId(input);
  } catch (error) {
    throw new InvalidArgumentError(getErrorMessage(error));
  }
  return input;
}

export function filePath(value: string): string {
  if (!value.trim()) throw new InvalidArgumentError('Expected a non-empty path.');
  return value;
}

export function explicitConfig(options: { config: string }, command: Command): string | undefined {
  return command.getOptionValueSource('config') === 'cli' ? options.config : undefined;
}
