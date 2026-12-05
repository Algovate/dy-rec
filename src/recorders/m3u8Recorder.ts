import { StreamRecorder, type StreamRecorderOptions } from './streamRecorder.js';

export type { ProgressInfo, RecordingOptions, RecordingStatus } from './baseRecorder.js';
export type { StreamRecorderOptions as M3u8RecorderOptions };

export class M3u8Recorder extends StreamRecorder {
  constructor(options: StreamRecorderOptions = {}) {
    super('M3U8', options);
  }
}
