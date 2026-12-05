import chalk from 'chalk';
import { Logger } from '../../utils/logger.js';
import { RecordingSession, type RecordingResult } from '../../core/recordingSession.js';
import type { DetectionMode, StreamDetectorOptions } from '../../core/streamDetector.js';
import type { OutputFormat } from '../../recorders/baseRecorder.js';
import { ProgressDisplay } from '../../utils/progressDisplay.js';
import {
  DEFAULT_RECORDINGS_DIR,
  DEFAULT_DETECTION_MODE,
  DEFAULT_QUALITY,
  DEFAULT_FORMAT,
  DEFAULT_RECONNECT_MAX_RETRIES,
  DEFAULT_RECONNECT_RETRY_DELAY,
  DEFAULT_SEGMENT_DURATION,
  VALID_OUTPUT_FORMATS,
} from '../../constants.js';

export interface RecordOptions {
  roomIdOrUrl?: string;
  output?: string;
  mode?: string;
  quality?: string;
  format?: string;
  duration?: number;
  segment?: boolean;
  segmentDuration?: number;
  cookies?: string;
  maxRetries?: number;
  retryDelay?: number;
}

export async function recordSingleRoom(options: RecordOptions): Promise<RecordingResult> {
  const {
    roomIdOrUrl,
    output = DEFAULT_RECORDINGS_DIR,
    mode = DEFAULT_DETECTION_MODE,
    quality = DEFAULT_QUALITY,
    format = DEFAULT_FORMAT,
    duration,
    segment,
    segmentDuration,
    cookies,
    maxRetries = DEFAULT_RECONNECT_MAX_RETRIES,
    retryDelay = DEFAULT_RECONNECT_RETRY_DELAY,
  } = options;

  if (!roomIdOrUrl) throw new Error('Room ID or URL is required');
  if (!VALID_OUTPUT_FORMATS.includes(format as OutputFormat)) {
    throw new Error(`Invalid format: ${format}. Valid formats: ${VALID_OUTPUT_FORMATS.join(', ')}`);
  }

  Logger.log(chalk.blue('\n=== Douyin Live Recorder ===\n'));
  Logger.info(`Room: ${roomIdOrUrl}`);
  Logger.info(chalk.yellow('Detecting stream...'));

  const segmented = segment || segmentDuration !== undefined;
  let progress: ProgressDisplay | undefined;
  const session = new RecordingSession(roomIdOrUrl, {
    source: {
      mode: mode as DetectionMode,
      quality: quality as StreamDetectorOptions['quality'],
      cookies,
    },
    outputDir: output,
    format: format as OutputFormat,
    duration,
    segmentDuration: segmented ? (segmentDuration ?? DEFAULT_SEGMENT_DURATION) : undefined,
    maxRetries,
    retryDelay,
    onAttempt: (outputPath) => {
      progress?.stop();
      Logger.info(`Recording: ${outputPath}`);
      if (!segmented) progress = new ProgressDisplay({ outputPath });
    },
    onProgress: (value) => progress?.update(value),
  });

  let stopping: Promise<void> | undefined;
  const handleInterrupt = () => {
    if (stopping) return;
    Logger.warn('\n[Interrupt] Stopping recording...');
    stopping = session.stop();
  };
  process.on('SIGINT', handleInterrupt);
  process.on('SIGTERM', handleInterrupt);
  try {
    const result = await session.run();
    await stopping;
    progress?.stop();
    progress = undefined;
    for (const artifact of result.artifacts) {
      Logger.info(`  ${artifact.status}: ${artifact.path}`);
    }
    if (result.error) throw result.error;
    Logger.success(result.outcome === 'stopped' ? 'Recording stopped.' : 'Recording completed.');
    return result;
  } finally {
    progress?.stop();
    process.off('SIGINT', handleInterrupt);
    process.off('SIGTERM', handleInterrupt);
  }
}
