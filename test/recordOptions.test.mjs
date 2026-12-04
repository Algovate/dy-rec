import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { recordSingleRoom } from '../dist/cli/handlers/recordHandler.js';
import { StreamDetector } from '../dist/core/streamDetector.js';
import { FlvRecorder } from '../dist/recorders/flvRecorder.js';
import { M3u8Recorder } from '../dist/recorders/m3u8Recorder.js';
import { setupFfmpegHandlers } from '../dist/recorders/recorderCommon.js';
import { Logger } from '../dist/utils/logger.js';

const hasFfmpeg = ['ffmpeg', 'ffprobe'].every((tool) => spawnSync(tool, ['-version']).status === 0);

test(
  'recorders apply container and duration options with actual FFmpeg',
  {
    skip: !hasFfmpeg && 'FFmpeg and ffprobe are required',
    timeout: 15000,
  },
  async (t) => {
    const tempDir = await mkdtemp(path.join(tmpdir(), 'dy-rec-record-test-'));
    t.after(() => rm(tempDir, { recursive: true, force: true }));
    const fixture = path.join(tempDir, 'sample.flv');
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=size=64x64:rate=10',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=500',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-g',
      '10',
      '-bf',
      '0',
      '-t',
      '5',
      fixture,
    ]);
    const source = await readFile(fixture);
    execFileSync('ffmpeg', [
      '-loglevel',
      'error',
      '-i',
      fixture,
      '-c',
      'copy',
      '-hls_time',
      '1',
      '-hls_list_size',
      '0',
      path.join(tempDir, 'sample.m3u8'),
    ]);
    const hlsFiles = new Map();
    for (const filename of await readdir(tempDir)) {
      if (filename.endsWith('.m3u8') || filename.endsWith('.ts')) {
        hlsFiles.set(`/${filename}`, await readFile(path.join(tempDir, filename)));
      }
    }
    const cookies = 'sessionid=example-secret; tt_token=another-secret';
    const receivedCookies = [];
    let interruptRecording = false;
    let interruptObserved = false;
    const server = createServer((req, res) => {
      receivedCookies.push(req.headers.cookie);
      const hlsFile = hlsFiles.get(req.url);
      if (hlsFile) {
        res.end(hlsFile);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'video/x-flv', 'Content-Length': source.length });
      if (interruptRecording) {
        let offset = 0;
        const interval = setInterval(() => {
          if (offset < source.length - 1) {
            res.write(source.subarray(offset, Math.min(offset + 1024, source.length - 1)));
            offset += 1024;
          }
        }, 10);
        res.on('close', () => clearInterval(interval));
      } else {
        res.end(source);
      }
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(
      () =>
        new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        })
    );
    const recordUrl = `http://127.0.0.1:${server.address().port}/stream.flv`;
    t.mock.method(StreamDetector.prototype, 'detectStream', async () => ({
      mode: 'api',
      roomId: '123456',
      anchorName: 'sample',
      recordUrl,
    }));
    const log = t.mock.method(console, 'log', (message) => {
      if (interruptRecording && message === '[Segment Recorder] Created segment 2') {
        interruptObserved = true;
        process.emit('SIGINT', 'SIGINT');
      }
    });
    const error = t.mock.method(console, 'error', () => {});
    Logger.setVerbose(true);
    t.after(() => Logger.setVerbose(false));

    for (const format of ['ts', 'mp4', 'fmp4']) {
      await t.test(`segments with ${format} and stops at the recording limit`, async () => {
        const output = path.join(tempDir, format);
        await mkdir(output);
        await recordSingleRoom({
          roomIdOrUrl: '123456',
          output,
          format,
          segment: format === 'ts' ? undefined : true,
          segmentDuration: 2,
          duration: 3,
          cookies,
        });
        const extension = format === 'ts' ? 'ts' : 'mp4';
        const files = (await readdir(output)).sort();
        assert.equal(files.length, 2);
        for (const [index, file] of files.entries()) {
          assert.ok(file.endsWith(`_00${index}.${extension}`));
          const filePath = path.join(output, file);
          const info = probe(filePath);
          assert.equal(info.format_name.startsWith(format === 'ts' ? 'mpegts' : 'mov'), true);
          assertDuration(info, index === 0 ? 2 : 1);
          if (format !== 'ts') {
            const contents = await readFile(filePath);
            assert.equal(contents.includes(Buffer.from('moof')), format === 'fmp4');
          }
        }
      });
    }

    await t.test('a regular recording finishes successfully at its duration limit', async () => {
      const recorder = new FlvRecorder({ outputDir: tempDir });
      const output = await recorder.record(recordUrl, 'single.mp4', {
        duration: 2,
        cookies,
      });
      assertDuration(probe(output), 2);
    });

    await t.test('an HLS recording finishes successfully at its duration limit', async () => {
      const recorder = new M3u8Recorder({ outputDir: tempDir });
      const hlsUrl = new URL('/sample.m3u8', recordUrl).href;
      const output = await recorder.record(hlsUrl, 'hls.mp4', { duration: 2, cookies });
      assertDuration(probe(output), 2);
    });

    await t.test('interrupt stops FFmpeg and keeps completed MP4 segments readable', async (t) => {
      const output = path.join(tempDir, 'interrupted');
      const exit = t.mock.method(process, 'exit', () => {});
      interruptRecording = true;
      try {
        await recordSingleRoom({
          roomIdOrUrl: '123456',
          output,
          format: 'mp4',
          segmentDuration: 2,
          cookies,
        });
      } finally {
        interruptRecording = false;
      }
      assert.equal(interruptObserved, true);
      assert.equal(exit.mock.callCount(), 0);
      const files = (await readdir(output)).sort();
      assert.ok(files.length >= 2);
      assertDuration(probe(path.join(output, files[0])), 2);
      assert.ok(Number(probe(path.join(output, files[1])).duration) > 0);
    });

    assert.ok(receivedCookies.includes(cookies));
    const logs = [...log.mock.calls, ...error.mock.calls]
      .flatMap((call) => call.arguments)
      .join('\n');
    assert.doesNotMatch(logs, /example-secret|another-secret/);
  }
);

test('FFmpeg error diagnostics redact the Cookie before logging or rejection', () => {
  const command = new EventEmitter();
  let diagnostic;
  setupFfmpegHandlers(
    command,
    {
      onError: (error, stderr) => {
        diagnostic = { error, stderr };
      },
    },
    { cookies: 'sessionid=example-secret' }
  );
  command.emit(
    'error',
    new Error('Unrecognized option: sessionid=example-secret'),
    '',
    'Cookie: sessionid=example-secret\r\nHTTP error 403 Forbidden'
  );

  assert.match(diagnostic.error.message, /Unrecognized option/);
  assert.doesNotMatch(diagnostic.error.message, /example-secret/);
  assert.match(diagnostic.stderr, /403 Forbidden/);
  assert.doesNotMatch(diagnostic.stderr, /example-secret/);
});

function probe(filePath) {
  return JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=format_name,duration',
      '-of',
      'json',
      filePath,
    ])
  ).format;
}

function assertDuration(info, seconds) {
  const recorded = Number(info.duration);
  assert.ok(Math.abs(recorded - seconds) < 0.3, `Expected about ${seconds}s, got ${recorded}s`);
}
