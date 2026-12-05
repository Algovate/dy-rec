import { Option, type Command } from 'commander';
import {
  BatchDownloadError,
  downloadMany,
  resolveDownloadTargets,
  type BatchDownloadOptions,
  type BatchSummary,
} from '../handlers/batchDownloadHandler.js';
import { resolveCookieHeader } from '../cookies.js';
import { classifyDownloadError, getErrorMessage, getExitCode } from '../../utils/errors.js';
import {
  DEFAULT_DOWNLOAD_QUALITY,
  DEFAULT_DOWNLOAD_RETRIES,
  DEFAULT_DOWNLOAD_TIMEOUT,
  DEFAULT_MAX_CONCURRENT_TASKS,
  DEFAULT_OUTPUT_DIR,
  VALID_QUALITIES,
} from '../../constants.js';
import { concurrencyCount, filePath, retryCount, seconds } from '../parsers.js';
import { writeJson } from '../output.js';

export function registerDownloadCommand(program: Command): void {
  program
    .command('download')
    .aliases(['d', 'get'])
    .description('Download a Douyin video (short video/VOD)')
    .argument('[urls...]', 'Douyin video URL(s) (short link or full URL)')
    .option(
      '-o, --output <file>',
      'Output file path (single URL only; relative paths are under --outdir)',
      filePath
    )
    .option('--outdir <dir>', 'Output directory', filePath, DEFAULT_OUTPUT_DIR)
    .option('--file <path>', 'Read video URLs from a file (one per line, # for comments)', filePath)
    .option(
      '--concurrency <count>',
      'Max concurrent downloads in batch mode',
      concurrencyCount,
      DEFAULT_MAX_CONCURRENT_TASKS
    )
    .option(
      '--timeout <seconds>',
      'Network timeout per phase in seconds',
      seconds,
      DEFAULT_DOWNLOAD_TIMEOUT / 1000
    )
    .option('--headful', 'Show browser window (for debugging)')
    .option('--overwrite', 'Replace an existing output file after a successful download')
    .addOption(
      new Option('-q, --quality <quality>', 'Preferred download quality')
        .choices(VALID_QUALITIES)
        .default(DEFAULT_DOWNLOAD_QUALITY)
    )
    .option(
      '--retries <count>',
      'Retry attempts for capture and transfer',
      retryCount,
      DEFAULT_DOWNLOAD_RETRIES
    )
    .option('--quiet', 'Only print the output path on stdout')
    .option('--json', 'Print a JSON result document on stdout')
    .addOption(new Option('--cookies <cookies>', 'Douyin Cookie header').conflicts('cookiesFile'))
    .option('--cookies-file <path>', 'Read the Douyin Cookie header from a file', filePath)
    .action(
      async (
        urls: string[],
        options: Omit<BatchDownloadOptions, 'urls' | 'cookies'> & {
          cookies?: string;
          cookiesFile?: string;
        },
        command: Command
      ) => {
        if (
          !urls.length &&
          Object.keys(options).every((key) => command.getOptionValueSource(key) !== 'cli')
        ) {
          command.outputHelp();
          return;
        }

        const { cookies: inlineCookies, cookiesFile, file, json, ...batchOptions } = options;
        let targets = urls;

        try {
          targets = await resolveDownloadTargets(urls, file);
          const cookies = await resolveCookieHeader({ cookies: inlineCookies, cookiesFile });
          const summary = await downloadMany({ ...batchOptions, urls: targets, cookies, json });
          if (json) writeJson(summary);
        } catch (error) {
          if (!json) throw error;

          if (error instanceof BatchDownloadError) {
            writeJson(error.summary);
            process.exitCode = error.exitCode;
            return;
          }

          const failure = { error: getErrorMessage(error), code: classifyDownloadError(error) };
          const summary: BatchSummary = {
            total: targets.length,
            succeeded: 0,
            failed: targets.length,
            results: targets.map((url) => ({ url, success: false, ...failure })),
          };
          writeJson(targets.length ? summary : { ...summary, ...failure });
          process.exitCode = getExitCode(error);
        }
      }
    );
}
