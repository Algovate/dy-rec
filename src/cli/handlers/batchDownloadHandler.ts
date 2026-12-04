import { readFile } from 'node:fs/promises';
import pLimit from 'p-limit';
import { DEFAULT_MAX_CONCURRENT_TASKS } from '../../constants.js';
import { getErrorMessage } from '../../utils/errors.js';
import { Logger } from '../../utils/logger.js';
import { downloadVideo, type DownloadOptions } from './downloadHandler.js';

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

/**
 * 批量下载：默认并发 5，单条失败不中断，最后汇总并以失败数决定退出码。
 */
export async function downloadMany(options: BatchDownloadOptions): Promise<void> {
  const { urls, file, concurrency, output, ...shared } = options;

  const fromFile = file ? await readUrlList(file) : [];
  const targets = [...urls, ...fromFile];

  if (!targets.length) {
    throw new Error('未提供视频链接：可传入一个或多个 URL，或用 --file 指向链接列表');
  }
  if (output && targets.length > 1) {
    throw new Error('--output 只能用于单个链接；批量下载请使用 --outdir');
  }

  const limit = pLimit(Math.max(1, concurrency ?? DEFAULT_MAX_CONCURRENT_TASKS));

  Logger.enterScope({ quiet: shared.quiet, stderr: true });
  try {
    const results = await Promise.all(
      targets.map((url) =>
        limit(async () => {
          try {
            await downloadVideo({ ...shared, url, output });
            return { url, ok: true as const };
          } catch (error) {
            Logger.error(`[失败] ${url}: ${getErrorMessage(error)}`);
            return { url, ok: false as const };
          }
        })
      )
    );

    const failed = results.filter((result) => !result.ok);
    if (failed.length) {
      throw new Error(`${failed.length}/${results.length} 个视频下载失败`);
    }
  } finally {
    Logger.exitScope();
  }
}
