import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  StreamDetector,
  RoomOfflineError,
  type DetectedStreamInfo,
  type StreamDetectorOptions,
} from './streamDetector.js';
import { FlvRecorder } from '../recorders/flvRecorder.js';
import { M3u8Recorder } from '../recorders/m3u8Recorder.js';
import { SegmentRecorder } from '../recorders/segmentRecorder.js';
import type { OutputFormat, ProgressInfo, RecordingStatus } from '../recorders/baseRecorder.js';
import { extractRoomId } from '../utils/roomId.js';
import { writeRecordingMetadata } from '../utils/metadataWriter.js';
import { getStreamType } from '../utils/streamUrl.js';
import { getErrorMessage } from '../utils/errors.js';
import { Logger } from '../utils/logger.js';

export type RecordingOutcome = 'completed' | 'offline' | 'failed' | 'stopped';

export interface RecordingArtifact {
  path: string;
  status: 'completed' | 'partial';
}

export interface RecordingResult {
  outcome: RecordingOutcome;
  artifacts: RecordingArtifact[];
  error?: Error;
}

interface RecordingSessionOptions {
  source: StreamDetectorOptions;
  outputDir: string;
  format: OutputFormat;
  duration?: number | null;
  segmentDuration?: number;
  maxRetries: number;
  retryDelay: number;
  onAttempt?: (outputPath: string) => void;
  onProgress?: (progress: ProgressInfo) => void;
}

/** A single recording session, including any reconnect attempts. */
export class RecordingSession {
  private readonly roomId: string;
  private readonly cancellation = new AbortController();
  private status: 'pending' | 'running' | RecordingOutcome = 'pending';
  private recorder?: FlvRecorder | M3u8Recorder | SegmentRecorder;
  private stopping?: Promise<void>;
  private streamInfo: DetectedStreamInfo | null = null;
  private startTime: number | null = null;
  private error?: Error;

  constructor(
    private readonly room: string,
    private readonly options: RecordingSessionOptions
  ) {
    this.roomId = extractRoomId(room);
  }

  async run(): Promise<RecordingResult> {
    const artifacts: RecordingArtifact[] = [];
    const { signal } = this.cancellation;

    try {
      signal.throwIfAborted();
      this.startTime = Date.now();
      this.status = 'running';
      await this.recordWithRetry(artifacts);
      this.status = signal.aborted ? 'stopped' : 'completed';
    } catch (error) {
      if (signal.aborted) {
        this.status = 'stopped';
      } else {
        this.status = error instanceof RoomOfflineError ? 'offline' : 'failed';
        this.error = error instanceof Error ? error : new Error(getErrorMessage(error));
      }
    }
    return { outcome: this.status, artifacts, error: this.error };
  }

  stop(): Promise<void> {
    this.cancellation.abort();
    return (this.stopping ??= this.recorder?.stop() ?? Promise.resolve());
  }

  getStatus() {
    const recorderStatus: RecordingStatus | undefined = this.recorder?.getStatus();
    return {
      roomId: this.roomId,
      status: this.status,
      startTime: this.startTime,
      elapsed: this.startTime !== null ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
      streamInfo: this.streamInfo,
      error: this.error?.message,
      recorderStatus,
    };
  }

  private async recordWithRetry(artifacts: RecordingArtifact[]): Promise<void> {
    const { signal } = this.cancellation;
    const { duration, maxRetries, retryDelay } = this.options;
    let { stream, recorder } = await this.prepareAttempt();
    let started = new Date(Date.now());
    const deadline =
      duration != null && duration > 0 ? started.getTime() + duration * 1000 : undefined;
    const anchor = (stream.anchorName || 'unknown').replace(/[^\w\s-]/g, '').trim();
    const baseName = `douyin_${this.roomId}_${anchor}_${started.toISOString().replace(/[:.-]/g, '-')}`;
    let previousFailure: Error | undefined;

    for (let attempt = 0; ; attempt++) {
      try {
        if (previousFailure) {
          if (deadline !== undefined && Date.now() >= deadline) throw previousFailure;
          ({ stream, recorder } = await this.prepareAttempt());
          started = new Date(Date.now());
        }

        const remaining =
          deadline === undefined ? undefined : (deadline - started.getTime()) / 1000;
        if (previousFailure && remaining !== undefined && remaining <= 0) throw previousFailure;
        const filename = attempt === 0 ? baseName : `${baseName}_retry${attempt}`;
        const firstArtifact = artifacts.length;
        await this.recordAttempt(recorder, stream, filename, started, remaining, artifacts);
        if (!signal.aborted && artifacts.length === firstArtifact) {
          throw new Error('FFmpeg completed without a recording file');
        }
        return;
      } catch (error) {
        if (error instanceof RoomOfflineError) throw previousFailure ?? error;
        if (
          signal.aborted ||
          !(attempt < maxRetries) ||
          (deadline !== undefined && Date.now() >= deadline)
        )
          throw error;

        previousFailure = error instanceof Error ? error : new Error(getErrorMessage(error));
        Logger.warn(
          `[Recording] Room ${this.roomId} retrying (${attempt + 1}/${maxRetries}): ${previousFailure.message}`
        );
        const wait =
          deadline === undefined ? retryDelay : Math.min(retryDelay, deadline - Date.now());
        await delay(wait, undefined, { signal });
      }
    }
  }

