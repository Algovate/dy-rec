import * as fs from 'fs/promises';
import * as path from 'path';
import { createRequire } from 'node:module';
import { Logger } from './logger.js';

const require = createRequire(import.meta.url);
const { version: PACKAGE_VERSION } = require('../../package.json') as { version: string };

export interface RecordingMetadata {
  type: 'recording';
  roomId: string;
  anchorName: string;
  title: string;
  streamInfo: {
    mode: string;
    quality: string;
    recordUrl: string;
    flvUrl?: string;
    hlsUrl?: string | null;
    availableQualities?: string[];
  };
  recording: {
    startTime: string;
    endTime?: string;
    duration?: number;
    format: string;

    segmentEnabled: boolean;
    status?: 'completed' | 'partial';
  };
  file: {
    filename: string;
    path: string;
    size?: number;
  };
  version: string;
}

export interface DownloadMetadata {
  type: 'download';
  videoId: string;
  anchorName: string;
  title: string;
  description?: string;
  publishTime?: string;
  publishTimestamp?: number;
  publishTimeISO?: string;
  sourceUrl: string;
  finalUrl: string;
  videoUrl: string;
  stats?: {
    likes?: string;
    comments?: string;
    shares?: string;
    views?: string;
  };
  download: {
    startTime: string;
    endTime: string;
    duration: number;
  };
  /** 下载画质档位 */
  quality?: string;
  /** 是否已用 ffprobe 检查源流 */
  verified?: boolean;
  artifactVerified?: boolean;
  file: {
    filename: string;
    path: string;
    size: number;
  };
  version: string;
}

/**
 * Get metadata file path for a video file
 */
export function getMetadataPath(videoPath: string): string {
  return `${videoPath}.json`;
}

/**
 * Write recording metadata to file
 */
export async function writeRecordingMetadata(
  videoPath: string,
  metadata: Omit<RecordingMetadata, 'file' | 'type' | 'version'> & {
    file: Partial<RecordingMetadata['file']>;
  }
): Promise<void> {
  try {
    const filename = path.basename(videoPath);

    // Get file size if file exists
    let fileSize: number | undefined;
    try {
      const stats = await fs.stat(videoPath);
      fileSize = stats.size;
    } catch {
      // File doesn't exist yet or can't be accessed, ignore
    }

    const fullMetadata: RecordingMetadata = {
      type: 'recording',
      ...metadata,
      file: {
        filename,
        path: videoPath,
        size: fileSize ?? metadata.file.size,
      },
      version: PACKAGE_VERSION,
    };

    const metadataPath = getMetadataPath(videoPath);
    await fs.writeFile(metadataPath, JSON.stringify(fullMetadata, null, 2), 'utf-8');
    Logger.verbose(`[Metadata] Written recording metadata to ${metadataPath}`);
  } catch (error: any) {
    Logger.error(`[Metadata] Failed to write recording metadata: ${error.message}`);
    // Don't throw - metadata is optional
  }
}

/**
 * Write download metadata to file
 */
export async function writeDownloadMetadata(
  videoPath: string,
  metadata: Omit<DownloadMetadata, 'file' | 'type' | 'version'> & {
    file: Partial<DownloadMetadata['file']>;
  },
  overwrite = false
): Promise<void> {
  try {
    const filename = path.basename(videoPath);

    // Get file size if file exists
    let fileSize: number | undefined;
    try {
      const stats = await fs.stat(videoPath);
      fileSize = stats.size;
    } catch {
      // File doesn't exist yet or can't be accessed, use provided size
      fileSize = metadata.file.size;
    }

    if (fileSize === undefined) {
      Logger.verbose(`[Metadata] Warning: Could not determine file size for ${videoPath}`);
    }

    const fullMetadata: DownloadMetadata = {
      type: 'download',
      ...metadata,
      file: {
        filename,
        path: videoPath,
        size: fileSize ?? 0,
      },
      version: PACKAGE_VERSION,
    };

    const metadataPath = getMetadataPath(videoPath);
    const temporaryDir = await fs.mkdtemp(
      path.join(path.dirname(metadataPath), '.dy-capture-meta-')
    );
    try {
      const temporaryPath = path.join(temporaryDir, 'metadata.json');
      await fs.writeFile(temporaryPath, JSON.stringify(fullMetadata, null, 2), 'utf-8');
      if (overwrite) {
        await fs.rename(temporaryPath, metadataPath);
      } else {
        await fs.link(temporaryPath, metadataPath);
      }
    } finally {
      await fs.rm(temporaryDir, { recursive: true, force: true });
    }
    Logger.verbose(`[Metadata] Written download metadata to ${metadataPath}`);
  } catch (error: any) {
    if (error.code === 'EEXIST') {
      Logger.warn(`[Metadata] 保留已有文件: ${getMetadataPath(videoPath)}`);
      return;
    }
    Logger.error(`[Metadata] Failed to write download metadata: ${error.message}`);
    // Don't throw - metadata is optional
  }
}
