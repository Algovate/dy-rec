import chalk from 'chalk';
import path from 'node:path';
import { DEFAULT_DOWNLOAD_RETRIES, type Quality } from '../../constants.js';
import { VideoDownloader, type DownloadResult } from '../../download/videoDownloader.js';
import { DEFAULT_OUTPUT_DIR } from '../../constants.js';
import { Logger } from '../../utils/logger.js';
import { writeDownloadMetadata } from '../../utils/metadataWriter.js';
import { AppError } from '../../utils/errors.js';

export interface DownloadOptions {
  url: string;
  output?: string;
  outdir?: string;
  timeout?: number;
  headful?: boolean;
  overwrite?: boolean;
  quality?: Quality;
  retries?: number;
  quiet?: boolean;
  cookies?: string;
  /** 结构化输出模式：不打印路径，由 CLI 输出 JSON */
  json?: boolean;
}

/**
 * Download video handler
 *
 * 输出约定：stdout 只写最终产物路径（脚本可直接消费），其余日志走 stderr。
 */
export async function downloadVideo(options: DownloadOptions): Promise<DownloadResult> {
  const {
    url,
    output,
    outdir = DEFAULT_OUTPUT_DIR,
    timeout,
    headful,
    overwrite,
    quality,
    retries,
    quiet,
    cookies,
    json,
  } = options;

  Logger.enterScope({ quiet: !!quiet, stderr: true });

  try {
    Logger.log(chalk.blue('\n=== Douyin Video Downloader ===\n'));
    Logger.verbose(`URL: ${url}`);
    Logger.verbose(`Output directory: ${outdir}\n`);

    const downloader = new VideoDownloader({
      headless: !headful,
      timeout: timeout === undefined ? undefined : timeout * 1000,
      overwrite,
      quality,
      retries: retries ?? DEFAULT_DOWNLOAD_RETRIES,
      cookies,
    });

    let destination: string | { outputDir: string } = { outputDir: outdir };
    if (output && path.isAbsolute(output)) {
      destination = output;
    } else if (output) {
      const relativePath = path.normalize(output);
      if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`)) {
        throw new AppError('相对输出路径必须位于 --outdir 内', 'INVALID_INPUT');
      }
      destination = path.join(outdir, relativePath);
    }

    const downloadStartTime = new Date().toISOString();
    const result = await downloader.download(url, destination);
    const downloadEndTime = new Date().toISOString();
    const downloadDuration = Math.floor(
      (new Date(downloadEndTime).getTime() - new Date(downloadStartTime).getTime()) / 1000
    );

    if (!result.success) {
      throw new AppError(`下载失败: ${result.error}`, result.errorCode ?? 'UNKNOWN');
    }

    Logger.success(`\n✓ 下载完成: ${result.outputPath}`);
    await writeDownloadMetadata(
      result.outputPath,
      {
        videoId: result.videoId,
        anchorName: result.metadata?.anchorName || 'unknown',
        title: result.metadata?.title || 'unknown',
        description: result.metadata?.description,
        publishTime: result.metadata?.publishTime,
        publishTimestamp: result.metadata?.publishTimestamp,
        publishTimeISO: result.metadata?.publishTimeISO,
        sourceUrl: result.sourceUrl,
        finalUrl: result.finalUrl,
        videoUrl: result.videoUrl,
        stats: result.metadata?.stats,
        download: {
          startTime: downloadStartTime,
          endTime: downloadEndTime,
          duration: downloadDuration,
        },
        file: {
          size: result.fileSize || 0,
        },
        quality: result.quality,
        verified: result.verified,
        artifactVerified: result.artifactVerified,
      },
      overwrite
    );

    // stdout 只写路径；--json 模式下由 CLI 统一输出结构化结果
    if (!json) process.stdout.write(result.outputPath + '\n');
    return result;
  } finally {
    Logger.exitScope();
  }
}
