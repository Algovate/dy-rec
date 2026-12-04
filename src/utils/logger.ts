import chalk from 'chalk';

/**
 * 日志输出。
 *
 * - `quiet`：静默 info/success/warn/log/gray（error 与 verbose 不受影响）
 * - `stderr`：把常规日志改写到 stderr，供 `download` 保持 stdout 只有产物路径
 *
 * 二者都是进程级状态，调用方必须在 `finally` 中复位。
 */
export class Logger {
  private static isVerbose = false;
  private static isQuiet = false;
  private static useStderr = false;

  static setVerbose(verbose: boolean): void {
    this.isVerbose = verbose;
  }

  static setQuiet(quiet: boolean): void {
    this.isQuiet = quiet;
  }

  static isQuietEnabled(): boolean {
    return this.isQuiet;
  }

  static setStderr(stderr: boolean): void {
    this.useStderr = stderr;
  }

  private static stdout(): typeof console.log {
    return this.useStderr ? console.error : console.log;
  }

  static info(message: string, ...args: unknown[]): void {
    if (this.isQuiet) return;
    this.stdout()(chalk.cyan(message), ...args);
  }

  static success(message: string, ...args: unknown[]): void {
    if (this.isQuiet) return;
    this.stdout()(chalk.green(message), ...args);
  }

  static warn(message: string, ...args: unknown[]): void {
    if (this.isQuiet) return;
    this.stdout()(chalk.yellow(message), ...args);
  }

  static error(message: string, ...args: unknown[]): void {
    console.error(chalk.red(message), ...args);
  }

  static log(message: string, ...args: unknown[]): void {
    if (this.isQuiet) return;
    this.stdout()(message, ...args);
  }

  static gray(message: string, ...args: unknown[]): void {
    if (this.isQuiet) return;
    this.stdout()(chalk.gray(message), ...args);
  }

  /**
   * Only prints if verbose mode is enabled
   */
  static verbose(message: string, ...args: unknown[]): void {
    if (this.isVerbose) {
      this.stdout()(chalk.gray(`[Verbose] ${message}`), ...args);
    }
  }

  /**
   * Prints debug info (same as verbose but with different prefix if needed, currently alias)
   */
  static debug(message: string, ...args: unknown[]): void {
    if (this.isVerbose) {
      this.stdout()(chalk.magenta(`[Debug] ${message}`), ...args);
    }
  }
}
