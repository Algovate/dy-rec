import { Option, type Command } from 'commander';
import { resolveCookieHeader } from '../cookies.js';
import { recordSingleRoom, type RecordOptions } from '../handlers/recordHandler.js';
import { Logger } from '../../utils/logger.js';
import {
  DEFAULT_RECORDINGS_DIR,
  DEFAULT_DETECTION_MODE,
  DEFAULT_QUALITY,
  DEFAULT_FORMAT,
  DEFAULT_SEGMENT_DURATION,
  VALID_DETECTION_MODES,
  VALID_QUALITIES,
  VALID_OUTPUT_FORMATS,
} from '../../constants.js';
import { filePath, recordRoom, seconds } from '../parsers.js';

export function registerRecordCommand(program: Command): void {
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
}
