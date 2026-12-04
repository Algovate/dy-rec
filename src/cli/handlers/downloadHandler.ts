import chalk from 'chalk';
import path from 'node:path';
import { VideoDownloader } from '../../download/videoDownloader.js';
import { DEFAULT_OUTPUT_DIR } from '../../constants.js';
import { Logger } from '../../utils/logger.js';
import { writeDownloadMetadata } from '../../utils/metadataWriter.js';

export interface DownloadOptions {
  url: string;
  output?: string;
  outdir?: string;
  timeout?: number;
  headful?: boolean;
  overwrite?: boolean;
}

/**
 * Download video handler
 */
export async function downloadVideo(options: DownloadOptions): Promise<void> {
  const { url, output, outdir = DEFAULT_OUTPUT_DIR, timeout, headful, overwrite } = options;

  Logger.log(chalk.blue('\n=== Douyin Video Downloader ===\n'));
  Logger.verbose(`URL: ${url}`);
  Logger.verbose(`Output directory: ${outdir}\n`);

  const downloader = new VideoDownloader({
    headless: !headful,
    timeout: timeout === undefined ? undefined : timeout * 1000,
    overwrite,
  });

  let destination: string | { outputDir: string } = { outputDir: outdir };
  if (output && path.isAbsolute(output)) {
    destination = output;
  } else if (output) {
    const relativePath = path.normalize(output);
    if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`)) {
      throw new Error('相对输出路径必须位于 --outdir 内');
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
    throw new Error(`下载失败: ${result.error}`);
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
    },
    overwrite
  );
}
