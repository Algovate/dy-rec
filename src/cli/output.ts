/**
 * CLI 输出辅助：JSON 结构化输出与 stderr 写入（含 Cookie 脱敏）。
 */

export function writeJson(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

export function writeCliError(message: string): void {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith('--cookies=')) {
      message = message.replaceAll(argument, '--cookies=[redacted]');
    }
  }
  process.stderr.write(message);
}
