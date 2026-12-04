import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRetryableCapture, isRetryableTransfer, withRetry } from '../dist/download/retry.js';
import { AppError } from '../dist/utils/errors.js';

test('withRetry rethrows deterministic failures without sleeping', async () => {
  let attempts = 0;
  const sleeps = [];

  await assert.rejects(
    withRetry(
      async () => {
        attempts += 1;
        throw new AppError('链接无法解析', 'INVALID_INPUT');
      },
      {
        attempts: 3,
        phase: 'capture',
        sleep: async (milliseconds) => {
          sleeps.push(milliseconds);
        },
      }
    ),
    /链接无法解析/
  );

  assert.equal(attempts, 1);
  assert.deepEqual(sleeps, []);
});

test('withRetry retries transient failures and returns the result', async () => {
  let attempts = 0;
  const sleeps = [];

  const result = await withRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('transient');
      return 'done';
    },
    {
      attempts: 2,
      phase: 'transfer',
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
      },
    }
  );

  assert.equal(result, 'done');
  assert.equal(attempts, 3);
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps.every((value) => value >= 0));
});

test('retry classification honours status codes and error codes', () => {
  assert.equal(isRetryableCapture(new AppError('x', 'CONTRACT_DRIFT')), false);
  assert.equal(isRetryableCapture(new AppError('x', 'MISSING_DEPENDENCY')), false);
  assert.equal(isRetryableCapture(new Error('network')), true);

  assert.equal(isRetryableTransfer(Object.assign(new Error('x'), { status: 403 })), false);
  assert.equal(isRetryableTransfer(Object.assign(new Error('x'), { status: 429 })), true);
  assert.equal(isRetryableTransfer(Object.assign(new Error('x'), { status: 503 })), true);
  assert.equal(isRetryableTransfer(new AppError('x', 'OUTPUT_EXISTS')), false);
  assert.equal(isRetryableTransfer(new Error('socket hang up')), true);
});
