import type { Command } from 'commander';
import { recordWithConfig, watchRooms } from '../handlers/configHandler.js';
import { DEFAULT_CONFIG_PATH } from '../../constants.js';
import { explicitConfig, filePath, seconds } from '../parsers.js';

export function registerWatchCommand(program: Command): void {
  program
    .command('watch')
    .aliases(['w', 'monitor'])
    .description('Watch rooms defined in config and record when live')
    .option('-c, --config <path>', 'Configuration file path', filePath, DEFAULT_CONFIG_PATH)
    .option('-i, --interval <seconds>', 'Check interval in seconds (defaults to config)', seconds)
    .action(async (options: { config: string; interval?: number }, command: Command) => {
      await watchRooms({ file: explicitConfig(options, command), interval: options.interval });
    });
}

export function registerBatchCommand(program: Command): void {
  program
    .command('batch')
    .alias('b')
    .description('Check and record configured rooms once, then exit')
    .option('-c, --config <path>', 'Configuration file path', filePath, DEFAULT_CONFIG_PATH)
    .action(async (options: { config: string }, command: Command) => {
      await recordWithConfig({ file: explicitConfig(options, command) });
    });
}
