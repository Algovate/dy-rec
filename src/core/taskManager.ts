import pLimit from 'p-limit';
import chalk from 'chalk';
import { setTimeout as delay } from 'node:timers/promises';
import { StreamDetector, DetectedStreamInfo, RoomOfflineError } from './streamDetector.js';
import { FlvRecorder } from '../recorders/flvRecorder.js';
import { M3u8Recorder } from '../recorders/m3u8Recorder.js';
import { SegmentRecorder } from '../recorders/segmentRecorder.js';
import type { RecordingOptions, RecordingStatus } from '../recorders/baseRecorder.js';
import type { AppConfig, VideoQuality } from '../config/configManager.js';
import { getErrorMessage } from '../utils/errors.js';
import {
  DEFAULT_RECORDINGS_DIR,
  DEFAULT_RECONNECT_MAX_RETRIES,
  DEFAULT_RECONNECT_RETRY_DELAY,
} from '../constants.js';
import { extractRoomId } from '../utils/roomId.js';
import { writeRecordingMetadata } from '../utils/metadataWriter.js';
import { getStreamType } from '../utils/streamUrl.js';

export type TaskOutcome = 'completed' | 'offline' | 'failed' | 'stopped';
type TaskStatus = 'pending' | 'running' | TaskOutcome;

interface TaskOptions {
  duration?: number | null;
  quality?: VideoQuality;
}

interface TaskStatusInfo {
  roomId: string;
  status: TaskStatus;
  startTime: number | null;
  elapsed: number;
  streamInfo: DetectedStreamInfo | null;
  error?: string;
  recorderStatus?: RecordingStatus;
}

/**
 * 录制任务
 */
class RecordingTask {
  private roomIdOrUrl: string;
  private roomId: string;
  private config: AppConfig;
  private options: TaskOptions;
  private status: TaskStatus = 'pending';
  private recorder: FlvRecorder | M3u8Recorder | SegmentRecorder | null = null;
  private cancellation = new AbortController();
  private streamInfo: DetectedStreamInfo | null = null;
  private startTime: number | null = null;
  private error: Error | null = null;

  constructor(roomIdOrUrl: string, config: AppConfig, options: TaskOptions = {}) {
    this.roomIdOrUrl = roomIdOrUrl;
    this.roomId = extractRoomId(roomIdOrUrl);
    this.config = config;
    this.options = options;
  }

  async start(): Promise<TaskOutcome> {
    const { signal } = this.cancellation;
    try {
      signal.throwIfAborted();
      this.status = 'running';
      this.startTime = Date.now();

      const detector = new StreamDetector({
        mode: this.config.mode || 'hybrid',
        quality: this.options.quality ?? this.config.recording?.quality ?? 'origin',
        headless: this.config.browser?.headless,
        cookies: this.config.api?.cookies,
        proxy: this.config.api?.proxy,
      });

      try {
        this.streamInfo = await detector.detectStream(this.roomIdOrUrl);
      } finally {
        await detector.cleanup();
      }
      signal.throwIfAborted();

      const recorder = this.createRecorder();
      await recorder.init();
      signal.throwIfAborted();
      this.recorder = recorder;

      const maxRetries =
        this.config.recording?.reconnect && !(recorder instanceof SegmentRecorder)
          ? (this.config.recording.maxRetries ?? DEFAULT_RECONNECT_MAX_RETRIES)
          : 0;
      const retryDelay = this.config.recording?.retryDelay ?? DEFAULT_RECONNECT_RETRY_DELAY;
      const outputFilename = this.getOutputFilename();
      const options = this.getRecordingOptions();

      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted();
        try {
          if (recorder instanceof SegmentRecorder) {
            await recorder.record(this.streamInfo.recordUrl, outputFilename.replace(/\.\w+$/, ''), {
              cookies: options.cookies,
              duration: options.duration,
            });
          } else {
            const attemptFilename =
              attempt > 0
                ? outputFilename.replace(/(\.\w+)$/, `_retry${attempt}$1`)
                : outputFilename;
            const started = new Date();
            const actualOutputPath = await recorder.record(
              this.streamInfo.recordUrl,
              attemptFilename,
              options
            );
            await this.writeMetadata(actualOutputPath, this.streamInfo, started);
          }
          break;
        } catch (error: unknown) {
          if (signal.aborted || !(attempt < maxRetries)) {
            throw error;
          }
          console.warn(
            chalk.yellow(
              `[Task Manager] Room ${this.roomId} recording failed. Retrying (${attempt + 1}/${maxRetries}): ${getErrorMessage(error)}`
            )
          );
          await delay(retryDelay, undefined, { signal });
        }
      }

      this.status = signal.aborted ? 'stopped' : 'completed';
    } catch (error: unknown) {
      if (signal.aborted) {
        this.status = 'stopped';
      } else if (error instanceof RoomOfflineError) {
        this.status = 'offline';
      } else {
        this.status = 'failed';
        this.error = error instanceof Error ? error : new Error(getErrorMessage(error));
        console.error(
          chalk.red(`[Task Manager] Room ${this.roomId} failed: ${this.error.message}`)
        );
      }
    } finally {
      this.recorder = null;
    }
    return this.status;
  }

  async stop(): Promise<void> {
    if (!this.cancellation.signal.aborted) {
      this.cancellation.abort();
      await this.recorder?.stop();
    }
  }

  private async writeMetadata(
    outputPath: string,
    streamInfo: DetectedStreamInfo,
    started: Date
  ): Promise<void> {
    const ended = new Date();
    try {
      await writeRecordingMetadata(outputPath, {
        roomId: streamInfo.roomId,
        anchorName: streamInfo.anchorName,
        title: streamInfo.title,
        streamInfo: {
          mode: streamInfo.mode,
          quality: streamInfo.quality,
          recordUrl: streamInfo.recordUrl,
          flvUrl: streamInfo.flvUrl,
          hlsUrl: streamInfo.hlsUrl,
          availableQualities: streamInfo.availableQualities,
        },
        recording: {
          startTime: started.toISOString(),
          endTime: ended.toISOString(),
          duration: Math.floor((ended.getTime() - started.getTime()) / 1000),
          format: this.config.output?.format || 'mp4',
          segmentEnabled: false,
        },
        file: {},
      });
    } catch (error: unknown) {
      console.error(`[Task Manager] Failed to write metadata: ${getErrorMessage(error)}`);
    }
  }

  private createRecorder(): FlvRecorder | M3u8Recorder | SegmentRecorder {
    const outputDir = this.config.output?.dir || DEFAULT_RECORDINGS_DIR;
    const format = this.config.output?.format || 'mp4';
    const segmentEnabled = this.config.output?.segmentEnabled || false;

    if (segmentEnabled) {
      return new SegmentRecorder({
        outputDir,
        segmentDuration: this.config.output.segmentDuration || 3600,
        segmentFormat: format,
      });
    }

    // 根据流类型选择录制器
    // 注意：此时 streamInfo 已经设置
    if (
      this.streamInfo &&
      (this.streamInfo.recordUrl === this.streamInfo.hlsUrl ||
        getStreamType(this.streamInfo.recordUrl) === 'm3u8')
    ) {
      return new M3u8Recorder({ outputDir });
    } else {
      return new FlvRecorder({ outputDir });
    }
  }

  private getOutputFilename(): string {
    const rawFormat = this.config.output?.format || 'mp4';
    // fmp4 使用 mp4 扩展名
    const ext = rawFormat === 'fmp4' ? 'mp4' : rawFormat;
    const timestamp = new Date().toISOString().replace(/[:.-]/g, '-');
    const anchorName = this.streamInfo?.anchorName || 'unknown';
    const safeAnchorName = anchorName.replace(/[^\w\s-]/g, '').trim();
    return `douyin_${this.roomId}_${safeAnchorName}_${timestamp}.${ext}`;
  }

  private getRecordingOptions(): RecordingOptions {
    return {
      duration: this.options.duration,
      format: (this.config.output?.format ?? 'mp4') as RecordingOptions['format'],
      cookies: this.config.api?.cookies,
    };
  }

  getStatus(): TaskStatusInfo {
    return {
      roomId: this.roomId,
      status: this.status,
      startTime: this.startTime,
      elapsed: this.startTime ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
      streamInfo: this.streamInfo,
      error: this.error?.message,
      recorderStatus: this.recorder?.getStatus(),
    };
  }
}

