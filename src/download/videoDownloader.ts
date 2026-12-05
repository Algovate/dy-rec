import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from 'puppeteer';
import { ensureDir } from '../utils/index.js';
import {
  DEFAULT_BROWSER_USER_AGENT,
  DEFAULT_DOWNLOAD_QUALITY,
  DEFAULT_DOWNLOAD_TIMEOUT,
  type Quality,
} from '../constants.js';
import { Logger } from '../utils/logger.js';
import {
  AppError,
  classifyDownloadError,
  getErrorMessage,
  type DownloadErrorCode,
} from '../utils/errors.js';
import { hasBinary, ffmpegBinary, missingBinaryError } from '../utils/binaries.js';
import { muxMedia, resolveMediaSources, verifyArtifact, type MediaSources } from './douyinMedia.js';
import { loadVideoDetails } from './douyinVideoDetails.js';
import { extractVideoMetadata, type VideoMetadata } from './metadata.js';
import { withRetry } from './retry.js';
import { downloadFile as transferFile, type TransferState } from './transfer.js';
import { closeBrowser, openBrowserSession } from './browserSession.js';

export type { VideoMetadata } from './metadata.js';

interface CapturedVideo extends MediaSources {
  videoId: string;
  finalUrl: string;
  metadata?: VideoMetadata;
}

export interface VideoDownloaderOptions {
  headless?: boolean;
  timeout?: number;
  userAgent?: string;
  overwrite?: boolean;
  quality?: Quality;
  /** 失败重试次数；库层默认 0，CLI 默认 2 */
  retries?: number;
  /** 抖音 Cookie header（`name=value; ...`） */
  cookies?: string;
}

export interface DownloadResult {
  success: boolean;
  videoId: string;
  outputPath: string;
  fileSize?: number;
  sourceUrl: string;
  finalUrl: string;
  videoUrl: string;
  quality: Quality;
  /** 是否已用 ffprobe 检查源流 */
  verified: boolean;
  artifactVerified: boolean;
  metadata?: VideoMetadata;
  error?: string;
  errorCode?: DownloadErrorCode;
}

