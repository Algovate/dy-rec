import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
  const directory = await mkdtemp(join(tmpdir(), 'dy-capture-json-'));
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
    artifactVerified: false,
  }));

  const summary = await downloadMany({
    urls: ['https://a/1', 'https://b/2'],
    outdir: directory,
    quiet: true,
  });

  assert.equal(summary.results[0].verified, true);
  assert.equal(summary.results[0].artifactVerified, false);
  const metadata = JSON.parse(await readFile(summary.results[0].outputPath + '.json', 'utf8'));
  assert.equal(metadata.verified, true);
  assert.equal(metadata.artifactVerified, false);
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

function runJsonDownload(...args) {
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'download', '--json', ...args], {
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(result.error);
  return result;
}

test('loads the targets for file-only batch downloads', async (t) => {
  const file = join(await tempDir(t), 'urls.txt');
  const urls = ['https://v.douyin.com/first/', 'https://v.douyin.com/second/'];
  await writeFile(file, urls.join('\n'));

  const { stdout, status } = runJsonDownload('--file', file, '-o', 'clip.mp4');
  const summary = JSON.parse(stdout);
  assert.deepEqual(summary.results.map(({ url }) => url), urls);
  assert.equal(status, 2);
  assert.equal(summary.failed, 2);
});

test('emits structured download errors when reading the Cookie file fails', async (t) => {
  const url = 'https://v.douyin.com/example/';
  const missing = join(await tempDir(t), 'missing-cookie.txt');
  const { stdout, status } = runJsonDownload(url, '--cookies-file', missing);
  assert.equal(status, 1);
  const summary = JSON.parse(stdout);
  assert.equal(summary.failed, 1);
  assert.equal(summary.results[0].url, url);
  assert.match(summary.results[0].error, /ENOENT/);
});

test('returns the invalid-input code for incompatible output arguments', () => {
  const url = 'https://v.douyin.com/example/';
  for (const args of [[url, url, '-o', 'clip.mp4'], [url, '-o', '../clip.mp4']]) {
    const { stdout, status } = runJsonDownload(...args);
    assert.equal(status, 2);
    assert.ok(JSON.parse(stdout).results.every(({ code }) => code === 'INVALID_INPUT'));
  }
});

test('reports a download argument error when there are no targets', () => {
  const { stdout, status } = runJsonDownload();
  assert.equal(status, 2);
  const summary = JSON.parse(stdout);
  assert.equal(summary.total, 0);
  assert.deepEqual(summary.results, []);
  assert.equal(summary.code, 'INVALID_INPUT');
  assert.match(summary.error, /--file/);
});

test('reports malformed video URLs as invalid in JSON mode before browser startup', () => {
  const { stdout, status } = runJsonDownload('--retries', '0', 'not-a-url');
  const summary = JSON.parse(stdout);
  assert.equal(status, 2, JSON.stringify(summary));
  assert.equal(summary.results[0].code, 'INVALID_INPUT');
});
