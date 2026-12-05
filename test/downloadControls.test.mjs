import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import puppeteer from 'puppeteer';
import { openBrowserSession } from '../dist/download/browserSession.js';
import { downloadVideo } from '../dist/cli/handlers/downloadHandler.js';
import { VideoDownloader } from '../dist/download/videoDownloader.js';
import { Logger } from '../dist/utils/logger.js';

async function tempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dy-capture-controls-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function captureStdout(t) {
  const writes = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  t.after(() => {
    process.stdout.write = original;
  });
  return writes;
}

test('maps quality, retries and cookies onto the downloader and restores logger state', async (t) => {
  const download = t.mock.method(VideoDownloader.prototype, 'download', async () => ({
    success: false,
    error: 'fixture',
    outputPath: '',
  }));

  await assert.rejects(
    downloadVideo({
      url: 'fixture',
      quality: 'hd',
      retries: 3,
      cookies: 'ttwid=1',
      quiet: true,
    }),
    /fixture/
  );

  const downloader = download.mock.calls[0].this;
  assert.equal(downloader.quality, 'hd');
  assert.equal(downloader.retries, 3);
  assert.equal(downloader.cookies, 'ttwid=1');
  assert.equal(Logger.isQuietEnabled(), false, 'quiet 必须在调用结束后复位');
});

test('writes only the output path to stdout and records verified/quality in metadata', async (t) => {
  const directory = await tempDir(t);
  const file = join(directory, 'clip.mp4');
  await writeFile(file, 'data');

  t.mock.method(VideoDownloader.prototype, 'download', async () => ({
    success: true,
    videoId: '123',
    outputPath: file,
    fileSize: 4,
    sourceUrl: 'source',
    finalUrl: 'final',
    videoUrl: 'media',
    quality: 'origin',
    verified: true,
    metadata: undefined,
  }));

  const writes = captureStdout(t);
  await downloadVideo({ url: 'source', outdir: directory, output: file, quiet: true });

  assert.deepEqual(writes, [file + '\n'], 'stdout 只能包含产物路径');

  const metadata = JSON.parse(await readFile(file + '.json', 'utf8'));
  assert.equal(metadata.quality, 'origin');
  assert.equal(metadata.verified, true);
  assert.equal(metadata.type, 'download');
  assert.equal(Logger.isQuietEnabled(), false);
});

test('closes Chromium if creating its download page fails', async (t) => {
  const error = new Error('Could not create download page');
  let closed = false;
  t.mock.method(puppeteer, 'launch', async () => ({
    newPage: async () => {
      throw error;
    },
    close: async () => {
      closed = true;
    },
  }));

  await assert.rejects(openBrowserSession({ headless: true, userAgent: 'test' }), error);
  assert.equal(closed, true);
});
