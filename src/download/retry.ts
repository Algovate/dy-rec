/**
 * 分阶段重试：capture 与 transfer 的可重试条件不同。
 */
import { DEFAULT_RETRY_BASE_DELAY, MAX_RETRY_DELAY } from '../constants.js';
import { AppError, getErrorMessage } from '../utils/errors.js';
import { Logger } from '../utils/logger.js';

export type RetryPhase = 'capture' | 'transfer';

export function isRetryableCapture(error: unknown): boolean {
  // 缺少依赖、链接无效、契约漂移都是确定性失败，重试没有意义
  if (
    error instanceof AppError &&
    (error.code === 'MISSING_DEPENDENCY' ||
      error.code === 'INVALID_INPUT' ||
      error.code === 'CONTRACT_DRIFT')
  ) {
    return false;
  }
  return true;
}

export function isRetryableTransfer(error: unknown): boolean {
  if (
    error instanceof AppError &&
    (error.code === 'OUTPUT_EXISTS' || error.code === 'MISSING_DEPENDENCY')
  ) {
    return false;
  }
  const status =
    (error as { response?: { status?: number } }).response?.status ??
    (error as { status?: number }).status;
  if (status !== undefined) {
    if (status === 429) return true;
    if (status >= 500) return true;
    // 403/404 等客户端错误重试无意义
    return false;
  }
  return true;
}

export interface RetryOptions {
  attempts: number;
  phase: RetryPhase;
  /** 便于测试注入的等待实现 */
  sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * 按阶段判定可重试性，指数退避 + 抖动。
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  { attempts, phase, sleep = defaultSleep }: RetryOptions
): Promise<T> {
  const limit = Math.max(0, attempts);
  let lastError: unknown;

  for (let attempt = 0; attempt <= limit; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const retryable =
        phase === 'capture' ? isRetryableCapture(error) : isRetryableTransfer(error);
      if (!retryable || attempt === limit) throw error;

      const base = Math.min(MAX_RETRY_DELAY, DEFAULT_RETRY_BASE_DELAY * 2 ** attempt);
      const jitter = base * (Math.random() * 0.4 - 0.2);
      const wait = Math.max(0, Math.round(base + jitter));
      const label = phase === 'capture' ? '获取播放信息' : '下载媒体';
      Logger.warn(
        `[重试] ${label}失败（第 ${attempt + 1}/${limit} 次），${wait}ms 后重试: ${getErrorMessage(error)}`
      );
      await sleep(wait);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
