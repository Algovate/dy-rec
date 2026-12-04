#!/usr/bin/env node

import { createRequire } from 'node:module';
import { Command, InvalidArgumentError, Option } from 'commander';
import { recordSingleRoom, type RecordOptions } from './cli/handlers/recordHandler.js';
import { recordWithConfig, watchRooms } from './cli/handlers/configHandler.js';
import {
  BatchDownloadError,
  downloadMany,
  type BatchDownloadOptions,
  type BatchSummary,
} from './cli/handlers/batchDownloadHandler.js';
import { runDoctor } from './cli/handlers/doctorHandler.js';
import { resolveCookieHeader } from './cli/cookies.js';
import { classifyDownloadError, getErrorMessage, getExitCode } from './utils/errors.js';
import { Logger } from './utils/logger.js';
import { extractRoomId } from './utils/roomId.js';
import {
  DEFAULT_RECORDINGS_DIR,
  DEFAULT_OUTPUT_DIR,
  DEFAULT_CONFIG_PATH,
  DEFAULT_DETECTION_MODE,
  DEFAULT_QUALITY,
  DEFAULT_FORMAT,
  DEFAULT_SEGMENT_DURATION,
  DEFAULT_DOWNLOAD_TIMEOUT,
  DEFAULT_DOWNLOAD_QUALITY,
  DEFAULT_DOWNLOAD_RETRIES,
  DEFAULT_MAX_CONCURRENT_TASKS,
  MAX_DOWNLOAD_CONCURRENCY,
  MAX_DOWNLOAD_RETRIES,
  MAX_TIMER_SECONDS,
  VALID_DETECTION_MODES,
  VALID_QUALITIES,
  VALID_OUTPUT_FORMATS,
} from './constants.js';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

