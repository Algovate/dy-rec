import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { downloadVideo } from '../dist/cli/handlers/downloadHandler.js';
import {
  BatchDownloadError,
  downloadMany,
} from '../dist/cli/handlers/batchDownloadHandler.js';
import { VideoDownloader } from '../dist/download/videoDownloader.js';
import { AppError, classifyDownloadError, getExitCode } from '../dist/utils/errors.js';
import { writeDownloadMetadata } from '../dist/utils/metadataWriter.js';

async function tempDir(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dy-rec-json-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('exit codes follow the documented table', () => {
  assert.equal(getExitCode(new AppError('missing', 'MISSING_DEPENDENCY')), 3);
  assert.equal(getExitCode(new AppError('drift', 'CONTRACT_DRIFT')), 4);
  assert.equal(getExitCode(new AppError('bad input', 'INVALID_INPUT')), 2);
  assert.equal(getExitCode(new Error('输出文件已存在: /tmp/x.mp4')), 1);

  assert.equal(classifyDownloadError(new Error('读取抖音媒体流失败，请检查网络连接后重试')), 'NETWORK');
  assert.equal(
    classifyDownloadError(new Error('未能读取目标视频的播放信息，请检查链接或增大 --timeout 后重试')),
    'CONTRACT_DRIFT'
  );
  const network = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
  assert.equal(classifyDownloadError(network), 'NETWORK');
});

test('json mode returns the result without printing the path', async (t) => {
  const directory = await tempDir(t);
  const file = join(directory, 'clip.mp4');

  t.mock.method(VideoDownloader.prototype, 'download', async () => ({
    success: true,
    videoId: '123',
    outputPath: file,
    fileSize: 42,
    sourceUrl: 'source',
    finalUrl: 'final',
    videoUrl: 'media',
    quality: 'origin',
    verified: true,
  }));

  const writes = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    writes.push(String(chunk));
    return true;
  };
  t.after(() => {
    process.stdout.write = original;
  });

  const result = await downloadVideo({ url: 'source', outdir: directory, json: true, quiet: true });
  assert.equal(result.success, true);
  assert.deepEqual(writes, [], '--json 模式下 handler 不写 stdout，由 CLI 输出 JSON');
});

test('batch carries a single failure code and falls back to 1 when mixed', async (t) => {
  const directory = await tempDir(t);

  t.mock.method(VideoDownloader.prototype, 'download', async (url, destination) => ({
    success: false,
    error: url.includes('missing') ? '需要 FFmpeg' : '契约漂移',
    errorCode: url.includes('missing') ? 'MISSING_DEPENDENCY' : 'CONTRACT_DRIFT',
    videoId: 'x',
    outputPath: join(destination.outputDir, 'x.mp4'),
    sourceUrl: url,
    finalUrl: url,
    videoUrl: 'media',
    quality: 'origin',
    verified: false,
  }));

  await assert.rejects(
    downloadMany({ urls: ['https://missing/1'], outdir: directory, quiet: true }),
    (error) => {
      assert.ok(error instanceof BatchDownloadError);
      assert.equal(error.exitCode, 3);
      assert.match(error.message, /1\/1 个视频下载失败/);
      return true;
    }
  );

  await assert.rejects(
    downloadMany({ urls: ['https://missing/1', 'https://drift/2'], outdir: directory, quiet: true }),
    (error) => {
      assert.ok(error instanceof BatchDownloadError);
      assert.equal(error.exitCode, 1);
      return true;
    }
  );
});

test('batch returns a summary when everything succeeds', async (t) => {
  const directory = await tempDir(t);
  let calls = 0;

  t.mock.method(VideoDownloader.prototype, 'download', async (url, destination) => ({
    success: true,
    videoId: `id-${++calls}`,
    outputPath: join(destination.outputDir, `clip-${calls}.mp4`),
    sourceUrl: url,
    finalUrl: url,
    videoUrl: 'media',
    quality: 'origin',
    verified: true,
  }));

  const summary = await downloadMany({
    urls: ['https://a/1', 'https://b/2'],
    outdir: directory,
    quiet: true,
  });

  assert.deepEqual(
    { total: summary.total, succeeded: summary.succeeded, failed: summary.failed },
    { total: 2, succeeded: 2, failed: 0 }
  );
});

test('metadata version follows package.json', async (t) => {
  const directory = await tempDir(t);
  const file = join(directory, 'clip.mp4');
  await writeFile(file, 'data');

  await writeDownloadMetadata(file, {
    videoId: '123',
    anchorName: 'anchor',
    title: 'title',
    sourceUrl: 'source',
    finalUrl: 'final',
    videoUrl: 'media',
    download: { startTime: 'a', endTime: 'b', duration: 1 },
    file: { size: 4 },
  });

  const { version } = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8')
  );
  const metadata = JSON.parse(await readFile(file + '.json', 'utf8'));
  assert.equal(metadata.version, version);
});
