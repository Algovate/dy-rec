import chalk from 'chalk';
import * as path from 'path';
import * as fs from 'fs';
import { Logger } from '../../utils/logger.js';
import { StreamDetector, DetectionMode } from '../../core/streamDetector.js';
import { FlvRecorder } from '../../recorders/flvRecorder.js';
import { M3u8Recorder } from '../../recorders/m3u8Recorder.js';
import { SegmentRecorder } from '../../recorders/segmentRecorder.js';
import { VideoQuality } from '../../api/douyinApi.js';
import { getTimestamp } from '../../utils/index.js';
import { OutputFormat } from '../../recorders/flvRecorder.js';
import { getStreamType } from '../../utils/streamUrl.js';
import { ProgressDisplay } from '../../utils/progressDisplay.js';
import { writeRecordingMetadata } from '../../utils/metadataWriter.js';
import {
  DEFAULT_RECORDINGS_DIR,
  DEFAULT_DETECTION_MODE,
  DEFAULT_QUALITY,
  DEFAULT_FORMAT,
  VALID_OUTPUT_FORMATS,
} from '../../constants.js';

export interface RecordOptions {
  roomIdOrUrl?: string; // Room ID (numeric) or URL (e.g., https://live.douyin.com/379595210124)
  output?: string;
  mode?: string;
  quality?: string;
  format?: string;

  duration?: number;
  segment?: boolean;
  segmentDuration?: number;
  cookies?: string;
}

/**
 * Single room recording handler
 */
