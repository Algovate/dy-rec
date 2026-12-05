import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer';
import { test } from 'node:test';
import { MEDIA_CDN_URL, parseVideoDetails } from '../dist/download/douyinVideoDetails.js';
import { selectTracks } from '../dist/download/quality.js';
import { checkCdnPattern, checkChromium, checkContractFixture } from '../dist/cli/handlers/doctorHandler.js';

const FIXTURE = 'test/fixtures/aweme-detail.json';

test('the recorded fixture still matches the parser contract', async () => {
  const payload = JSON.parse(await readFile(FIXTURE, 'utf8'));
  const videoId = payload.aweme_detail.aweme_id;
  const details = parseVideoDetails(payload, videoId);

  assert.ok(details, 'fixture 必须能被解析');
  assert.ok(details.tracks.length > 0, '必须解析出候选流');
  assert.ok(details.tracks.every((track) => MEDIA_CDN_URL.test(track.url)), '所有地址都应匹配 CDN');

  const resolutions = details.tracks.map((track) => track.resolution).filter(Boolean);
  assert.ok(resolutions.includes(720), 'fixture 应包含 720 档');
  assert.ok(resolutions.includes(540), 'fixture 应包含 540 档');
  assert.equal(typeof details.duration, 'number');
  assert.equal(details.hasSeparateAudio, false);

  const best = selectTracks(details.tracks, 'origin')[0];
  assert.equal(best.resolution, 720, '默认应选中最高分辨率');
});

test('doctor reports the fixture and CDN pattern as healthy', async () => {
  assert.equal(checkCdnPattern().status, 'ok');

  const fixture = await checkContractFixture(FIXTURE);
  assert.equal(fixture.status, 'ok');
  assert.match(fixture.detail, /条候选流/);
});

test('doctor fails when an explicitly selected fixture is missing', async () => {
  const missing = await checkContractFixture('test/fixtures/__missing__.json');
  assert.equal(missing.status, 'fail');
  assert.match(missing.detail, /fixture:record/);
});

test('doctor does not pass a browser that cannot launch', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dy-capture-doctor-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, 'chrome');
  await writeFile(executable, '');
  t.mock.method(puppeteer, 'executablePath', () => executable);
  t.mock.method(puppeteer, 'launch', async () => { throw new Error('cannot launch'); });

  const result = await checkChromium();
  assert.equal(result.status, 'fail');
  assert.match(result.detail, /cannot launch/);
});

test('records a fixture without raw source or media URL secrets', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dy-capture-fixture-'));
  const output = join(directory, 'detail.json');
  const argv = process.argv;
  process.argv = [
    ...argv.slice(0, 2),
    'https://v.douyin.com/source-secret/?token=secret#private',
    output,
  ];
  t.after(() => {
    process.argv = argv;
    return rm(directory, { recursive: true, force: true });
  });

  const urlList = [
    'https://v26-web.douyinvod.com/video/secret?token=secret',
    'http://cdn.example.com/secret?token=secret',
    'relative/secret?token=secret',
    { url: 'https://example.com/secret' },
  ];
  const response = {
    ok: () => true,
    url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/',
    json: async () => ({
      aweme_detail: {
        video: {
          play_addr: { url_list: urlList },
          play_addr_h264: { url_list: { 'secret-key': 'https://v11-weba.douyinvod.com/audio/secret' } },
        },
      },
    }),
  };
  t.mock.method(puppeteer, 'launch', async () => ({
    close: async () => {},
    newPage: async () => ({
      setUserAgent: async () => {},
      goto: async () => {},
      waitForResponse: async (matches) => {
        assert.ok(matches(response));
        return response;
      },
    }),
  }));

  await import('../scripts/record-detail-fixture.mjs');
  const raw = await readFile(output, 'utf8');
  assert.doesNotMatch(raw, /secret|private|cdn\.example\.com/);
  const video = JSON.parse(raw).aweme_detail.video;
  assert.deepEqual(video.play_addr.url_list, [
    'https://v26-web.douyinvod.com/video/placeholder-1',
    'https://example.invalid/asset/2',
    'https://example.invalid/asset/3',
    'https://example.invalid/asset/4',
  ]);
  assert.deepEqual(video.play_addr_h264.url_list, {
    0: 'https://v11-weba.douyinvod.com/audio/placeholder-5',
  });
});
