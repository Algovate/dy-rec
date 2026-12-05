import { readFile } from 'node:fs/promises';
import pLimit from 'p-limit';
import { DEFAULT_MAX_CONCURRENT_TASKS } from '../../constants.js';
import {
  AppError,
  EXIT_CODE_BY_ERROR,
  classifyDownloadError,
  getErrorMessage,
  type DownloadErrorCode,
} from '../../utils/errors.js';
import { Logger } from '../../utils/logger.js';
import { downloadVideo, type DownloadOptions } from './downloadHandler.js';

export interface BatchItemResult {
  url: string;
  success: boolean;
  outputPath?: string;
  videoId?: string;
  verified?: boolean;
  artifactVerified?: boolean;
  error?: string;
  code?: DownloadErrorCode;
}

export interface BatchSummary {
  total: number;
  succeeded: number;
  failed: number;
  results: BatchItemResult[];
}

export class BatchDownloadError extends Error {
  /** 只有一种失败类型时沿用该类型的退出码，混合失败退回 1 */
  readonly exitCode: number;

  constructor(readonly summary: BatchSummary) {
    super(`${summary.failed}/${summary.total} 个视频下载失败`);
    this.name = 'BatchDownloadError';
    const codes = new Set(
      summary.results
        .filter((item) => !item.success)
        .map((item) => EXIT_CODE_BY_ERROR[item.code ?? 'UNKNOWN'])
    );
    this.exitCode = codes.size === 1 ? [...codes][0] : 1;
  }
}

export interface BatchDownloadOptions extends Omit<DownloadOptions, 'url' | 'output'> {
  urls: string[];
  /** 链接列表文件：每行一个 URL，忽略空行与 # 注释 */
  file?: string;
  concurrency?: number;
  /** 批量模式禁用：显式文件名会对多条链接产生冲突 */
  output?: string;
}

/**
 * 读取链接列表文件
 */
export async function readUrlList(file: string): Promise<string[]> {
  const content = await readFile(file, 'utf8');
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

export async function resolveDownloadTargets(urls: string[], file?: string): Promise<string[]> {
  const fromFile = file ? await readUrlList(file) : [];
  return [...urls, ...fromFile];
}

/**
 * 批量下载：默认并发 5，单条失败不中断，返回汇总；存在失败时抛出携带汇总的错误。
 */
export async function downloadMany(options: BatchDownloadOptions): Promise<BatchSummary> {
  const { urls, file, concurrency, output, ...shared } = options;

  const targets = await resolveDownloadTargets(urls, file);

  if (!targets.length) {
    throw new AppError(
      '未提供视频链接：可传入一个或多个 URL，或用 --file 指向链接列表',
      'INVALID_INPUT'
    );
  }
  if (output && targets.length > 1) {
    throw new AppError('--output 只能用于单个链接；批量下载请使用 --outdir', 'INVALID_INPUT');
  }

  const limit = pLimit(Math.max(1, concurrency ?? DEFAULT_MAX_CONCURRENT_TASKS));

  Logger.enterScope({ quiet: shared.quiet, stderr: true });
  try {
    const results = await Promise.all(
      targets.map((url) =>
        limit(async (): Promise<BatchItemResult> => {
          try {
            const result = await downloadVideo({ ...shared, url, output });
            return {
              url,
              success: true,
              outputPath: result.outputPath,
              videoId: result.videoId,
              verified: result.verified,
              artifactVerified: result.artifactVerified,
            };
          } catch (error) {
            const message = getErrorMessage(error);
            Logger.error(`[失败] ${url}: ${message}`);
            return { url, success: false, error: message, code: classifyDownloadError(error) };
          }
        })
      )
    );

    const summary: BatchSummary = {
      total: results.length,
      succeeded: results.filter((item) => item.success).length,
      failed: results.filter((item) => !item.success).length,
      results,
    };

    if (summary.failed > 0) throw new BatchDownloadError(summary);
    return summary;
  } finally {
    Logger.exitScope();
  }
}
