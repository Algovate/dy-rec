import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { VideoDownloader } from '../dist/download/videoDownloader.js';
import { AppError } from '../dist/utils/errors.js';

async function fixture(t, handler) {
  const directory = await mkdtemp(join(tmpdir(), 'dy-rec-retry-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, 'listening');
  return { directory, url: `http://127.0.0.1:${server.address().port}` };
}

function stubCapture(t, mediaUrl, videoId = '123') {
  return t.mock.method(VideoDownloader.prototype, 'captureVideoUrl', async (pageUrl) => ({
    videoId,
    videoUrl: mediaUrl,
    finalUrl: pageUrl,
    verified: true,
  }));
}

test('retries transient transfer failures and eventually succeeds', { timeout: 15000 }, async (t) => {
  let attempts = 0;
  const { directory, url } = await fixture(t, (request, response) => {
    if (request.url !== '/media') {
      response.writeHead(404).end();
      return;
    }
    attempts += 1;
    if (attempts < 3) {
      response.writeHead(500).end('boom');
      return;
    }
    response.writeHead(200, { 'content-length': 9 }).end('dy-rec-ok');
  });

  stubCapture(t, url + '/media');
  const file = join(directory, 'clip.mp4');
  const result = await new VideoDownloader({ retries: 2, timeout: 5000 }).download(
    url + '/page',
    file
  );

  assert.equal(result.success, true, result.error);
  assert.equal(result.verified, true);
  assert.equal(await readFile(file, 'utf8'), 'dy-rec-ok');
  assert.equal(attempts, 3);
});

test('does not retry client errors such as 403', { timeout: 10000 }, async (t) => {
  let attempts = 0;
  const { directory, url } = await fixture(t, (_, response) => {
    attempts += 1;
    response.writeHead(403).end('forbidden');
  });

  stubCapture(t, url + '/media');
  const result = await new VideoDownloader({ retries: 2, timeout: 5000 }).download(
    url + '/page',
    join(directory, 'clip.mp4')
  );

  assert.equal(result.success, false);
  assert.match(result.error, /403/);
  assert.equal(attempts, 1);
});

test('reports failure after exhausting retries', { timeout: 15000 }, async (t) => {
  let attempts = 0;
  const { directory, url } = await fixture(t, (_, response) => {
    attempts += 1;
    response.writeHead(500).end('boom');
  });

  stubCapture(t, url + '/media');
  const result = await new VideoDownloader({ retries: 1, timeout: 5000 }).download(
    url + '/page',
    join(directory, 'clip.mp4')
  );

  assert.equal(result.success, false);
  assert.equal(attempts, 2);
});

test('does not retry deterministic capture errors', async (t) => {
  const capture = t.mock.method(VideoDownloader.prototype, 'captureVideoUrl', async () => {
    throw new AppError('链接无法解析', 'INVALID_INPUT');
  });

  const directory = await mkdtemp(join(tmpdir(), 'dy-rec-no-retry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const result = await new VideoDownloader({ retries: 2 }).download(
    'https://v.douyin.com/broken/',
    join(directory, 'clip.mp4')
  );

  assert.equal(result.success, false);
  assert.equal(result.errorCode, 'INVALID_INPUT');
  assert.equal(capture.mock.callCount(), 1, '确定性错误不应重试');
});

test('resumes a partial transfer when the server supports range', async (t) => {
  let rangeHeader;
  const { directory, url } = await fixture(t, (request, response) => {
    rangeHeader = request.headers.range;
    response.writeHead(206, { 'content-length': 5 }).end('world');
  });

  const file = join(directory, 'part.mp4');
  await writeFile(file, 'hello');

  const downloader = new VideoDownloader({ timeout: 5000 });
  await downloader.downloadFile(url + '/media', file);

  assert.equal(rangeHeader, 'bytes=5-');
  assert.equal(await readFile(file, 'utf8'), 'helloworld');
});
