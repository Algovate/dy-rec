import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCookieHeader } from '../dist/utils/cookies.js';

test('parses cookie pairs and skips empty or value-less segments', () => {
  assert.deepEqual(parseCookieHeader('ttwid=abc; passport_csrf_token=def; empty=; ; novalue'), [
    { name: 'ttwid', value: 'abc' },
    { name: 'passport_csrf_token', value: 'def' },
    { name: 'empty', value: '' },
  ]);
});

test('keeps equals signs inside cookie values', () => {
  assert.deepEqual(parseCookieHeader('sid=a=b=c'), [{ name: 'sid', value: 'a=b=c' }]);
  assert.deepEqual(parseCookieHeader('   '), []);
});
