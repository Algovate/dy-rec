import ffmpeg from 'fluent-ffmpeg';
import * as path from 'path';
import { DEFAULT_SEGMENT_DURATION } from '../constants.js';
import { Logger } from '../utils/logger.js';
import { redactUrlQuery } from '../utils/streamUrl.js';
import { BaseRecorder, BaseRecorderOptions } from './baseRecorder.js';
import {
  getHlsInputOptions,
  getStreamInputOptions,
  setupFfmpegHandlers,
} from './recorderCommon.js';

export interface SegmentRecorderOptions extends BaseRecorderOptions {
  segmentDuration?: number;
  segmentFormat?: string;
  onProgress?: (progress: SegmentProgressInfo) => void;
}

export interface SegmentProgressInfo {
  duration?: string;
  currentFps?: number;
  currentKbps?: number;
  segmentCount: number;
}

export interface SegmentRecordingOptions {
  segmentDuration?: number;
  segmentFormat?: string;
  duration?: number | null;
  cookies?: string;
  isHls?: boolean;
}

export interface SegmentStatus {
  isRecording: boolean;
  segmentCount: number;
  startTime: number | null;
  elapsed: number;
}

/**
 * 分段录制器
 * 按时长或文件大小分割视频
 */
export class SegmentRecorder extends BaseRecorder {
  private segmentDuration: number;
  private segmentFormat: string;
  private onProgress?: (progress: SegmentProgressInfo) => void;
  private segmentCount: number = 0;

  constructor(options: SegmentRecorderOptions = {}) {
    super(options);
    this.segmentDuration = options.segmentDuration ?? DEFAULT_SEGMENT_DURATION;
    this.segmentFormat = options.segmentFormat || 'mp4';
    this.onProgress = options.onProgress || undefined;
  }

  /**
   * 开始分段录制
   * @param streamUrl - 流 URL
   * @param baseFilename - 基础文件名（不含扩展名）
   * @param options - 录制选项
   * @returns Promise<void>
   */
  async record(
    streamUrl: string,
    baseFilename: string,
    options: SegmentRecordingOptions = {}
  ): Promise<void> {
    const { segmentDuration = this.segmentDuration, segmentFormat = this.segmentFormat } = options;

    const extension = segmentFormat === 'fmp4' ? 'mp4' : segmentFormat;
    const muxer = segmentFormat === 'ts' ? 'mpegts' : extension;
    const segmentPattern = path.join(this.outputDir, `${baseFilename}_%03d.${extension}`);
    const outputOptions = [
      '-f',
      'segment',
      '-segment_time',
      segmentDuration.toString(),
      '-segment_format',
      muxer,
      '-reset_timestamps',
      '1',
    ];

    if (segmentFormat === 'fmp4') {
      outputOptions.push(
        '-segment_format_options',
        'movflags=+frag_keyframe+empty_moov+default_base_moof'
      );
    } else if (segmentFormat === 'mp4') {
      outputOptions.push('-segment_format_options', 'movflags=+faststart');
    }

    return new Promise((resolve, reject) => {
      this.isRecording = true;
      this.startTime = Date.now();
      this.segmentCount = 0;

      Logger.verbose(
        `[Segment Recorder] Starting segmented recording from: ${redactUrlQuery(streamUrl)}`
      );
      console.log(`[Segment Recorder] Segment duration: ${segmentDuration} seconds`);
      console.log(`[Segment Recorder] Output pattern: ${segmentPattern}`);

      const command = ffmpeg(streamUrl)
        .inputOptions(
          options.isHls
            ? getHlsInputOptions(options.cookies)
            : getStreamInputOptions(options.cookies)
        )
        .outputOptions(outputOptions)
        .videoCodec('copy')
        .audioCodec('aac')
        .audioBitrate('128k');

      setupFfmpegHandlers(
        command,
        {
          onProgress: (progress) => {
            this.onProgress?.({
              duration: progress.duration,
              currentFps: progress.currentFps,
              currentKbps: progress.currentKbps,
              segmentCount: this.segmentCount,
            });
          },
          onEnd: () => {
            this.isRecording = false;
            console.log(
              `[Segment Recorder] Recording completed, total segments: ${this.segmentCount}`
            );
            resolve();
          },
          onError: (err, stderr) => {
            if (!this.isRecording) {
              resolve();
              return;
            }
            this.isRecording = false;
            console.error('[Segment Recorder] Error:', err.message);
            if (stderr) {
              console.error('[Segment Recorder] FFmpeg stderr:', stderr);
            }
            reject(err);
          },
        },
        options
      );

      command.on('stderr', (stderrLine: string) => {
        if (/^\[segment [^\]]+\] Opening .+ for writing/.test(stderrLine)) {
          this.segmentCount++;
          console.log(`[Segment Recorder] Created segment ${this.segmentCount}`);
        }
      });

      this.runFfmpeg(command, segmentPattern);
    });
  }

  /**
   * 获取状态
   */
  override getStatus(): SegmentStatus {
    return {
      ...super.getStatus(),
      segmentCount: this.segmentCount,
    };
  }
}
