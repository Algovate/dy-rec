import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import axios from 'axios';
import puppeteer from 'puppeteer';
import { DouyinApi } from '../dist/api/douyinApi.js';
import { recordSingleRoom } from '../dist/cli/handlers/recordHandler.js';
import { recordWithConfig, watchRooms } from '../dist/cli/handlers/configHandler.js';
import { ConfigManager } from '../dist/config/configManager.js';
import { DEFAULT_MAX_CONCURRENT_TASKS } from '../dist/constants.js';
import { BrowserController } from '../dist/core/browser.js';
import { RoomOfflineError, StreamDetector } from '../dist/core/streamDetector.js';
import { RoomWatcher } from '../dist/monitor/roomWatcher.js';
import { StreamCollector } from '../dist/core/streamCollector.js';
import { FlvRecorder } from '../dist/recorders/flvRecorder.js';

function deferred() {
  let resolve;
  const promise = new Promise((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

async function configFile(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dy-capture-config-'));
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
    [{ recording: { maxRetries: 'invalid' } }, /maxRetries/i],
    [{ recording: { retryDelay: 2_147_483_648 } }, /retryDelay/i],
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

test('batch defaults to fMP4 and reconnects when the config omits both settings', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dy-capture-defaults-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = await configFile(t, { output: { dir }, recording: { retryDelay: 0 } });
  t.mock.method(StreamDetector.prototype, 'detectStream', async () => ({
    mode: 'api', roomId: '123', anchorName: 'host', title: 'title',
    quality: 'origin', recordUrl: 'https://example.invalid/live.flv',
  }));
  const formats = [];
  const log = t.mock.method(console, 'log', () => {});
  t.mock.method(FlvRecorder.prototype, 'record', async (_url, filename, { format }) => {
    const output = join(dir, filename);
    const logText = log.mock.calls.map(({ arguments: args }) => args.join(' ')).join('\n');
    assert.ok(logText.includes(`[Recording] 房间 123 正在启动录制: ${output}`), logText);
    formats.push(format);
    if (formats.length === 1) throw new Error('stream interrupted');
    await writeFile(output, 'recorded stream');
    return output;
  });

  const result = await recordWithConfig({ file });
  assert.equal(result.completed, 1);
  assert.deepEqual(formats, ['fmp4', 'fmp4']);
});

test('stream detection reports a protocol once while retaining every signed URL', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const url = 'https://example.invalid/live.flv?sign=secret#private';
  const secondUrl = 'https://example.invalid/live.flv?sign=second-secret';
  const detected = t.mock.fn();
  const collector = new StreamCollector(detected);
  collector.addFromResponse(url, 'video/x-flv');
  collector.addFromResponse(secondUrl, 'video/x-flv');

  assert.deepEqual(collector.getFlvUrls(), [url, secondUrl]);
  assert.equal(detected.mock.callCount(), 2);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(log.mock.calls[0].arguments.join(' '), /secret|private/);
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

test('watch sends the Cookie from a file with room status requests', async (t) => {
  const file = await configFile(t, { api: { cookies: 'session=config', proxy: null } });
  const cookiesFile = join(dirname(file), 'cookie.txt');
  await writeFile(cookiesFile, 'session=file\n');
  const request = deferred();
  t.mock.method(axios, 'get', async (_url, options) => {
    request.resolve(options.headers.Cookie);
    return { status: 200, data: { data: { data: [{ status: 4 }] } } };
  });

  const watching = watchRooms({ file, cookiesFile });
  try {
    assert.equal(await Promise.race([watching, request.promise]), 'session=file');
  } finally {
    process.emit('SIGTERM');
    await watching;
  }
});

test('watch recovers a failed recording while the same room stays live', async (t) => {
  const file = await configFile(t, {
    recording: { quality: 'origin', reconnect: false, retryDelay: 1000 },
  });
  let pendingPoll = deferred();
  let poll;
  let now = 10_000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback) => {
    poll = callback;
    pendingPoll.resolve();
    return callback;
  });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  t.mock.method(DouyinApi.prototype, 'getRoomInfo', async () => ({
    roomId: '123', status: 2, anchorName: 'host', title: 'title', roomData: {},
  }));
  let attempts = 0;
  t.mock.method(StreamDetector.prototype, 'detectStream', async () => {
    if (++attempts === 1) throw new Error('temporary lookup failure');
    return {
      mode: 'api', roomId: '123', anchorName: 'host', title: 'title',
      quality: 'origin', recordUrl: 'https://example.invalid/live.flv',
    };
  });
  const recorded = deferred();
  t.mock.method(FlvRecorder.prototype, 'record', async (_url, filename) => {
    const output = join(dirname(file), filename);
    await writeFile(output, 'recorded stream');
    recorded.resolve(output);
    return output;
  });

  const watching = watchRooms({ file });
  try {
    await Promise.race([watching, pendingPoll.promise]);
    await setImmediate();
    pendingPoll = deferred();
    poll();
    await Promise.race([watching, pendingPoll.promise]);
    assert.equal(attempts, 1, 'watch must respect the cooldown');
    now += 1000;
    poll();
    const output = await Promise.race([watching, recorded.promise, sleep(300).then(() => null)]);
    assert.ok(output, 'watch should recover on the next live poll after cooldown');
    await access(output);
  } finally {
    process.emit('SIGTERM');
    await watching;
  }
});

test('watch falls back to browser recording until the API confirms the room is offline', async (t) => {
  const file = await configFile(t, { mode: 'hybrid' });
  let nextPoll = deferred();
  t.mock.method(globalThis, 'setTimeout', (callback) => {
    nextPoll.resolve(callback);
    return callback;
  });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  let polls = 0;
  t.mock.method(axios, 'get', async () => {
    const data = ++polls < 3 ? '' : { data: { data: [{ status: 4 }] } };
    return { status: 200, data };
  });
  const launch = t.mock.method(BrowserController.prototype, 'launch', async () => {});
  t.mock.method(BrowserController.prototype, 'navigateToLive', async () => {});
  t.mock.method(BrowserController.prototype, 'extractPageMetadata', async () => ({
    anchorName: 'host', title: 'title',
  }));
  t.mock.method(BrowserController.prototype, 'waitForStream', async () => [
    'https://example.invalid/live.flv',
  ]);
  t.mock.method(BrowserController.prototype, 'close', async () => {});
  const recorded = deferred();
  const stopped = deferred();
  const stop = t.mock.method(FlvRecorder.prototype, 'stop', async () => stopped.resolve());
  t.mock.method(FlvRecorder.prototype, 'record', async (url, filename) => {
    const output = join(dirname(file), filename);
    await writeFile(output, 'recorded stream');
    recorded.resolve(url);
    await stopped.promise;
    return output;
  });

  const watching = watchRooms({ file });
  try {
    const url = await Promise.race([watching, recorded.promise, sleep(500).then(() => null)]);
    assert.equal(url, 'https://example.invalid/live.flv');

    let poll = await nextPoll.promise;
    nextPoll = deferred();
    poll();
    poll = await nextPoll.promise;
    assert.equal(launch.mock.callCount(), 1, 'an unknown status must not start a second task');
    assert.equal(stop.mock.callCount(), 0, 'an unknown status must not stop the recording');

    nextPoll = deferred();
    poll();
    await nextPoll.promise;
    assert.equal(stop.mock.callCount(), 1, 'confirmed offline must stop the fallback recording');
  } finally {
    process.emit('SIGTERM');
    await watching;
  }
});

test('an unrecognized room status does not trigger confirmed-offline handling', async (t) => {
  let poll;
  t.mock.method(globalThis, 'setTimeout', (callback) => {
    poll = callback;
    return callback;
  });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  const ended = [];
  const statuses = [2, 0, 4];
  t.mock.method(DouyinApi.prototype, 'getRoomInfo', async () => ({
    roomId: '123', status: statuses.shift(), anchorName: 'host', title: 'title', roomData: {},
  }));
  const watcher = new RoomWatcher({ onLiveEnd: (roomId) => ended.push(roomId) });
  t.after(() => watcher.stop());
  await watcher.watch('123');
  poll();
  await watcher.waitForPoll();
  assert.deepEqual(ended, []);
  poll();
  await watcher.waitForPoll();
  assert.deepEqual(ended, ['123']);
});

test('batch reports recording failure when the room goes offline before recovery', async (t) => {
  const file = await configFile(t, {
    recording: { reconnect: true, maxRetries: 1, retryDelay: 0 },
  });
  let detections = 0;
  t.mock.method(StreamDetector.prototype, 'detectStream', async () => {
    if (++detections === 2) throw new RoomOfflineError('room went offline');
    return {
      mode: 'api', roomId: '123', anchorName: 'host', title: 'title',
      quality: 'origin', recordUrl: 'https://example.invalid/live.flv',
    };
  });
  let artifact;
  t.mock.method(FlvRecorder.prototype, 'record', async (_url, filename) => {
    artifact = join(dirname(file), filename);
    await writeFile(artifact, 'partial recording');
    throw new Error('recording interrupted');
  });

  await assert.rejects(recordWithConfig({ file }), /failed for 1 room/);
  await access(artifact);
});

test('batch rejects unknown room status instead of counting it as offline', async (t) => {
  const file = await configFile(t);
  t.mock.method(DouyinApi.prototype, 'getRoomInfo', async () => ({ status: 0 }));
  await assert.rejects(recordWithConfig({ file }), /failed for 1 room/);
});

test('hybrid uses browser detection when the API cannot classify the room status', async (t) => {
  t.mock.method(DouyinApi.prototype, 'getRoomInfo', async () => ({ status: 0 }));
  t.mock.method(BrowserController.prototype, 'launch', async () => {});
  t.mock.method(BrowserController.prototype, 'navigateToLive', async () => {});
  t.mock.method(BrowserController.prototype, 'extractPageMetadata', async () => ({
    anchorName: 'host', title: 'live',
  }));
  t.mock.method(BrowserController.prototype, 'waitForStream', async () => [
    'https://example.invalid/live.flv',
  ]);
  const stream = await new StreamDetector({ mode: 'hybrid' }).detectStream('123');
  assert.equal(stream.mode, 'browser');
  assert.equal(stream.recordUrl, 'https://example.invalid/live.flv');
});

test('batch rejects an unsupported output format before resolving the room', async (t) => {
  const file = await configFile(t, { output: { format: 'mov', segmentEnabled: true } });
  t.mock.method(DouyinApi.prototype, 'getRoomInfo', async () => ({ status: 4 }));
  await assert.rejects(recordWithConfig({ file }), /output\.format.*mov/i);
});

for (const command of ['watch', 'record']) {
  test(`${command} cancels the room API request on SIGTERM`, async (t) => {
    const file = await configFile(t);
    const started = deferred();
    const request = deferred();
    const launch = t.mock.method(BrowserController.prototype, 'launch', async () => {
      throw new Error('cancelled probe must not launch browser');
    });
    t.mock.method(axios, 'get', (_url, options) => {
      options.signal?.addEventListener('abort', () => request.resolve(null), { once: true });
      started.resolve();
      return request.promise.then(() => { throw new Error('request cancelled'); });
    });

    const running = command === 'watch' ? watchRooms({ file }) : recordSingleRoom({ roomIdOrUrl: '123' });
    try {
      await started.promise;
      process.emit('SIGTERM');
      const finished = await Promise.race([running.then(() => true), sleep(250, false)]);
      assert.equal(finished, true, 'command still awaited the pending API request');
      assert.equal(launch.mock.callCount(), 0);
    } finally {
      request.resolve(null);
      await running;
    }
  });
}

test('browser-mode stream detection applies the supplied Cookie before navigation', async (t) => {
  let cookieParams = [];
  t.mock.method(puppeteer, 'launch', async () => ({
    newPage: async () => ({
      setUserAgent: async () => {},
      setViewport: async () => {},
      on: () => {},
      setRequestInterception: async () => {},
      evaluateOnNewDocument: async () => {},
      setCookie: async (...cookies) => { cookieParams = cookies; },
    }),
    close: async () => {},
  }));
  t.mock.method(BrowserController.prototype, 'navigateToLive', async () => {
    assert.deepEqual(cookieParams, [
      { name: 'session', value: 'local-test', domain: '.douyin.com', path: '/' },
    ]);
  });
  t.mock.method(BrowserController.prototype, 'extractPageMetadata', async () => ({
    anchorName: 'host', title: 'live',
  }));
  t.mock.method(BrowserController.prototype, 'waitForStream', async () => [
    'https://example.invalid/live.flv',
  ]);
  const detector = new StreamDetector({ mode: 'browser', cookies: 'session=local-test' });
  assert.equal((await detector.detectStream('123')).mode, 'browser');
});

test('reports API access denial as an authentication failure', async (t) => {
  t.mock.method(axios, 'get', async (_url, options) => {
    const response = { status: 401, statusText: 'Unauthorized' };
    if (options.validateStatus?.(response.status)) return response;
    throw Object.assign(new Error('request not authorized'), { response });
  });
  await assert.rejects(new DouyinApi().getRoomInfo('123'), /API 请求被拒绝/);
});

test('distinguishes an empty live API response from an invalid JSON shape', async (t) => {
  t.mock.method(axios, 'get', async () => ({ status: 200, data: '' }));
  await assert.rejects(new DouyinApi().getRoomInfo('123'), /HTTP 200.*空响应/);
});

test('stopping a browser probe closes its active navigation', async (t) => {
  const started = deferred();
  const navigation = deferred();
  const closed = deferred();
  const close = t.mock.fn(async () => {
    navigation.resolve(null);
    closed.resolve();
  });
  const launch = t.mock.method(puppeteer, 'launch', async () => ({
    newPage: async () => ({
      setUserAgent: async () => {},
      setViewport: async () => {},
      on: () => {},
      setRequestInterception: async () => {},
      evaluateOnNewDocument: async () => {},
      goto: () => {
        started.resolve();
        return navigation.promise;
      },
    }),
    close,
  }));

  const controller = new AbortController();
  const detecting = new StreamDetector({ mode: 'browser' }).detectStream('123', controller.signal);
  try {
    await started.promise;
    controller.abort();
    await assert.rejects(detecting, { name: 'AbortError' });
    await closed.promise;
    assert.equal(close.mock.callCount(), 1);
    assert.equal(launch.mock.calls[0].arguments[0].handleSIGINT, false);
    assert.equal(launch.mock.calls[0].arguments[0].handleSIGTERM, false);
  } finally {
    navigation.resolve(null);
    await detecting.catch(() => {});
  }
});

test('a null API proxy opts out of environment proxies', async (t) => {
  t.mock.method(axios, 'get', async (_url, options) => {
    if (options.proxy !== false) throw new Error('unreachable environment proxy');
    return {
      status: 200,
      data: { data: { data: [{ status: 4 }] } },
    };
  });
  const result = await new DouyinApi({ proxy: null }).getRoomInfo('123');
  assert.equal(result.status, 4);
});
