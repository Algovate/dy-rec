import axios from 'axios';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { DOUYIN_REFERER } from './douyinMedia.js';

export interface DownloadFileOptions {
  url: string;
  outputPath: string;
  userAgent: string;
  timeout: number;
  cookies?: string;
}

export function httpStatusError(message: string, status: number): Error {
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  return error;
}

/**
 * 下载单个媒体文件，支持在重试之间断点续传（服务端返回 206 时）。
 *
 * 进度写入 stderr，保证 stdout 只用于最终产物路径。
 */
export async function downloadFile({
  url,
  outputPath,
  userAgent,
  timeout,
  cookies,
}: DownloadFileOptions): Promise<void> {
  let offset = 0;
  try {
    offset = (await fs.promises.stat(outputPath)).size;
  } catch {
    offset = 0;
  }

  const headers: Record<string, string> = {
    'User-Agent': userAgent,
    Referer: DOUYIN_REFERER,
    Accept: '*/*',
    'Accept-Encoding': 'gzip, deflate, br',
    'Accept-Language': 'en-US,en;q=0.9',
    Connection: 'keep-alive',
  };
  if (cookies) headers.Cookie = cookies;
  if (offset > 0) headers.Range = `bytes=${offset}-`;

  const response = await axios({
    method: 'GET',
    url,
    responseType: 'stream',
    timeout,
    headers,
    validateStatus: (status) => (status >= 200 && status < 300) || status === 416 || status >= 400,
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
    await pipeline(response.data, fs.createWriteStream(outputPath, { flags: append ? 'a' : 'w' }));
  } finally {
    if (lastLogTime > 0) process.stderr.write('\n');
  }
}
