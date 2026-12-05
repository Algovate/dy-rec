import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { downloadMany, readUrlList } from '../dist/cli/handlers/batchDownloadHandler.js';
import { VideoDownloader } from '../dist/download/videoDownloader.js';
import { Logger } from '../dist/utils/logger.js';

async function tempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dy-capture-batch-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('readUrlList ignores blanks and comments', async (t) => {
  const directory = await tempDir(t);
  const file = join(directory, 'urls.txt');
  await writeFile(file, '# comment\nhttps://a.example/1\n\n  https://b.example/2  \n');

  assert.deepEqual(await readUrlList(file), ['https://a.example/1', 'https://b.example/2']);
});

test('batch continues past failures and reports the aggregate', async (t) => {
  const directory = await tempDir(t);
  let sequence = 0;
  t.mock.method(VideoDownloader.prototype, 'download', async (url, destination) => ({
    success: !url.includes('bad'),
    error: 'fixture failure',
    videoId: `id-${++sequence}`,
    outputPath: join(destination.outputDir, `clip-${sequence}.mp4`),
    fileSize: 0,
    sourceUrl: url,
    finalUrl: url,
    videoUrl: 'media',
    quality: 'origin',
    verified: true,
  }));

  await assert.rejects(
    downloadMany({ urls: ['https://ok/1', 'https://bad/2', 'https://ok/3'], outdir: directory, quiet: true }),
    /1\/3 个视频下载失败/
  );

  assert.equal(Logger.isQuietEnabled(), false, '批量结束后必须复位 quiet');
});

test('batch rejects explicit output when multiple targets are given', async () => {
  await assert.rejects(
    downloadMany({ urls: ['https://a/1', 'https://b/2'], output: 'clip.mp4' }),
    /--output 只能用于单个链接/
  );
});

test('batch rejects an empty target list', async () => {
  await assert.rejects(downloadMany({ urls: [] }), /未提供视频链接/);
});

test('batch merges --file entries with positional urls', async (t) => {
  const directory = await tempDir(t);
  const file = join(directory, 'urls.txt');
  await writeFile(file, 'https://from-file/1\n');

  let calls = 0;
  t.mock.method(VideoDownloader.prototype, 'download', async (url, destination) => ({
    success: true,
    videoId: 'id',
    outputPath: join(destination.outputDir, `clip-${++calls}.mp4`),
    sourceUrl: url,
    finalUrl: url,
    videoUrl: 'media',
    quality: 'origin',
    verified: true,
  }));

  await downloadMany({ urls: ['https://positional/1'], file, outdir: directory, quiet: true });
  assert.equal(calls, 2);

  const metadata = JSON.parse(await readFile(join(directory, 'clip-1.mp4.json'), 'utf8'));
  assert.equal(metadata.type, 'download');
});