function seconds(value: string): number {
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

function retryCount(value: string): number {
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

function writeJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function concurrencyCount(value: string): number {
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

function recordRoom(value: string): string {
  const input = value.trim();
  if (!input) throw new InvalidArgumentError('请输入直播间 ID 或链接。');
  if (/^(?:https?:\/\/)?(?:www\.)?douyin\.com\/video\//i.test(input)) {
    throw new InvalidArgumentError('短视频链接请使用 download <url>。');
  }
  if (
    /^(?:https?:\/\/)?v\.douyin\.com\//i.test(input) ||
    (/^[\w-]+$/.test(input) && /[a-z]/i.test(input))
  ) {
    throw new InvalidArgumentError(
      '录制直播需要数字房间 ID 或 live.douyin.com 直播间链接。短视频请使用 download <完整链接>。'
    );
  }
  try {
    extractRoomId(input);
  } catch (error) {
    throw new InvalidArgumentError(getErrorMessage(error));
  }
  return input;
}

function filePath(value: string): string {
  if (!value.trim()) throw new InvalidArgumentError('Expected a non-empty path.');
  return value;
}

function explicitConfig(options: { config: string }, command: Command): string | undefined {
  return command.getOptionValueSource('config') === 'cli' ? options.config : undefined;
}

function writeCliError(message: string): void {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith('--cookies=')) {
      message = message.replaceAll(argument, '--cookies=[redacted]');
    }
  }
  process.stderr.write(message);
}

const program = new Command()
  .name('dy-rec')
  .description('Record Douyin live streams and download Douyin videos')
  .version(version)
  .option('-v, --verbose', 'Show detailed debug information')
  .configureOutput({ writeErr: writeCliError })
  .allowExcessArguments(false);

program.hook('preAction', () => Logger.setVerbose(!!program.opts().verbose));

program
  .command('record', { isDefault: true })
  .alias('r')
  .description('Record a single live room (default command)')
  .argument('<roomId>', 'Numeric room ID or Douyin live room URL', recordRoom)
  .option('-o, --output <dir>', 'Output directory', filePath, DEFAULT_RECORDINGS_DIR)
  .addOption(
    new Option('-m, --mode <mode>', 'Detection mode')
      .choices(VALID_DETECTION_MODES)
      .default(DEFAULT_DETECTION_MODE)
  )
  .addOption(
    new Option('-q, --quality <quality>', 'API video quality (browser uses automatic quality)')
      .choices(VALID_QUALITIES)
      .default(DEFAULT_QUALITY)
  )
  .addOption(
    new Option('--format <format>', 'Output format')
      .choices(VALID_OUTPUT_FORMATS)
      .default(DEFAULT_FORMAT)
  )
  .option('-d, --duration <seconds>', 'Total recording duration in seconds', seconds)
  .option('--segment', 'Enable segment recording')
  .option(
    '--segment-duration <seconds>',
    `Segment duration in seconds (default when enabled: ${DEFAULT_SEGMENT_DURATION}); enables segmentation`,
    seconds
  )
  .addOption(new Option('--cookies <cookies>', 'Douyin Cookie header').conflicts('cookiesFile'))
  .option('--cookies-file <path>', 'Read the Douyin Cookie header from a file', filePath)
  .action(
    async (
      roomIdOrUrl: string,
      options: Omit<RecordOptions, 'roomIdOrUrl'> & { cookiesFile?: string },
      command: Command
    ) => {
      const { cookiesFile, ...recordOptions } = options;
      const cookies = await resolveCookieHeader({ cookies: options.cookies, cookiesFile });
      if (options.mode === 'browser' && command.getOptionValueSource('quality') === 'cli') {
        Logger.warn('浏览器模式会自动选择画质，--quality 仅用于 API 检测。');
      }
      await recordSingleRoom({ ...recordOptions, roomIdOrUrl, cookies });
    }
  );

program
  .command('watch')
  .aliases(['w', 'monitor'])
  .description('Watch rooms defined in config and record when live')
  .option('-c, --config <path>', 'Configuration file path', filePath, DEFAULT_CONFIG_PATH)
  .option('-i, --interval <seconds>', 'Check interval in seconds (defaults to config)', seconds)
  .action(async (options: { config: string; interval?: number }, command: Command) => {
    await watchRooms({ file: explicitConfig(options, command), interval: options.interval });
  });

program
  .command('batch')
  .alias('b')
  .description('Check and record configured rooms once, then exit')
  .option('-c, --config <path>', 'Configuration file path', filePath, DEFAULT_CONFIG_PATH)
  .action(async (options: { config: string }, command: Command) => {
    await recordWithConfig({ file: explicitConfig(options, command) });
  });

program
  .command('download')
  .aliases(['d', 'get'])
  .description('Download a Douyin video (short video/VOD)')
  .argument('<urls...>', 'Douyin video URL(s) (short link or full URL)')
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
      }
    ) => {
      const { cookiesFile, json, ...batchOptions } = options;
      const cookies = await resolveCookieHeader({ cookies: options.cookies, cookiesFile });

      try {
        const summary = await downloadMany({ ...batchOptions, urls, cookies, json });
        if (json) writeJson(summary);
      } catch (error) {
        if (!json) throw error;

        const summary: BatchSummary =
          error instanceof BatchDownloadError
            ? error.summary
            : {
                total: urls.length,
                succeeded: 0,
                failed: urls.length,
                results: urls.map((url) => ({
                  url,
                  success: false,
                  error: getErrorMessage(error),
                  code: classifyDownloadError(error),
                })),
              };
        writeJson(summary);
        process.exitCode =
          error instanceof BatchDownloadError ? error.exitCode : getExitCode(error);
      }
    }
  );

program
  .command('doctor')
  .description('Check the download environment and the Douyin detail contract')
  .option('--url <url>', 'Also probe a live video URL through the browser')
  .option('--fixture <path>', 'Contract fixture path', filePath)
  .action(async (options: { url?: string; fixture?: string }) => {
    process.exitCode = await runDoctor(options);
  });

program.exitOverride();
// 子命令需要单独覆盖，否则其参数错误仍会直接 process.exit(1)
for (const command of program.commands) command.exitOverride();

void program.parseAsync(process.argv).catch((error: unknown) => {
  const commanderCode = (error as { code?: string }).code;

  // help/version 已由 commander 输出，不算失败
  if (
    commanderCode === 'commander.helpDisplayed' ||
    commanderCode === 'commander.version' ||
    commanderCode === 'commander.help'
  ) {
    process.exitCode = 0;
    return;
  }
  // 参数错误统一为退出码 2（commander 已自行打印错误信息）
  if (commanderCode?.startsWith('commander.')) {
    process.exitCode = 2;
    return;
  }

  Logger.error(`\n[Error] ${getErrorMessage(error)}`);
  process.exitCode = error instanceof BatchDownloadError ? error.exitCode : getExitCode(error);
});
