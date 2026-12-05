#!/usr/bin/env node

import { createRequire } from 'node:module';
import { Command } from 'commander';
import { BatchDownloadError } from './cli/handlers/batchDownloadHandler.js';
import { registerRecordCommand } from './cli/commands/record.js';
import { registerBatchCommand, registerWatchCommand } from './cli/commands/configCommands.js';
import { registerDownloadCommand } from './cli/commands/download.js';
import { registerDoctorCommand } from './cli/commands/doctor.js';
import { getErrorMessage, getExitCode } from './utils/errors.js';
import { Logger } from './utils/logger.js';
import { writeCliError } from './cli/output.js';

const { name, version } = createRequire(import.meta.url)('../package.json') as {
  name: string;
  version: string;
};

const program = new Command()
  .name(name)
  .description('Record Douyin live streams and download Douyin videos')
  .version(version)
  .option('-v, --verbose', 'Show detailed debug information')
  .configureOutput({ writeErr: writeCliError })
  .allowExcessArguments(false);

program.hook('preAction', () => Logger.setVerbose(!!program.opts().verbose));

registerRecordCommand(program);
registerWatchCommand(program);
registerBatchCommand(program);
registerDownloadCommand(program);
registerDoctorCommand(program);

program
  .command('help [command]')
  .description('Display help for a command')
  .action((commandName?: string) => {
    if (!commandName) {
      program.outputHelp();
      return;
    }
    const command = program.commands.find(
      (entry) => entry.name() === commandName || entry.aliases().includes(commandName)
    );
    if (!command) {
      return program.error(`error: unknown command '${commandName}'. See --help.`, {
        code: 'commander.unknownCommand',
      });
    }
    command.outputHelp();
  });

program.exitOverride();
// 子命令需要单独覆盖，否则其参数错误仍会直接 process.exit(1)
for (const command of program.commands) command.exitOverride();

const args = process.argv.length === 2 ? [...process.argv, '--help'] : process.argv;
void program.parseAsync(args).catch((error: unknown) => {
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
