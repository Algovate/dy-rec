import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveCookieHeader } from '../dist/cli/cookies.js';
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

test('uses the dy-capture Cookie environment variable and ignores the old name', async (t) => {
  for (const name of ['DY_CAPTURE_COOKIES', 'DY_REC_COOKIES']) {
    const original = process.env[name];
    t.after(() => {
      if (original === undefined) delete process.env[name];
      else process.env[name] = original;
    });
  }

  process.env.DY_CAPTURE_COOKIES = ' test=new ';
  process.env.DY_REC_COOKIES = 'test=old';
  assert.equal(await resolveCookieHeader({}), 'test=new');
  assert.equal(await resolveCookieHeader({ cookies: 'test=explicit' }), 'test=explicit');
  delete process.env.DY_CAPTURE_COOKIES;
  assert.equal(await resolveCookieHeader({}), undefined);
});
