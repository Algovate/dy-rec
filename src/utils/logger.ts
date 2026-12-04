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

  /** 作用域嵌套计数：并发批处理时保证只有最外层能恢复全局状态 */
  private static scopeDepth = 0;
  private static savedQuiet = false;
  private static savedStderr = false;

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

  /**
   * 进入日志作用域：最外层记录并应用配置，嵌套层直接复用。
   */
  static enterScope(options: { quiet?: boolean; stderr?: boolean }): void {
    if (this.scopeDepth === 0) {
      this.savedQuiet = this.isQuiet;
      this.savedStderr = this.useStderr;
      this.isQuiet = !!options.quiet;
      this.useStderr = !!options.stderr;
    }
    this.scopeDepth += 1;
  }

  /**
   * 退出日志作用域：只有最外层退出时才恢复进入前的状态。
   */
  static exitScope(): void {
    if (this.scopeDepth === 0) return;
    this.scopeDepth -= 1;
    if (this.scopeDepth === 0) {
      this.isQuiet = this.savedQuiet;
      this.useStderr = this.savedStderr;
    }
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