/**
 * 任务管理器
 * 管理多个录制任务的并发执行
 */
export class TaskManager {
  private limit: ReturnType<typeof pLimit>;
  private tasks = new Map<string, { task: RecordingTask; result: Promise<TaskOutcome> }>();

  constructor(options: { maxConcurrent?: number } = {}) {
    this.limit = pLimit(options.maxConcurrent ?? 5);
  }

  /**
   * 添加录制任务
   * @param roomIdOrUrl - 房间 ID 或 URL
   * @param config - 配置
   * @param options - 选项
   */
  async addTask(
    roomIdOrUrl: string,
    config: AppConfig,
    options: TaskOptions = {}
  ): Promise<{ result: Promise<TaskOutcome> }> {
    const roomId = extractRoomId(roomIdOrUrl);
    if (this.tasks.has(roomId)) {
      throw new Error(`房间 ${roomId} 已经在录制中`);
    }

    const task = new RecordingTask(roomIdOrUrl, config, options);
    const result = this.limit(() => task.start()).finally(() => {
      if (this.tasks.get(roomId)?.task === task) {
        this.tasks.delete(roomId);
      }
    });
    this.tasks.set(roomId, { task, result });

    console.log(chalk.blue(`[Task Manager] 添加录制任务: ${roomId}`));
    return { result };
  }

  /**
   * 停止任务
   */
  async stopTask(roomId: string): Promise<void> {
    const entry = this.tasks.get(roomId);
    if (entry) {
      const queued = entry.task.getStatus().status === 'pending';
      const stopping = entry.task.stop();
      if (queued) {
        this.tasks.delete(roomId);
      }
      await stopping;
      if (!queued) {
        await entry.result;
      }
      console.log(chalk.yellow(`[Task Manager] 停止任务: ${roomId}`));
    }
  }

  /**
   * 停止所有任务
   */
  async stopAll(): Promise<void> {
    const promises = Array.from(this.tasks.keys()).map((roomId) => this.stopTask(roomId));
    await Promise.all(promises);
  }

  /**
   * 获取任务状态
   */
  getTaskStatus(roomId: string): TaskStatusInfo | null {
    const task = this.tasks.get(roomId);
    return task?.task.getStatus() ?? null;
  }

  /**
   * 获取所有任务状态
   */
  getAllStatus(): TaskStatusInfo[] {
    return Array.from(this.tasks.values(), ({ task }) => task.getStatus());
  }

  /**
   * 检查任务是否存在
   */
  hasTask(roomId: string): boolean {
    return this.tasks.has(roomId);
  }

  /**
   * 获取任务数量
   */
  getTaskCount(): number {
    return this.tasks.size;
  }
}
