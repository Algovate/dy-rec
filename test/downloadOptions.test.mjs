import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { downloadVideo } from '../dist/cli/handlers/downloadHandler.js';
import { DEFAULT_OUTPUT_DIR } from '../dist/constants.js';
import { loadVideoDetails } from '../dist/download/douyinVideoDetails.js';
import { VideoDownloader } from '../dist/download/videoDownloader.js';

async function localFixture(t, handler) {
  const directory = await mkdtemp(join(tmpdir(), 'dy-capture-download-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  return { directory, url };
}

test('maps download flags and defaults before capture', async (t) => {
  const download = t.mock.method(VideoDownloader.prototype, 'download', async () => ({
    success: false,
    error: 'fixture',
  }));
  await assert.rejects(downloadVideo({ url: 'fixture' }), /fixture/);
  assert.deepEqual(download.mock.calls[0].arguments, [
    'fixture',
    { outputDir: DEFAULT_OUTPUT_DIR },
  ]);
  assert.equal(download.mock.calls[0].this.headless, true);

  await assert.rejects(
    downloadVideo({
      url: 'fixture',
      outdir: 'media',
      output: 'sub/clip.mp4',
      headful: true,
      timeout: 2,
      overwrite: true,
    }),
    /fixture/
  );
  assert.deepEqual(download.mock.calls[1].arguments, ['fixture', join('media', 'sub', 'clip.mp4')]);
  assert.equal(download.mock.calls[1].this.headless, false);
  assert.equal(download.mock.calls[1].this.timeout, 2000);
  assert.equal(download.mock.calls[1].this.overwrite, true);

  const absolute = join(tmpdir(), 'clip.mp4');
  await assert.rejects(
    downloadVideo({ url: 'fixture', outdir: 'media', output: absolute }),
    /fixture/
  );
  assert.deepEqual(download.mock.calls[2].arguments, ['fixture', absolute]);
  await assert.rejects(
    downloadVideo({ url: 'fixture', outdir: 'media', output: '../clip.mp4' }),
    /--outdir/
  );
  assert.equal(download.mock.callCount(), 3);
});

test('publishes explicit and automatic filenames without clobbering existing downloads', async (t) => {
  let content = 'original';
  let transfers = 0;
  const { directory, url } = await localFixture(t, (_, response) => {
    transfers++;
    response.end(content);
  });
  t.mock.method(VideoDownloader.prototype, 'captureVideoUrl', async () => ({
    videoId: '123',
    videoUrl: url,
    finalUrl: url,
    metadata: { title: content },
  }));

  const automatic = { url, outdir: directory };
  const explicit = { url, outdir: directory, output: 'nested/clip.mp4' };
  for (const [options, filename] of [
    [automatic, join(directory, '123.mp4')],
    [explicit, join(directory, 'nested', 'clip.mp4')],
  ]) {
    content = 'original';
    await downloadVideo(options);
    const metadataPath = `${filename}.json`;
    const originalMetadata = await readFile(metadataPath, 'utf8');
    assert.equal(JSON.parse(originalMetadata).file.path, filename);

    content = 'replacement';
    const transfersBeforeCollision = transfers;
    await assert.rejects(downloadVideo(options), /--overwrite/);
    assert.equal(transfers, transfersBeforeCollision);
    assert.equal(await readFile(filename, 'utf8'), 'original');
    assert.equal(await readFile(metadataPath, 'utf8'), originalMetadata);

    await downloadVideo({ ...options, overwrite: true });
    assert.equal(await readFile(filename, 'utf8'), 'replacement');
    assert.equal(JSON.parse(await readFile(metadataPath, 'utf8')).title, 'replacement');
  }
  assert.deepEqual((await readdir(directory)).sort(), ['123.mp4', '123.mp4.json', 'nested']);
});

test('preserves the winning video and sidecar when downloads race for one filename', async (t) => {
  const pending = [];
  const { directory, url } = await localFixture(t, (request, response) => {
    pending.push([request.url, response]);
    if (pending.length === 2) {
      for (const [content, reply] of pending) reply.end(content);
    }
  });
  t.mock.method(VideoDownloader.prototype, 'captureVideoUrl', async (videoUrl) => ({
    videoId: '123',
    videoUrl,
    finalUrl: videoUrl,
    metadata: { title: new URL(videoUrl).pathname },
  }));

  const options = { outdir: directory, timeout: 1 };
  const outcomes = await Promise.allSettled([
    downloadVideo({ ...options, url: `${url}/one` }),
    downloadVideo({ ...options, url: `${url}/two` }),
  ]);
  assert.equal(outcomes.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.match(outcomes.find(({ status }) => status === 'rejected').reason.message, /--overwrite/);
  const filename = join(directory, '123.mp4');
  const metadata = JSON.parse(await readFile(`${filename}.json`, 'utf8'));
  assert.equal(metadata.title, await readFile(filename, 'utf8'));
});

test('only explicit overwrite replaces metadata that already exists', async (t) => {
  const { directory, url } = await localFixture(t, (_, response) => response.end('new video'));
  t.mock.method(VideoDownloader.prototype, 'captureVideoUrl', async () => ({
    videoId: '123',
    videoUrl: url,
    finalUrl: url,
  }));
  const sidecar = join(directory, '123.mp4.json');
  await writeFile(sidecar, 'existing metadata');
  await downloadVideo({ url, outdir: directory });
  assert.equal(await readFile(sidecar, 'utf8'), 'existing metadata');

  await downloadVideo({ url, outdir: directory, overwrite: true });
  assert.equal(JSON.parse(await readFile(sidecar, 'utf8')).videoId, '123');
});

test('subscribes before navigation and starts the detail timeout after navigation', async () => {
  const timeout = 20;
  let detailSignal;
  let finishNavigation;
  const page = {
    waitForResponse(_predicate, options) {
      assert.equal(options.timeout, 0);
      detailSignal = options.signal;
      return new Promise((_, reject) => {
        detailSignal.addEventListener('abort', () => reject(detailSignal.reason), { once: true });
      });
    },
    goto(_url, options) {
      assert.ok(detailSignal);
      assert.equal(options.timeout, timeout);
      return new Promise((resolve) => {
        finishNavigation = resolve;
      });
    },
  };

  const result = assert.rejects(loadVideoDetails(page, 'fixture', timeout), /--timeout/);
  await delay(2 * timeout);
  assert.equal(detailSignal.aborted, false);
  finishNavigation();
  await result;
  assert.equal(detailSignal.aborted, true);
});

test(
  'times out an idle transfer while allowing a longer active transfer',
  { timeout: 5000 },
  async (t) => {
    const timeout = 300;
    const { directory, url } = await localFixture(t, async (request, response) => {
      response.write('start');
      if (request.url === '/idle') return;

      for (let chunk = 0; chunk < 8; chunk++) {
        await delay(50);
        response.write('.');
      }
      response.end();
    });
    t.mock.method(VideoDownloader.prototype, 'captureVideoUrl', async (videoUrl) => ({
      videoId: '123',
      videoUrl,
      finalUrl: videoUrl,
    }));

    const filename = join(directory, 'clip.mp4');
    const idle = await new VideoDownloader({ timeout }).download(`${url}/idle`, filename);
    assert.equal(idle.success, false);
    assert.deepEqual(await readdir(directory), []);

    const active = await new VideoDownloader({ timeout }).download(`${url}/active`, filename);
    assert.equal(active.success, true, active.error);
    assert.equal(await readFile(filename, 'utf8'), 'start........');
  }
);