export async function recordSingleRoom(options: RecordOptions): Promise<void> {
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
  } = options;

  if (!roomIdOrUrl) {
    throw new Error('Room ID or URL is required');
  }

  // Validate format parameter
  if (!VALID_OUTPUT_FORMATS.includes(format as (typeof VALID_OUTPUT_FORMATS)[number])) {
    throw new Error(`Invalid format: ${format}. Valid formats: ${VALID_OUTPUT_FORMATS.join(', ')}`);
  }

  Logger.log(chalk.blue('\n=== Douyin Live Recorder ===\n'));
  Logger.info(`Room: ${roomIdOrUrl}`);
  Logger.verbose(`Mode: ${mode}`);
  Logger.verbose(`Quality: ${quality}`);
  Logger.verbose(`Format: ${format}`);
  Logger.verbose(`Output: ${output}\n`);

  // Detect stream (roomIdOrUrl can be numeric ID or URL)
  const detector = new StreamDetector({
    mode: mode as DetectionMode,
    quality: quality as VideoQuality,
    cookies,
  });

  Logger.info(chalk.yellow('[1/3] Detecting stream...'));
  const streamInfo = await detector.detectStream(roomIdOrUrl);
  await detector.cleanup();

  Logger.success(`[Stream] Found: ${streamInfo.recordUrl}`);
  Logger.info(`[Stream] Anchor: ${streamInfo.anchorName || 'Unknown'}`);
  Logger.info(`[Stream] Title: ${streamInfo.title || 'Unknown'}\n`);

  // Determine output format
  const outputFormat = format as OutputFormat;
  const segmentEnabled = Boolean(segment || segmentDuration !== undefined);

  // Generate filename first (needed for progress display path)
  const timestamp = getTimestamp();
  const anchorName = (streamInfo.anchorName || 'unknown').replace(/[^\w\s-]/g, '').trim();
  const fileExt = outputFormat === 'ts' ? 'ts' : 'mp4';
  const baseFilename = `douyin_${streamInfo.roomId}_${anchorName}_${timestamp}`;
  const filename = `${baseFilename}${segmentEnabled ? '_%03d' : ''}.${fileExt}`;

  // Create output path for progress display
  const outputPath = path.join(output, filename);

  // Create progress display (only for non-segment recorders)
  let progressDisplay: ProgressDisplay | null = null;
  if (!segmentEnabled) {
    progressDisplay = new ProgressDisplay({
      outputPath,
      updateInterval: 1000, // Update every second
    });
  }

  // Create progress callback
  const progressCallback = (progress: any) => {
    if (progressDisplay) {
      progressDisplay.update(progress);
    }
  };

  // Select recorder with progress callback
  let recorder: FlvRecorder | M3u8Recorder | SegmentRecorder;

  if (segmentEnabled) {
    recorder = new SegmentRecorder({
      outputDir: output,
      segmentDuration,
      segmentFormat: outputFormat,
    });
  } else if (getStreamType(streamInfo.recordUrl) === 'm3u8') {
    // Use M3U8 Recorder for HLS streams
    recorder = new M3u8Recorder({
      outputDir: output,
      onProgress: progressCallback,
    });
  } else {
    // Use FLV Recorder for FLV streams (default for most Douyin streams)
    recorder = new FlvRecorder({
      outputDir: output,
      onProgress: progressCallback,
    });
  }

  await recorder.init();

  Logger.info(chalk.yellow('[2/3] Starting recording...'));
  Logger.info(`Output: ${filename}\n`);
  if (!segmentEnabled) {
    Logger.gray('Press Ctrl+C to stop recording\n');
  }

  // Start recording
  const recordingStartTime = new Date().toISOString();

  let interrupted = false;
  const handleInterrupt = () => {
    if (interrupted) {
      return;
    }
    interrupted = true;
    Logger.warn('\n\n[Interrupt] Stopping recording...');
    void recorder.stop();
  };
  process.on('SIGINT', handleInterrupt);
  process.on('SIGTERM', handleInterrupt);

  try {
    let actualOutputPath: string;

    if (recorder instanceof SegmentRecorder) {
      await recorder.record(streamInfo.recordUrl, baseFilename, {
        duration,
        cookies,
      });
      actualOutputPath = outputPath;
    } else {
      actualOutputPath = await (recorder as FlvRecorder | M3u8Recorder).record(
        streamInfo.recordUrl,
        filename,
        {
          duration,
          format: outputFormat,
          cookies,
        }
      );
    }

    const recordingEndTime = new Date().toISOString();
    let recordingDuration: number | undefined;
    try {
      const recorderStatus = recorder.getStatus();
      if (recorderStatus.startTime) {
        recordingDuration = Math.floor((Date.now() - recorderStatus.startTime) / 1000);
      }
    } catch {
      // Ignore if getStatus fails
    }

    const completionMessage = interrupted ? '\n\nRecording stopped.' : '\n\n✓ Recording completed!';
    // Stop progress display and show final stats
    if (progressDisplay) {
      let finalSize: number | undefined;
      try {
        if (fs.existsSync(actualOutputPath)) {
          finalSize = fs.statSync(actualOutputPath).size;
        }
      } catch {
        // Ignore file size errors
      }
      progressDisplay.stop(finalSize);
      const stats = progressDisplay.getFinalStats();
      Logger.success(completionMessage);
      Logger.info(`  Output: ${filename}`);
      Logger.info(`  Duration: ${stats.duration}`);
      Logger.info(`  Size: ${stats.fileSize}\n`);
    } else {
      Logger.success(completionMessage);
      Logger.info(`  Output: ${filename}\n`);
    }

    // Write metadata (only for non-segment recordings)
    if (!segmentEnabled && (!interrupted || fs.existsSync(actualOutputPath))) {
      try {
        let fileSize: number | undefined;
        try {
          if (fs.existsSync(actualOutputPath)) {
            fileSize = fs.statSync(actualOutputPath).size;
          }
        } catch {
          // Ignore file size errors
        }

        await writeRecordingMetadata(actualOutputPath, {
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
            startTime: recordingStartTime,
            endTime: recordingEndTime,
            duration: recordingDuration,
            format: outputFormat,

            segmentEnabled: false,
          },
          file: {
            size: fileSize,
          },
        });
      } catch (error: any) {
        Logger.verbose(`[Record Handler] Failed to write metadata: ${error.message}`);
        // Don't fail the recording if metadata writing fails
      }
    }
  } catch (error: any) {
    if (progressDisplay) {
      progressDisplay.stop();
    }
    throw error;
  } finally {
    process.off('SIGINT', handleInterrupt);
    process.off('SIGTERM', handleInterrupt);
  }
}
