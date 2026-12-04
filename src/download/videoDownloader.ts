import puppeteer, { type Browser, type Page, type PuppeteerLaunchOptions } from 'puppeteer';
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ensureDir } from '../utils/index.js';
import {
  DEFAULT_BROWSER_USER_AGENT,
  DEFAULT_DOWNLOAD_QUALITY,
  DEFAULT_DOWNLOAD_TIMEOUT,
  DEFAULT_RETRY_BASE_DELAY,
  MAX_RETRY_DELAY,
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
import { parseCookieHeader } from '../utils/cookies.js';
import { DOUYIN_REFERER, muxMedia, resolveMediaSources, type MediaSources } from './douyinMedia.js';
import { loadVideoDetails } from './douyinVideoDetails.js';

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

export interface VideoMetadata {
  anchorName: string;
  title: string;
  description?: string;
  publishTime?: string;
  publishTimestamp?: number;
  publishTimeISO?: string;
  stats?: {
    likes?: string;
    comments?: string;
    shares?: string;
    views?: string;
  };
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
  /** 是否经过 ffprobe 校验（缺少 FFmpeg 时为 false） */
  verified: boolean;
  metadata?: VideoMetadata;
  error?: string;
  errorCode?: DownloadErrorCode;
}

type RetryPhase = 'capture' | 'transfer';

function outputExistsError(outputPath: string, cause?: unknown): Error {
  return new AppError(
    `输出文件已存在: ${outputPath}。如需覆盖，请使用 --overwrite`,
    'OUTPUT_EXISTS',
    cause
  );
}

function httpStatusError(message: string, status: number): Error {
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  return error;
}

function isRetryableCapture(error: unknown): boolean {
  // 缺少依赖、链接无效、契约漂移都是确定性失败，重试没有意义
  if (
    error instanceof AppError &&
    (error.code === 'MISSING_DEPENDENCY' ||
      error.code === 'INVALID_INPUT' ||
      error.code === 'CONTRACT_DRIFT')
  ) {
    return false;
  }
  return true;
}

function isRetryableTransfer(error: unknown): boolean {
  if (
    error instanceof AppError &&
    (error.code === 'OUTPUT_EXISTS' || error.code === 'MISSING_DEPENDENCY')
  ) {
    return false;
  }
  const status =
    (error as { response?: { status?: number } }).response?.status ??
    (error as { status?: number }).status;
  if (status !== undefined) {
    if (status === 429) return true;
    if (status >= 500) return true;
    // 403/404 等客户端错误重试无意义
    return false;
  }
  return true;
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

    try {
      if (typeof destination === 'string') await this.checkOutputPath(outputPath);
      Logger.verbose('[VideoDownloader] 正在捕获视频 URL...');

      // 捕获视频 URL 和元数据（可重试）
      const captureResult = await this.withRetry(() => this.captureVideoUrl(url), 'capture');
      videoId = captureResult.videoId;
      finalUrl = captureResult.finalUrl;
      videoUrl = captureResult.videoUrl;
      metadata = captureResult.metadata;
      verified = captureResult.verified;

      if (!verified) {
        Logger.warn(
          '[VideoDownloader] 未安装 FFmpeg，已跳过音画校验（该视频未声明独立音轨）。如需校验请安装 FFmpeg。'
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
        path.join(path.dirname(outputPath), '.dy-rec-')
      );
      let fileSize: number;
      try {
        Logger.verbose('[VideoDownloader] 正在下载视频...');
        fileSize = await this.withRetry(
          () => this.saveVideo(captureResult, outputPath, temporaryDir),
          'transfer'
        );
      } finally {
        await fs.promises.rm(temporaryDir, { recursive: true, force: true });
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
        metadata,
        error: getErrorMessage(error),
        errorCode,
      };
    } finally {
      await this.close();
    }
  }

  /**
   * 分阶段重试：capture 与 transfer 的可重试条件不同
   */
  private async withRetry<T>(operation: () => Promise<T>, phase: RetryPhase): Promise<T> {
    const attempts = this.retries;
    let lastError: unknown;

    for (let attempt = 0; attempt <= attempts; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        const retryable =
          phase === 'capture' ? isRetryableCapture(error) : isRetryableTransfer(error);
        if (!retryable || attempt === attempts) throw error;

        const base = Math.min(MAX_RETRY_DELAY, DEFAULT_RETRY_BASE_DELAY * 2 ** attempt);
        const jitter = base * (Math.random() * 0.4 - 0.2);
        const wait = Math.max(0, Math.round(base + jitter));
        const label = phase === 'capture' ? '获取播放信息' : '下载媒体';
        Logger.warn(
          `[重试] ${label}失败（第 ${attempt + 1}/${attempts} 次），${wait}ms 后重试: ${getErrorMessage(error)}`
        );
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /**
   * 使用浏览器捕获视频真实 URL 和元数据
   */
  private async captureVideoUrl(pageUrl: string): Promise<CapturedVideo> {
    const page = await this.launchBrowser();
    try {
      const details = await loadVideoDetails(page, pageUrl, this.timeout);
      const media = await resolveMediaSources(details, this.userAgent, this.timeout, {
        quality: this.quality,
      });
      return {
        ...media,
        videoId: details.videoId,
        finalUrl: page.url(),
        metadata: await this.extractVideoMetadata(page),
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

  private async saveVideo(
    video: MediaSources,
    outputPath: string,
    temporaryDir: string
  ): Promise<number> {
    const videoPath = path.join(temporaryDir, 'video.mp4');
    await this.downloadFile(video.videoUrl, videoPath);

    let completedPath = videoPath;
    if (video.audioUrl) {
      if (!(await hasBinary(ffmpegBinary()))) throw missingBinaryError('ffmpeg');
      const audioPath = path.join(temporaryDir, 'audio.m4a');
      await this.downloadFile(video.audioUrl, audioPath);
      completedPath = path.join(temporaryDir, 'merged.mp4');
      Logger.info('[VideoDownloader] 正在合并视频和音频...');
      await muxMedia(videoPath, audioPath, completedPath);
    }

    const { size } = await fs.promises.stat(completedPath);
    if (this.overwrite) {
      await fs.promises.rename(completedPath, outputPath);
    } else {
      try {
        await fs.promises.link(completedPath, outputPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw outputExistsError(outputPath, error);
        }
        throw error;
      }
    }
    return size;
  }

  /**
   * 从页面提取视频元数据
   */
  private async extractVideoMetadata(page: Page): Promise<VideoMetadata | undefined> {
    try {
      const metadata = await page.evaluate(() => {
        const result: {
          anchorName: string;
          title: string;
          description?: string;
          publishTime?: string;
          publishTimestamp?: number;
          publishTimeISO?: string;
          stats?: {
            likes?: string;
            comments?: string;
            shares?: string;
            views?: string;
          };
        } = {
          anchorName: '',
          title: '',
        };

        // 提取视频标题 - 优先从h1获取，清理格式
        const h1 = document.querySelector('h1');
        if (h1) {
          result.title = h1.textContent?.trim() || '';
          // 清理标题：移除"第X集 |"前缀，只保留标题主体
          result.title = result.title.replace(/^第\d+集\s*\|\s*/, '');
          // 移除末尾的描述性文字
          if (result.title.includes('金融投资本质上')) {
            result.title = result.title.split('金融投资本质上')[0].trim();
          }
          // 限制长度
          if (result.title.length > 200) {
            result.title = result.title.substring(0, 200);
          }
        }

        // 如果没有找到或太长，尝试meta标签
        if (!result.title || result.title.length === 0) {
          const metaTitle = document.querySelector('meta[property="og:title"]');
          if (metaTitle) {
            result.title = metaTitle.getAttribute('content') || '';
          }
        }

        // 提取作者名称 - 从用户链接中提取
        const userLinks = Array.from(document.querySelectorAll('a[href*="/user/"]'));
        for (const link of userLinks) {
          const href = link.getAttribute('href');
          const text = link.textContent?.trim();
          // 确保是有效的用户链接
          if (
            href &&
            text &&
            href.includes('/user/') &&
            !href.includes('self') &&
            !href.includes('search') &&
            text.length > 0 &&
            text.length < 50
          ) {
            // 检查是否在视频详情区域
            const videoDetailSection = link.closest(
              '[class*="video-detail"], [class*="author"], [class*="user"]'
            );
            if (videoDetailSection || link.textContent === text) {
              result.anchorName = text;
              break;
            }
          }
        }

        // 如果还没找到，尝试从页面数据结构中提取
        if (!result.anchorName) {
          try {
            const scripts = Array.from(document.querySelectorAll('script'));
            for (const script of scripts) {
              if (script.textContent && script.textContent.includes('nickname')) {
                const match = script.textContent.match(/"nickname":"([^"]+)"/);
                if (match && match[1]) {
                  result.anchorName = match[1];
                  break;
                }
              }
            }
          } catch {
            // Ignore
          }
        }

        // 提取发布时间
        const timeElements = Array.from(document.querySelectorAll('*'));
        for (const element of timeElements) {
          const text = element.textContent || '';
          if (text.includes('发布时间：')) {
            const timeMatch = text.match(/发布时间：\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/);
            if (timeMatch && timeMatch[1]) {
              result.publishTime = timeMatch[1];
              // 尝试转换为时间戳
              try {
                const date = new Date(timeMatch[1].replace(' ', 'T'));
                if (!isNaN(date.getTime())) {
                  result.publishTimestamp = date.getTime();
                  result.publishTimeISO = date.toISOString();
                }
              } catch {
                // Ignore
              }
            }
          }
        }

        // 提取统计信息（点赞、评论、分享、观看数）
        // 这些信息通常在特定的元素中，需要根据实际DOM结构调整
        // 可以尝试查找包含数字和"万"、"K"等单位的文本
        // TODO: 实现统计信息提取逻辑

        return result;
      });

      // 如果提取到了基本信息，返回元数据
      if (metadata.title || metadata.anchorName) {
        return metadata;
      }

      return undefined;
    } catch (error) {
      Logger.verbose(`[VideoDownloader] 提取元数据失败: ${getErrorMessage(error)}`);
      return undefined;
    }
  }

  /**
   * 下载文件，支持在重试之间断点续传（服务端返回 206 时）
   *
   * 进度写入 stderr，保证 stdout 只用于最终产物路径。
   */
  private async downloadFile(url: string, outputPath: string): Promise<void> {
    let offset = 0;
    try {
      offset = (await fs.promises.stat(outputPath)).size;
    } catch {
      offset = 0;
    }

    const headers: Record<string, string> = {
      'User-Agent': this.userAgent,
      Referer: DOUYIN_REFERER,
      Accept: '*/*',
      'Accept-Encoding': 'gzip, deflate, br',
      'Accept-Language': 'en-US,en;q=0.9',
      Connection: 'keep-alive',
    };
    if (this.cookies) headers.Cookie = this.cookies;
    if (offset > 0) headers.Range = `bytes=${offset}-`;

    const response = await axios({
      method: 'GET',
      url,
      responseType: 'stream',
      timeout: this.timeout,
      headers,
      validateStatus: (status) =>
        (status >= 200 && status < 300) || status === 416 || status >= 400,
    });

    if (response.status === 416) {
      // 已下载内容超出服务端文件长度，丢弃后由上层重试
      await fs.promises.rm(outputPath, { force: true });
      throw httpStatusError('断点续传越界，已丢弃本地临时文件', 416);
    }
    if (response.status >= 400) {
      response.data.destroy?.();
      throw httpStatusError(`下载媒体失败: HTTP ${response.status}`, response.status);
    }

    const append = offset > 0 && response.status === 206;
    const totalBytes =
      parseInt(response.headers['content-length'] || '0', 10) + (append ? offset : 0);
    let downloadedBytes = append ? offset : 0;
    let lastLogTime = Date.now();

    response.data.on('data', (chunk: Buffer) => {
      downloadedBytes += chunk.length;

      // 每秒最多打印一次进度
      const now = Date.now();
      if (now - lastLogTime >= 1000) {
        const percent = totalBytes > 0 ? ((downloadedBytes / totalBytes) * 100).toFixed(1) : '?';
        const downloaded = (downloadedBytes / 1024 / 1024).toFixed(2);
        const total = totalBytes > 0 ? (totalBytes / 1024 / 1024).toFixed(2) : '?';
        process.stderr.write(`\r[下载进度] ${downloaded} MB / ${total} MB (${percent}%)`);
        lastLogTime = now;
      }
    });
    try {
      await pipeline(
        response.data,
        fs.createWriteStream(outputPath, { flags: append ? 'a' : 'w' })
      );
    } finally {
      if (lastLogTime > 0) process.stderr.write('\n');
    }
  }

  /**
   * 启动浏览器
   */
  private async launchBrowser(): Promise<Page> {
    const launchOptions: PuppeteerLaunchOptions = {
      headless: this.headless,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--disable-gpu',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-blink-features=AutomationControlled',
      ],
    };

    this.browser = await puppeteer.launch(launchOptions);
    const page = await this.browser.newPage();

    // 设置 User Agent
    await page.setUserAgent(this.userAgent);

    // 设置视口大小
    await page.setViewport({ width: 1920, height: 1080 });

    // 注入 Cookie（若提供），使受限/需登录的视频也能拿到 detail 响应
    if (this.cookies) {
      const cookies = parseCookieHeader(this.cookies).map((pair) => ({
        name: pair.name,
        value: pair.value,
        domain: '.douyin.com',
        path: '/',
      }));
      if (cookies.length) await page.setCookie(...cookies);
    }

    return page;
  }

  /**
   * 关闭浏览器
   */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }
}
