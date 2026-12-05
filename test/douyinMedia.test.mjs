import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { muxMedia, resolveMediaSources } from '../dist/download/douyinMedia.js';
import { parseVideoDetails, parseResolution } from '../dist/download/douyinVideoDetails.js';
import { resetBinaryCache } from '../dist/utils/binaries.js';

const run = promisify(execFile);
const cdn = 'https://v11-weba.douyinvod.com';

test('extracts media only from the requested Douyin item', () => {
  const response = {
    aweme_detail: {
      aweme_id: '123',
      video: {
        duration: 2000,
        play_addr_h264: { url_list: [cdn + '/video', 'https://www.douyin.com/play'] },
        bit_rate: [
          { gear_name: 'normal_720_0', play_addr: { url_list: [cdn + '/video-720'] } },
          { gear_name: 'adapt_540_1', play_addr: { url_list: [cdn + '/video-540'] } },
        ],
        bit_rate_audio: [{ audio_meta: { url_list: { main_url: cdn + '/audio' } } }],
      },
    },
  };
  assert.equal(parseVideoDetails(response, '456'), undefined);
  assert.deepEqual(parseVideoDetails(response, '123'), {
    videoId: '123',
    duration: 2,
    tracks: [
      { url: cdn + '/video-720', resolution: 720, gearName: 'normal_720_0' },
      { url: cdn + '/video-540', resolution: 540, gearName: 'adapt_540_1' },
      { url: cdn + '/video' },
    ],
    audioUrls: [cdn + '/audio'],
    hasSeparateAudio: true,
  });
});

test('parses resolution from gear names and ignores unparsable ones', () => {
  assert.equal(parseResolution('normal_1080_0'), 1080);
  assert.equal(parseResolution('adapt_540_1'), 540);
  assert.equal(parseResolution('origin'), undefined);
  assert.equal(parseResolution(undefined), undefined);
  assert.equal(parseResolution('gear_0_1'), undefined);
});

test('selects declared tracks and distinguishes media failures', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dy-capture-media-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const video = ['-f', 'lavfi', '-i', 'color=s=80x80:r=10'];
  const audio = ['-f', 'lavfi', '-i', 'sine=frequency=440'];
  const fixtures = new Map();
  for (const [name, args] of [
    ['video.mp4', [...video, '-t', '2']],
    ['audio.m4a', [...audio, '-t', '2']],
    ['short.m4a', [...audio, '-t', '0.4']],
    ['combined.mp4', [...video, ...audio, '-t', '2']],
  ]) {
    const path = join(dir, name);
    await run(ffmpeg, ['-v', 'error', ...args, path]);
    fixtures.set('/' + name, await readFile(path));
  }

  const redirectedCookies = [];
  const redirected = createServer((request, response) => {
    redirectedCookies.push(request.headers.cookie);
    response.end(fixtures.get('/combined.mp4'));
  });
  redirected.listen(0, '127.0.0.1');
  t.after(() => redirected.close());
  await once(redirected, 'listening');
  const server = createServer(async (request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, {
        Location: `http://127.0.0.1:${redirected.address().port}/combined.mp4`,
      }).end();
      return;
    }
    const fixture = fixtures.get(request.url);
    if (!fixture) {
      response.writeHead(404).end();
      return;
    }
    if (request.url === '/combined.mp4' && request.headers.cookie !== 'session=local-test') {
      response.writeHead(403).end();
      return;
    }
    if (request.url === '/audio.m4a') await delay(50);
    response.writeHead(200, { 'content-length': fixture.length }).end(fixture);
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = (name) => 'http://127.0.0.1:' + server.address().port + '/' + name;
  const videoUrl = url('video.mp4');
  const audioUrl = url('audio.m4a');
  const details = {
    videoId: '123',
    duration: 2,
    tracks: [{ url: videoUrl }],
    audioUrls: [],
    hasSeparateAudio: false,
  };
  const resolve = (changes, options) =>
    resolveMediaSources({ ...details, ...changes }, 'test', 5000, options);

  const combined = { tracks: [{ url: url('combined.mp4') }] };
  await assert.rejects(resolve(combined), /读取抖音媒体流失败/);
  assert.equal((await resolve(combined, { cookies: 'session=local-test' })).verified, true);
  const redirectedMedia = await resolve(
    { tracks: [{ url: url('redirect') }] },
    { cookies: 'session=local-test' }
  );
  assert.equal(redirectedMedia.verified, true);
  assert.deepEqual(redirectedCookies, [undefined]);

  assert.deepEqual(await resolve({}), { videoUrl, verified: true, expectedTracks: { hasAudio: false, duration: 2 } });
  assert.deepEqual(
    await resolve({
      audioUrls: [url('short.m4a'), audioUrl],
      hasSeparateAudio: true,
    }),
    { videoUrl, audioUrl, verified: true, expectedTracks: { hasAudio: true, duration: 2 } }
  );
  assert.deepEqual(await resolve({ tracks: [{ url: videoUrl }, { url: url('404') }] }), {
    videoUrl,
    verified: true,
    expectedTracks: { hasAudio: false, duration: 2 },
  });
  assert.deepEqual(
    await resolve({
      tracks: [{ url: videoUrl }, { url: url('combined.mp4') }],
      audioUrls: [url('404')],
      hasSeparateAudio: true,
    }, { cookies: 'session=local-test' }),
    { videoUrl: url('combined.mp4'), verified: true, expectedTracks: { hasAudio: true, duration: 2 } }
  );
  await assert.rejects(
    resolve({ audioUrls: [url('short.m4a')], hasSeparateAudio: true }),
    /时长匹配的音频流/
  );
  await assert.rejects(resolve({ tracks: [{ url: url('404') }] }), /读取抖音媒体流失败/);
  await assert.rejects(resolve({ duration: 9 }), /作品详情时长匹配/);

  await muxMedia(join(dir, 'video.mp4'), join(dir, 'audio.m4a'), join(dir, 'merged.mp4'));
  const { stdout } = await run(process.env.FFPROBE_PATH || 'ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type',
    '-of',
    'json',
    join(dir, 'merged.mp4'),
  ]);
  assert.deepEqual(
    JSON.parse(stdout).streams.map((stream) => stream.codec_type),
    ['video', 'audio']
  );
});

test('degrades gracefully when ffprobe is unavailable but tracks are not split', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dy-capture-no-ffprobe-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const media = 'http://127.0.0.1:1/video.mp4';
  const details = {
    videoId: '123',
    duration: 2,
    tracks: [{ url: media }],
    audioUrls: [],
    hasSeparateAudio: false,
  };

  const original = process.env.FFPROBE_PATH;
  process.env.FFPROBE_PATH = join(dir, 'missing-ffprobe');
  resetBinaryCache();
  try {
    // 无独立音轨：无需 FFmpeg，直接返回候选并标记未校验
    assert.deepEqual(await resolveMediaSources(details, 'test', 5000), {
      videoUrl: media,
      verified: false,
    });

    // 有独立音轨：必须明确报错，并给出 FFmpeg 安装指引
    await assert.rejects(
      resolveMediaSources(
        { ...details, audioUrls: [media], hasSeparateAudio: true },
        'test',
        5000
      ),
      /FFmpeg/
    );
  } finally {
    if (original === undefined) delete process.env.FFPROBE_PATH;
    else process.env.FFPROBE_PATH = original;
    resetBinaryCache();
  }
});
