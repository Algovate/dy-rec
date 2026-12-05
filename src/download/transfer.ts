import axios, { type AxiosResponse } from 'axios';
import fs from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DOUYIN_REFERER } from './douyinMedia.js';

interface PartialTransfer {
  etag: string;
  length: number;
  responseUrl: string;
}

export interface TransferState {
  partial?: PartialTransfer;
}

type MediaResponse = AxiosResponse<Readable>;

export interface DownloadFileOptions {
  url: string;
  outputPath: string;
  userAgent: string;
  timeout: number;
  cookies?: string;
  state?: TransferState;
}

export function httpStatusError(message: string, status: number): Error {
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  return error;
}

function contentLength(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : undefined;
}

function responseUrl(response: MediaResponse, requestedUrl: string): string {
  return String(response.request?.res?.responseUrl ?? requestedUrl);
}

function isIdentity(response: MediaResponse): boolean {
  const encoding = response.headers['content-encoding'];
  return encoding === undefined || encoding === 'identity';
}

function matchesRange(
  response: MediaResponse,
  requestedUrl: string,
  partial: PartialTransfer,
  offset: number
): boolean {
  if (response.status !== 206 || !isIdentity(response)) return false;
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers['content-range'] ?? '');
  if (!range) return false;

  const [, start, end, total] = range;
  const length = response.headers['content-length'];
  return (
    Number(start) === offset &&
    Number(end) === partial.length - 1 &&
    Number(total) === partial.length &&
    response.headers.etag === partial.etag &&
    responseUrl(response, requestedUrl) === partial.responseUrl &&
    (length === undefined || contentLength(length) === partial.length - offset)
  );
}

/** Resume only bytes from the same representation and keep progress off stdout. */
export async function downloadFile({
  url,
  outputPath,
  userAgent,
  timeout,
  cookies,
  state = {},
}: DownloadFileOptions): Promise<void> {
  let offset = 0;
  const partial = state.partial;
  if (partial) {
    const stats = await fs.promises.stat(outputPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stats && stats.size < partial.length) offset = stats.size;
  }

  const headers: Record<string, string> = {
    'User-Agent': userAgent,
    Referer: DOUYIN_REFERER,
    Accept: '*/*',
    'Accept-Encoding': 'identity',
  };
  if (cookies) headers.Cookie = cookies;

  const request = (range?: Record<string, string>) =>
    axios<Readable>({
      method: 'GET',
      url,
      responseType: 'stream',
      timeout,
      headers: { ...headers, ...range },
      decompress: false,
      validateStatus: () => true,
    });

  let response = await request(
    offset && partial ? { Range: `bytes=${offset}-`, 'If-Range': partial.etag } : undefined
  );
  const append =
    partial !== undefined && offset > 0 && matchesRange(response, url, partial, offset);
  if (offset > 0 && !append && (response.status === 206 || response.status === 416)) {
    response.data.destroy();
    state.partial = undefined;
    response = await request();
  }

  if (!append && response.status !== 200) {
    response.data.destroy();
    throw httpStatusError(`下载媒体失败: HTTP ${response.status}`, response.status);
  }
  if (!isIdentity(response) || (!append && response.headers['content-range'] !== undefined)) {
    response.data.destroy();
    throw new Error('下载媒体响应的编码或范围无效');
  }

  const length = append ? partial?.length : contentLength(response.headers['content-length']);
  const etag = response.headers.etag;
  const file = fs.createWriteStream(outputPath, { flags: append ? 'a' : 'w' });
  if (!append) {
    // A failed open may leave the previous bytes in place. Bind the new validator only after truncation.
    state.partial = undefined;
    if (length && typeof etag === 'string' && /^"[^"]*"$/.test(etag)) {
      const identity = { etag, length, responseUrl: responseUrl(response, url) };
      file.once('open', () => {
        state.partial = identity;
      });
    }
  }

  let downloadedBytes = append ? offset : 0;
  let lastLogTime = Date.now();
  let reportedProgress = false;
  response.data.on('data', (chunk: Buffer) => {
    downloadedBytes += chunk.length;
    const now = Date.now();
    if (now - lastLogTime >= 1000) {
      const percent = length ? ((downloadedBytes / length) * 100).toFixed(1) : '?';
      const downloaded = (downloadedBytes / 1024 / 1024).toFixed(2);
      const total = length ? (length / 1024 / 1024).toFixed(2) : '?';
      process.stderr.write(`\r[下载进度] ${downloaded} MB / ${total} MB (${percent}%)`);
      lastLogTime = now;
      reportedProgress = true;
    }
  });

  try {
    await pipeline(response.data, file);
    state.partial = undefined;
    if (downloadedBytes === 0 || (length !== undefined && downloadedBytes !== length)) {
      throw new Error('下载媒体长度与响应声明不一致');
    }
  } finally {
    if (reportedProgress) process.stderr.write('\n');
  }
}
