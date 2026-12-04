import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { DouyinApi } from '../dist/api/douyinApi.js';
import { recordWithConfig, watchRooms } from '../dist/cli/handlers/configHandler.js';
import { ConfigManager } from '../dist/config/configManager.js';
import { DEFAULT_MAX_CONCURRENT_TASKS } from '../dist/constants.js';
import { StreamDetector } from '../dist/core/streamDetector.js';
import { RoomWatcher } from '../dist/monitor/roomWatcher.js';
import { FlvRecorder } from '../dist/recorders/flvRecorder.js';

function deferred() {
  let resolve;
  const promise = new Promise((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

async function configFile(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dy-rec-config-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'config.json');
  await writeFile(
    file,
    JSON.stringify({
      mode: 'api',
      output: { dir, format: 'mp4' },
      recording: { quality: 'origin', reconnect: false },
      rooms: [{ url: '123' }],
      ...overrides,
    })
  );
  return file;
}

test('an explicitly missing config is reported and left absent', async (t) => {
  const file = (await configFile(t)) + '.missing';
  await assert.rejects(new ConfigManager(file).loadConfig(), (error) =>
    error.message.includes(file)
  );
  await assert.rejects(access(file), { code: 'ENOENT' });
});

test('watch preflights duplicate active room IDs, invalid rooms and invalid JSON intervals', async (t) => {
  t.mock.method(RoomWatcher.prototype, 'watch', () => {
    assert.fail('polling started despite invalid configuration');
  });
  for (const [overrides, pattern] of [
    [{ rooms: [{ url: '123' }, { url: 'https://live.douyin.com/123' }] }, /duplicate.*123/i],
    [{ rooms: [{ url: '123' }, { url: 'bad-room' }] }, /bad-room/i],
    [{ rooms: [{ url: 'https://live.douyin.com/123abc' }] }, /123abc/],
    [{ rooms: [{ url: 'https://www.douyin.com/video/123' }] }, /video\/123/],
    [{ rooms: [{ url: 'https://example.invalid/123' }] }, /example\.invalid/],
    [{ watch: { interval: 0 } }, /interval/i],
    [{ watch: { interval: '5' } }, /interval/i],
    [{ watch: { interval: 2_147_484 } }, /interval/i],
  ]) {
    await assert.rejects(watchRooms({ file: await configFile(t, overrides) }), pattern);
  }
});

test('batch waits for its recordings and reports confirmed offline rooms even with watch enabled', async (t) => {
  const file = await configFile(t, {
    mode: 'hybrid',
    watch: { enabled: true },
    rooms: [{ url: '123', quality: 'hd' }, { url: '456' }],
    api: { cookies: 'key=value' },
  });
  t.mock.method(RoomWatcher.prototype, 'watch', () => {
    assert.fail('batch started polling');
  });
  t.mock.method(DouyinApi.prototype, 'getStreamUrl', async (room, quality) => {
    if (room === '456') {
      return { isLive: false };
    }
    assert.equal(room, '123');
    assert.equal(quality, 'hd');
    return {
      isLive: true,
      recordUrl: 'https://example.invalid/live.flv',
      flvUrl: 'https://example.invalid/live.flv',
    };
  });
  t.mock.method(StreamDetector.prototype, 'validateUrl', async () => {});
  const recordingStarted = deferred();
  const recordingFinished = deferred();
  t.mock.method(FlvRecorder.prototype, 'record', async (_url, filename, options) => {
    assert.equal(options.cookies, 'key=value');
    recordingStarted.resolve();
    await recordingFinished.promise;
    const output = join(dirname(file), filename);
    await writeFile(output, 'recorded stream');
    return output;
  });

  const initialSignalListeners = process.listenerCount('SIGINT');
  let settled = false;
  const batch = recordWithConfig({ file }).finally(() => {
    settled = true;
  });
  await Promise.race([batch, recordingStarted.promise]);
  await setImmediate();
  assert.equal(settled, false);
  recordingFinished.resolve();
  assert.deepEqual(await batch, { completed: 1, offline: 1, failed: 0, stopped: 0 });
  assert.equal(process.listenerCount('SIGINT'), initialSignalListeners);
});

test('an interrupted batch prevents queued rooms from starting', async (t) => {
  const rooms = Array.from({ length: DEFAULT_MAX_CONCURRENT_TASKS + 2 }, (_, i) => ({
    url: String(100 + i),
  }));
  const file = await configFile(t, { rooms });
  const started = deferred();
  const detection = deferred();
  const calls = [];
  t.mock.method(StreamDetector.prototype, 'detectStream', async (roomId) => {
    calls.push(roomId);
    if (calls.length === DEFAULT_MAX_CONCURRENT_TASKS) started.resolve();
    return detection.promise;
  });

  const batch = recordWithConfig({ file });
  await Promise.race([batch, started.promise]);
  process.emit('SIGINT');
  detection.resolve({ mode: 'api', recordUrl: 'https://example.invalid/live.flv' });
  assert.deepEqual(await batch, { completed: 0, offline: 0, failed: 0, stopped: rooms.length });
  assert.equal(calls.length, DEFAULT_MAX_CONCURRENT_TASKS);
});

test('batch finishes a configured retry before reporting another room failure', async (t) => {
  const file = await configFile(t, {
    recording: { reconnect: true, maxRetries: 1, retryDelay: 0 },
    rooms: [{ url: '123' }, { url: '456' }],
  });
  t.mock.method(StreamDetector.prototype, 'detectStream', async (roomId) => {
    if (roomId === '456') throw new Error('room lookup failed');
    return {
      mode: 'api',
      roomId,
      anchorName: 'host',
      title: 'title',
      quality: 'origin',
      recordUrl: 'https://example.invalid/live.flv',
    };
  });
  const outputs = [];
  t.mock.method(FlvRecorder.prototype, 'record', async (_url, filename) => {
    const output = join(dirname(file), filename);
    outputs.push(output);
    await writeFile(output, 'recorded stream');
    if (outputs.length === 1) throw new Error('stream interrupted');
    return output;
  });

  await assert.rejects(recordWithConfig({ file }), /failed for 1 room/);
  assert.equal(outputs.length, 2);
  assert.notEqual(outputs[0], outputs[1]);
  await Promise.all(outputs.map((output) => access(output)));
  await access(outputs[1] + '.json');
});

test('watch waits between complete polls and skips remaining rooms after stop', async (t) => {
  const timers = new Set();
  t.mock.method(globalThis, 'setTimeout', (callback, interval) => {
    assert.equal(interval, 1000);
    timers.add(callback);
    return callback;
  });
  t.mock.method(globalThis, 'clearTimeout', (callback) => timers.delete(callback));
  const pending = deferred();
  const calls = [];
  t.mock.method(DouyinApi.prototype, 'getRoomInfo', async (roomId) => {
    calls.push(roomId);
    if (calls.length === 3) {
      await pending.promise;
    }
    return { roomId, status: 4, anchorName: '', title: '', roomData: {} };
  });

  const watcher = new RoomWatcher({ interval: 1000 });
  t.after(() => {
    watcher.stop();
    pending.resolve();
  });
  await watcher.watch(['123', '456']);
  assert.deepEqual(calls, ['123', '456']);
  assert.equal(timers.size, 1);
  const [poll] = timers;
  timers.delete(poll);
  poll();
  assert.deepEqual(calls, ['123', '456', '123']);
  assert.equal(timers.size, 0);
  watcher.stop();
  pending.resolve();
  await watcher.waitForPoll();
  assert.deepEqual(calls, ['123', '456', '123']);
  assert.equal(timers.size, 0);
});

test('watch handles SIGTERM during its first poll without starting recordings', async (t) => {
  const file = await configFile(t, { rooms: [{ url: '123' }, { url: '456' }] });
  const firstCheck = deferred();
  const result = deferred();
  const checkRoom = t.mock.method(DouyinApi.prototype, 'getRoomInfo', async (roomId) => {
    firstCheck.resolve(roomId);
    return result.promise;
  });
  const detect = t.mock.method(StreamDetector.prototype, 'detectStream', async () => {
    assert.fail('recording started after watch stopped');
  });

  const initialSignalListeners = process.listenerCount('SIGTERM');
  const watching = watchRooms({ file });
  assert.equal(await Promise.race([watching, firstCheck.promise]), '123');
  process.emit('SIGTERM');
  result.resolve({ roomId: '123', status: 2, anchorName: 'host', title: 'title', roomData: {} });
  await watching;
  assert.equal(checkRoom.mock.callCount(), 1);
  assert.equal(detect.mock.callCount(), 0);
  assert.equal(process.listenerCount('SIGTERM'), initialSignalListeners);
});
