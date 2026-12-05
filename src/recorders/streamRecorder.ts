import ffmpeg from 'fluent-ffmpeg';
import path from 'node:path';
import { Logger } from '../utils/logger.js';
import { redactUrlQuery } from '../utils/streamUrl.js';
import {
  BaseRecorder,
  type BaseRecorderOptions,
  type ProgressInfo,
  type RecordingOptions,
} from './baseRecorder.js';
import {
  getHlsInputOptions,
  getStreamInputOptions,
  configureCodecs,
  configureOutputFormat,
  setupFfmpegHandlers,
} from './recorderCommon.js';

export interface StreamRecorderOptions extends BaseRecorderOptions {
  onProgress?: (progress: ProgressInfo) => void;
}

export abstract class StreamRecorder extends BaseRecorder {
  private readonly onProgress?: StreamRecorderOptions['onProgress'];

  protected constructor(
    private readonly protocol: 'FLV' | 'M3U8',
    options: StreamRecorderOptions
  ) {
    super(options);
    this.onProgress = options.onProgress;
  }

  async record(
    streamUrl: string,
    outputFilename: string,
    options: RecordingOptions = {}
  ): Promise<string> {
    const { format = 'mp4', cookies } = options;
    const outputPath = path.join(this.outputDir, outputFilename);
    const label = `[${this.protocol} Recorder]`;
    const isHls = this.protocol === 'M3U8';

    return new Promise((resolve, reject) => {
      this.isRecording = true;
      this.startTime = Date.now();

      Logger.verbose(`${label} Starting recording from: ${redactUrlQuery(streamUrl)}`);
      Logger.verbose(`${label} Output file: ${outputPath}`);

      const inputOptions = isHls ? getHlsInputOptions(cookies) : getStreamInputOptions(cookies);
      const command = ffmpeg(streamUrl).inputOptions(inputOptions);

      setupFfmpegHandlers(
        command,
        {
          onProgress: (progress) => {
            this.duration = progress.duration;
            this.onProgress?.(progress);
          },
          onEnd: () => {
            this.isRecording = false;
            Logger.verbose(`${label} Recording completed`);
            resolve(outputPath);
          },
          onError: (error, stderr) => {
            if (!this.isRecording) {
              resolve(outputPath);
              return;
            }
            this.isRecording = false;
            Logger.error(`${label} Error:`, error.message);
            if (stderr) {
              Logger.verbose(`${label} FFmpeg stderr:`, stderr);
            }
            reject(error);
          },
        },
        options
      );

      configureCodecs(command, options, isHls);
      if (format === 'ts' || path.extname(outputFilename).toLowerCase() === '.ts') {
        Logger.verbose(`${label} Using TS format (streamable, interrupt-safe)`);
      } else if (format === 'fmp4') {
        Logger.verbose(`${label} Using Fragmented MP4 format (streamable)`);
      }

      configureOutputFormat(command, outputFilename, format, options);
      this.runFfmpeg(command, outputPath);
    });
  }
}
