import type { Command } from 'commander';
import { runDoctor } from '../handlers/doctorHandler.js';
import { filePath } from '../parsers.js';

export function registerDoctorCommand(program: Command): void {
  program
    .command('doctor')
    .description('Check the download environment and the Douyin detail contract')
    .option('--url <url>', 'Also probe a live video URL through the browser')
    .option('--fixture <path>', 'Contract fixture path', filePath)
    .action(async (options: { url?: string; fixture?: string }) => {
      process.exitCode = await runDoctor(options);
    });
}
