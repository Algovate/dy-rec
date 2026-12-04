import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectTracks } from '../dist/download/quality.js';

const tracks = [
  { url: 'low', resolution: 360 },
  { url: 'sd', resolution: 480 },
  { url: 'hd', resolution: 720 },
  { url: 'uhd', resolution: 1080 },
  { url: 'unknown' },
];

const urls = (quality) => selectTracks(tracks, quality).map((track) => track.url);

test('origin prefers the highest resolution and keeps unknown tracks last', () => {
  assert.deepEqual(urls('origin'), ['uhd', 'hd', 'sd', 'low', 'unknown']);
});

test('hd and sd cap the resolution instead of flooring it', () => {
  assert.deepEqual(urls('hd'), ['hd', 'sd', 'low', 'uhd', 'unknown']);
  assert.deepEqual(urls('sd'), ['sd', 'low', 'uhd', 'hd', 'unknown']);
});

test('uhd promotes 1080 and above, falling back to the highest available', () => {
  assert.deepEqual(urls('uhd'), ['uhd', 'hd', 'sd', 'low', 'unknown']);
  assert.deepEqual(selectTracks([{ url: 'only', resolution: 720 }], 'uhd'), [
    { url: 'only', resolution: 720 },
  ]);
});

test('ld prefers the lowest resolution', () => {
  assert.deepEqual(urls('ld'), ['low', 'sd', 'hd', 'uhd', 'unknown']);
});

test('falls back to the lowest available when no track meets the cap', () => {
  const highOnly = [
    { url: 'uhd', resolution: 1080 },
    { url: 'hd', resolution: 720 },
  ];
  assert.deepEqual(urls('sd'), ['sd', 'low', 'uhd', 'hd', 'unknown']);
  assert.deepEqual(
    selectTracks(highOnly, 'sd').map((track) => track.url),
    ['hd', 'uhd']
  );
  assert.deepEqual(selectTracks([], 'origin'), []);
});
