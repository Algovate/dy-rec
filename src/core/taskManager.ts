import pLimit from 'p-limit';
import chalk from 'chalk';
import { RecordingSession, type RecordingOutcome } from './recordingSession.js';
import type { AppConfig, VideoQuality } from '../config/configManager.js';
import {
  DEFAULT_RECORDINGS_DIR,
  DEFAULT_FORMAT,
  DEFAULT_RECONNECT_MAX_RETRIES,
  DEFAULT_RECONNECT_RETRY_DELAY,
  DEFAULT_SEGMENT_DURATION,
} from '../constants.js';
import { extractRoomId } from '../utils/roomId.js';

export type TaskOutcome = RecordingOutcome;
type TaskStatusInfo = ReturnType<RecordingSession['getStatus']>;

interface TaskOptions {
  duration?: number | null;
  quality?: VideoQuality;
}

/**
 * 任务管理器
 * 管理多个录制任务的并发执行
 */
export class TaskManager {
  private limit: ReturnType<typeof pLimit>;
  private tasks = new Map<string, { task: RecordingSession; result: Promise<TaskOutcome> }>();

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

    const task = new RecordingSession(roomIdOrUrl, {
      source: {
        mode: config.mode,
        quality: options.quality ?? config.recording?.quality,
        headless: config.browser?.headless,
        cookies: config.api?.cookies,
        proxy: config.api?.proxy,
      },
      outputDir: config.output?.dir || DEFAULT_RECORDINGS_DIR,
      format: config.output?.format ?? DEFAULT_FORMAT,
      duration: options.duration,
      segmentDuration: config.output?.segmentEnabled
        ? config.output.segmentDuration || DEFAULT_SEGMENT_DURATION
        : undefined,
      maxRetries:
        config.recording?.reconnect !== false
          ? (config.recording?.maxRetries ?? DEFAULT_RECONNECT_MAX_RETRIES)
          : 0,
      retryDelay: config.recording?.retryDelay ?? DEFAULT_RECONNECT_RETRY_DELAY,
      onAttempt: (outputPath) => {
        console.log(chalk.cyan(`[Recording] 房间 ${roomId} 正在启动录制: ${outputPath}`));
      },
    });
    const result = this.limit(async () => {
      const { outcome, error, artifacts } = await task.run();
      if (outcome === 'failed') {
        console.error(chalk.red(`[Task Manager] Room ${roomId} failed: ${error?.message}`));
      }
      for (const artifact of artifacts) {
        console.log(`[Recording] ${artifact.status}: ${artifact.path}`);
      }
      return outcome;
    }).finally(() => {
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
