import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveMediaSources } from '../dist/download/douyinMedia.js';

import { withRetry } from '../dist/download/retry.js';

const probeFrom = (probes) => async (url) => {
  const probe = probes[url];
  if (!probe) throw new Error('unreachable media');
  return { url, duration: 0, hasVideo: false, hasAudio: false, ...probe };
};

const available = () => Promise.resolve(true);
const unavailable = () => Promise.resolve(false);

test('skips candidates whose duration does not match the item', async () => {
  const details = {
    videoId: '1',
    duration: 2,
    tracks: [
      { url: 'hd', resolution: 1080 },
      { url: 'sd', resolution: 720 },
    ],
    audioUrls: [],
    hasSeparateAudio: false,
  };
  const media = await resolveMediaSources(details, 'test', 5000, {
    probeAvailable: available,
    probe: probeFrom({
      hd: { duration: 3, hasVideo: true },
      sd: { duration: 2, hasVideo: true, hasAudio: true },
    }),
  });

  assert.deepEqual(media, { videoUrl: 'sd', verified: true, expectedTracks: { hasAudio: true, duration: 2 } });
});

test('pairs a video-only track with an audio track of the same duration', async () => {
  const details = {
    videoId: '1',
    duration: 2,
    tracks: [{ url: 'video' }],
    audioUrls: ['audio', 'wrong-audio'],
    hasSeparateAudio: true,
  };
  const media = await resolveMediaSources(details, 'test', 5000, {
    probeAvailable: available,
    probe: probeFrom({
      video: { duration: 2, hasVideo: true },
      audio: { duration: 2, hasAudio: true },
      'wrong-audio': { duration: 4, hasAudio: true },
    }),
  });

  assert.deepEqual(media, { videoUrl: 'video', audioUrl: 'audio', verified: true, expectedTracks: { hasAudio: true, duration: 2 } });
});

test('without probe support, split-audio videos fail and plain videos are unverified', async () => {
  const plain = {
    videoId: '1',
    duration: 2,
    tracks: [{ url: 'video' }],
    audioUrls: [],
    hasSeparateAudio: false,
  };
  assert.deepEqual(
    await resolveMediaSources(plain, 'test', 5000, { probeAvailable: unavailable }),
    { videoUrl: 'video', verified: false }
  );

  await assert.rejects(
    resolveMediaSources(
      { ...plain, audioUrls: ['audio'], hasSeparateAudio: true },
      'test',
      5000,
      { probeAvailable: unavailable }
    ),
    /FFmpeg/
  );
});

test('reports unreadable media when every probe fails', async () => {
  const details = {
    videoId: '1',
    duration: 2,
    tracks: [{ url: 'broken' }],
    audioUrls: [],
    hasSeparateAudio: false,
  };
  await assert.rejects(
    resolveMediaSources(details, 'test', 5000, {
      probeAvailable: available,
      probe: probeFrom({}),
    }),
    /读取抖音媒体流失败/
  );
});

test('stops capture retries when probing establishes contract drift', async () => {
  const video = { url: 'video', duration: 2, hasVideo: true };
  const audio = { url: 'audio', duration: 4, hasAudio: true };

  for (const details of [
    { duration: 3, audioUrls: [], hasSeparateAudio: false },
    { duration: 2, audioUrls: ['audio'], hasSeparateAudio: true },
  ]) {
    let attempts = 0;
    const capture = () => {
      attempts += 1;
      return resolveMediaSources(
        { ...details, videoId: '1', tracks: [{ url: 'video' }] },
        'test',
        5000,
        { probeAvailable: available, probe: probeFrom({ video, audio }) }
      );
    };
    await assert.rejects(
      withRetry(capture, { attempts: 2, phase: 'capture', sleep: async () => {} }),
      { code: 'CONTRACT_DRIFT' }
    );
    assert.equal(attempts, 1);
  }
});
