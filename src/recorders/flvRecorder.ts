import { StreamRecorder, type StreamRecorderOptions } from './streamRecorder.js';

export type {
  ProgressInfo,
  RecordingOptions,
  OutputFormat,
  RecordingStatus,
} from './baseRecorder.js';
export type { StreamRecorderOptions as FlvRecorderOptions };

export class FlvRecorder extends StreamRecorder {
  constructor(options: StreamRecorderOptions = {}) {
    super('FLV', options);
  }
}
