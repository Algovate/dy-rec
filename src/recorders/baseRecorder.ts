import { FfmpegCommand } from 'fluent-ffmpeg';
import { ensureDir } from '../utils/index.js';

export interface BaseRecorderOptions {
  outputDir?: string;
}

export interface RecordingStatus {
  isRecording: boolean;
  duration?: string;
  startTime: number | null;
  elapsed: number;
}

export interface ProgressInfo {
  duration: string;
  time?: string;
  currentFps?: number;
  currentKbps?: number;
  fileSize?: number; // Optional file size in bytes (updated by display utility)
  elapsedSeconds?: number; // Optional elapsed time in seconds (updated by display utility)
}

export type OutputFormat = 'mp4' | 'ts' | 'fmp4';

export interface RecordingOptions {
  videoOnly?: boolean;
  audioOnly?: boolean;
  duration?: number | null;
  format?: OutputFormat;
  cookies?: string;
}

/**
 * Base recorder class
 * Provides common functionality for all recorder types
 */
export abstract class BaseRecorder {
  protected outputDir: string;
  private ffmpegProcess: FfmpegCommand | null = null;
  private ffmpegStarted = false;
  private ffmpegStop?: Promise<void>;
  protected isRecording: boolean = false;
  protected startTime: number | null = null;
  protected duration: string = '00:00:00';

  constructor(options: BaseRecorderOptions = {}) {
    this.outputDir = options.outputDir || './output';
  }

  /**
   * Initialize output directory
   */
  async init(): Promise<void> {
    await ensureDir(this.outputDir);
  }

  protected runFfmpeg(command: FfmpegCommand, outputPath: string): void {
    this.ffmpegProcess = command;
    this.ffmpegStarted = false;
    this.ffmpegStop = undefined;
    command.once('start', () => {
      this.ffmpegStarted = true;
    });
    command.output(outputPath).run();
  }

  /**
   * Stop recording
   */
  async stop(): Promise<void> {
    if (this.ffmpegStop) {
      return this.ffmpegStop;
    }
    const command = this.ffmpegProcess;
    if (!command || !this.isRecording) {
      return;
    }
    console.log(`[${this.constructor.name}] Stopping recording...`);
    this.isRecording = false;

    this.ffmpegStop = new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = () => {
        clearTimeout(timer);
        resolve();
      };
      const interrupt = () => {
        timer = setTimeout(() => command.kill('SIGKILL'), 5000).unref();
        command.kill('SIGINT');
      };
      command.once('end', finish);
      command.once('error', finish);
      if (this.ffmpegStarted) {
        interrupt();
      } else {
        command.once('start', interrupt);
      }
    });
    await this.ffmpegStop;
  }

  /**
   * Get current recording status
   */
  getStatus(): RecordingStatus {
    return {
      isRecording: this.isRecording,
      duration: this.duration,
      startTime: this.startTime,
      elapsed: this.startTime ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
    };
  }
}