  private async prepareAttempt() {
    const { signal } = this.cancellation;
    signal.throwIfAborted();
    const stream = await this.detectStream();
    this.streamInfo = stream;
    signal.throwIfAborted();

    const recorder = this.createRecorder(stream);
    await recorder.init();
    signal.throwIfAborted();
    return { stream, recorder };
  }

  private async detectStream(): Promise<DetectedStreamInfo> {
    const detector = new StreamDetector(this.options.source);
    try {
      return await detector.detectStream(this.room, this.cancellation.signal);
    } finally {
      await detector.cleanup();
    }
  }

  private createRecorder(stream: DetectedStreamInfo) {
    const { outputDir, format, segmentDuration, onProgress } = this.options;
    if (segmentDuration !== undefined) {
      return new SegmentRecorder({ outputDir, segmentDuration, segmentFormat: format });
    }
    return this.isHls(stream)
      ? new M3u8Recorder({ outputDir, onProgress })
      : new FlvRecorder({ outputDir, onProgress });
  }

  private isHls({ recordUrl, hlsUrl }: DetectedStreamInfo): boolean {
    return recordUrl === hlsUrl || getStreamType(recordUrl) === 'm3u8';
  }

  private async recordAttempt(
    recorder: FlvRecorder | M3u8Recorder | SegmentRecorder,
    stream: DetectedStreamInfo,
    basename: string,
    started: Date,
    duration: number | undefined,
    artifacts: RecordingArtifact[]
  ): Promise<void> {
    const { signal } = this.cancellation;
    const { outputDir, format, onAttempt, source } = this.options;
    const extension = format === 'ts' ? 'ts' : 'mp4';
    const segmented = recorder instanceof SegmentRecorder;
    const filename = `${basename}.${extension}`;
    const outputPath = path.join(outputDir, filename);
    onAttempt?.(segmented ? path.join(outputDir, `${basename}_%03d.${extension}`) : outputPath);
    signal.throwIfAborted();

    this.recorder = recorder;
    const cookies = source.cookies;
    let returnedPath = outputPath;
    let completed = false;
    try {
      if (segmented) {
        await recorder.record(stream.recordUrl, basename, {
          cookies,
          duration,
          isHls: this.isHls(stream),
        });
      } else {
        returnedPath = await recorder.record(stream.recordUrl, filename, {
          cookies,
          duration,
          format,
        });
      }
      completed = !signal.aborted;
    } finally {
      this.recorder = undefined;
      const paths = segmented ? await this.segmentPaths(basename, extension) : [returnedPath];
      await this.collectArtifacts(paths, artifacts, { stream, started, completed, segmented });
    }
  }

  private async collectArtifacts(
    paths: string[],
    artifacts: RecordingArtifact[],
    details: { stream: DetectedStreamInfo; started: Date; completed: boolean; segmented: boolean }
  ): Promise<void> {
    const { stream, started, completed, segmented } = details;
    for (const [index, file] of paths.entries()) {
      const stats = await stat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!stats?.isFile() || stats.size === 0) continue;
      const status = completed || (segmented && index < paths.length - 1) ? 'completed' : 'partial';
      artifacts.push({ path: file, status });
      if (!segmented) await this.writeMetadata(file, stream, started, status);
    }
  }

  private async segmentPaths(basename: string, extension: string): Promise<string[]> {
    const { outputDir } = this.options;
    const prefix = `${basename}_`;
    const suffix = `.${extension}`;
    return (await readdir(outputDir))
      .filter(
        (file) =>
          file.startsWith(prefix) &&
          file.endsWith(suffix) &&
          /^\d+$/.test(file.slice(prefix.length, -suffix.length))
      )
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((file) => path.join(outputDir, file));
  }

  private async writeMetadata(
    outputPath: string,
    streamInfo: DetectedStreamInfo,
    started: Date,
    status: RecordingArtifact['status']
  ): Promise<void> {
    const ended = new Date(Date.now());
    await writeRecordingMetadata(outputPath, {
      roomId: streamInfo.roomId,
      anchorName: streamInfo.anchorName || 'unknown',
      title: streamInfo.title || 'unknown',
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
        format: this.options.format,
        segmentEnabled: false,
        status,
      },
      file: {},
    });
  }
}