function isHttpUrl(input: string): boolean {
  try {
    const { protocol } = new URL(input);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function outputExistsError(outputPath: string, cause?: unknown): Error {
  return new AppError(
    `输出文件已存在: ${outputPath}。如需覆盖，请使用 --overwrite`,
    'OUTPUT_EXISTS',
    cause
  );
}

/**
 * 抖音短视频下载器
 * 使用 Puppeteer 浏览器捕获视频真实 URL，然后下载
 */
export class VideoDownloader {
  private browser: Browser | null = null;
  private headless: boolean;
  private timeout: number;
  private userAgent: string;
  private overwrite: boolean;
  private quality: Quality;
  private retries: number;
  private cookies?: string;

  constructor(options: VideoDownloaderOptions = {}) {
    this.headless = options.headless !== undefined ? options.headless : true;
    this.timeout = options.timeout || DEFAULT_DOWNLOAD_TIMEOUT;
    this.userAgent = options.userAgent || DEFAULT_BROWSER_USER_AGENT;
    this.overwrite = options.overwrite ?? false;
    this.quality = options.quality ?? DEFAULT_DOWNLOAD_QUALITY;
    this.retries = Math.max(0, options.retries ?? 0);
    this.cookies = options.cookies?.trim() || undefined;
  }

  /**
   * 下载视频
   * @param url 抖音视频链接（短链或完整链接）
   * @param destination 输出文件路径，或保存 <videoId>.mp4 的目录
   */
  async download(
    url: string,
    destination: string | { outputDir: string }
  ): Promise<DownloadResult> {
    let videoId = 'unknown';
    const sourceUrl = url;
    let outputPath = typeof destination === 'string' ? destination : '';
    let finalUrl = '';
    let videoUrl = '';
    let metadata: VideoMetadata | undefined;
    let verified = false;
    let artifactVerified = false;

    try {
      if (typeof destination === 'string') await this.checkOutputPath(outputPath);
      Logger.verbose('[VideoDownloader] 正在捕获视频 URL...');

      // 捕获视频 URL 和元数据（可重试）
      const captureResult = await withRetry(() => this.captureVideoUrl(url), {
        attempts: this.retries,
        phase: 'capture',
      });
      videoId = captureResult.videoId;
      finalUrl = captureResult.finalUrl;
      videoUrl = captureResult.videoUrl;
      metadata = captureResult.metadata;
      verified = captureResult.verified;

      if (!verified) {
        Logger.warn(
          '[VideoDownloader] 未找到 ffprobe，已跳过源流和成品检查（该视频未声明独立音轨）。'
        );
      }

      if (typeof destination !== 'string') {
        outputPath = path.join(destination.outputDir, `${videoId}.mp4`);
        await this.checkOutputPath(outputPath);
      }
      await ensureDir(path.dirname(outputPath));

      Logger.verbose(`[VideoDownloader] 视频 ID: ${videoId}`);
      Logger.verbose(`[VideoDownloader] 页面 URL: ${finalUrl}`);
      if (metadata) {
        Logger.verbose(`[VideoDownloader] 作者: ${metadata.anchorName}`);
        Logger.verbose(`[VideoDownloader] 标题: ${metadata.title}`);
      }
      Logger.verbose(`[VideoDownloader] 视频 URL: ${videoUrl.substring(0, 100)}...`);

      // 下载文件（可重试，临时目录跨重试复用以便断点续传）
      const temporaryDir = await fs.promises.mkdtemp(
        path.join(path.dirname(outputPath), '.dy-capture-')
      );
      let fileSize: number;
      try {
        Logger.verbose('[VideoDownloader] 正在下载视频...');
        const completedPath = await this.saveVideo(captureResult, temporaryDir);
        if (captureResult.expectedTracks) {
          await verifyArtifact(completedPath, captureResult.expectedTracks, this.timeout);
          artifactVerified = true;
        }
        fileSize = await this.publishVideo(completedPath, outputPath);
      } finally {
        try {
          await fs.promises.rm(temporaryDir, { recursive: true, force: true });
        } catch (error) {
          Logger.warn(`[VideoDownloader] 清理临时目录失败: ${getErrorMessage(error)}`);
        }
      }

      Logger.verbose(`[VideoDownloader] 下载完成: ${outputPath}`);
      Logger.verbose(`[VideoDownloader] 文件大小: ${(fileSize / 1024 / 1024).toFixed(2)} MB`);

      return {
        success: true,
        videoId,
        outputPath,
        fileSize,
        sourceUrl,
        finalUrl,
        videoUrl,
        quality: this.quality,
        verified,
        artifactVerified,
        metadata,
      };
    } catch (error) {
      const errorCode = classifyDownloadError(error);
      Logger.error(`[VideoDownloader] 下载失败: ${getErrorMessage(error)}`);
      return {
        success: false,
        videoId,
        outputPath,
        sourceUrl,
        finalUrl: finalUrl || url,
        videoUrl,
        quality: this.quality,
        verified,
        artifactVerified,
        metadata,
        error: getErrorMessage(error),
        errorCode,
      };
    } finally {
      await this.close();
    }
  }

  /**
   * 使用浏览器捕获视频真实 URL 和元数据
   */
  private async captureVideoUrl(pageUrl: string): Promise<CapturedVideo> {
    if (!isHttpUrl(pageUrl)) {
      throw new AppError('视频链接必须为有效的 HTTP 或 HTTPS URL', 'INVALID_INPUT');
    }

    const { browser, page } = await openBrowserSession({
      headless: this.headless,
      userAgent: this.userAgent,
      cookies: this.cookies,
    });
    this.browser = browser;

    try {
      const details = await loadVideoDetails(page, pageUrl, this.timeout);
      const media = await resolveMediaSources(details, this.userAgent, this.timeout, {
        quality: this.quality,
        cookies: this.cookies,
      });
      return {
        ...media,
        videoId: details.videoId,
        finalUrl: page.url(),
        metadata: await extractVideoMetadata(page),
      };
    } finally {
      await this.close();
    }
  }

  private async checkOutputPath(outputPath: string): Promise<void> {
    if (this.overwrite) return;
    try {
      await fs.promises.lstat(outputPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    throw outputExistsError(outputPath);
  }

  private async saveVideo(video: MediaSources, temporaryDir: string): Promise<string> {
    const transfers = new Map<string, { resume: TransferState; complete?: boolean }>();
    const downloadTrack = async (url: string, trackPath: string): Promise<void> => {
      const track = transfers.get(trackPath) ?? { resume: {} };
      if (track.complete) return;
      transfers.set(trackPath, track);
      await this.downloadFile(url, trackPath, track.resume);
      track.complete = true;
    };

    return withRetry(
      async () => {
        const videoPath = path.join(temporaryDir, 'video.mp4');
        await downloadTrack(video.videoUrl, videoPath);

        let completedPath = videoPath;
        if (video.audioUrl) {
          if (!(await hasBinary(ffmpegBinary()))) throw missingBinaryError('ffmpeg');
          const audioPath = path.join(temporaryDir, 'audio.m4a');
          await downloadTrack(video.audioUrl, audioPath);
          completedPath = path.join(temporaryDir, 'merged.mp4');
          Logger.info('[VideoDownloader] 正在合并视频和音频...');
          await muxMedia(videoPath, audioPath, completedPath);
        }

        return completedPath;
      },
      { attempts: this.retries, phase: 'transfer' }
    );
  }

  private async publishVideo(completedPath: string, outputPath: string): Promise<number> {
    const { size } = await fs.promises.stat(completedPath);
    if (this.overwrite) {
      await fs.promises.rename(completedPath, outputPath);
      return size;
    }

    try {
      await fs.promises.link(completedPath, outputPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw outputExistsError(outputPath, error);
      }
      throw error;
    }
    return size;
  }

  /**
   * 下载单个媒体文件（保留为方法以便测试替换）
   */
  private async downloadFile(url: string, outputPath: string, state: TransferState): Promise<void> {
    await transferFile({
      url,
      outputPath,
      state,
      userAgent: this.userAgent,
      timeout: this.timeout,
      cookies: this.cookies,
    });
  }

  /**
   * 关闭浏览器
   */
  async close(): Promise<void> {
    if (!this.browser) return;
    const browser = this.browser;
    this.browser = null;
    await closeBrowser(browser);
  }
}
