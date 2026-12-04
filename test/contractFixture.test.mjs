import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { MEDIA_CDN_URL, parseVideoDetails } from '../dist/download/douyinVideoDetails.js';
import { selectTracks } from '../dist/download/quality.js';
import { checkCdnPattern, checkContractFixture } from '../dist/cli/handlers/doctorHandler.js';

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

test('doctor warns instead of failing when the fixture is missing', async () => {
  const missing = await checkContractFixture('test/fixtures/__missing__.json');
  assert.equal(missing.status, 'warn');
  assert.match(missing.detail, /fixture:record/);
});
