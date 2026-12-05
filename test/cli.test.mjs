import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

function runCli(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 5000 });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

test('the npm package and CLI use dy-capture as their sole name', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, 'dy-capture');
  assert.deepEqual(Object.keys(pkg.bin), ['dy-capture']);
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.packages[''].name, pkg.name);
  assert.deepEqual(Object.keys(lock.packages[''].bin), ['dy-capture']);
  const help = runCli('--help');
  assert.equal(help.status, 0);
  assert.match(help.output, /^Usage: dy-capture\b/);
});

test('CLI version follows the package and the existing aliases resolve', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(runCli('--version'), { status: 0, output: version + '\n' });
  for (const [primary, ...aliases] of [
    ['record', 'r'],
    ['watch', 'w', 'monitor'],
    ['batch', 'b'],
    ['download', 'd', 'get'],
    ['doctor'],
  ]) {
    const help = runCli(primary, '--help');
    assert.equal(help.status, 0);
    for (const alias of aliases) assert.deepEqual(runCli(alias, '--help'), help);
  }
});

test('CLI with no arguments shows the top-level help', () => {
  const help = runCli('--help');
  assert.equal(help.status, 0);
  assert.deepEqual(runCli(), help);
});

test('download and its aliases show command help when invoked without arguments', () => {
  const help = runCli('download', '--help');
  assert.equal(help.status, 0);
  for (const command of ['download', 'd', 'get']) {
    assert.deepEqual(runCli(command), help);
  }
});

test('reports an unknown subcommand and resolves help for known aliases', () => {
  for (const args of [['watc'], ['help', 'watc']]) {
    const result = runCli(...args);
    assert.equal(result.status, 2);
    assert.match(result.output, /unknown command.*watc/i);
  }
  assert.deepEqual(runCli('help', 'w'), runCli('watch', '--help'));
});

test('rejects invalid enums, durations, intervals, and extra arguments before doing work', () => {
  const invalidCases = [
    [['record'], /missing required argument 'roomId'/],
    [['record', '123', '--mode', 'invalid'], /Allowed choices/],
    [['record', '123', '--quality', '720p'], /Allowed choices/],
    [['record', '123', '--format', 'mkv'], /Allowed choices/],
    [['123', '--duration', '0'], /Expected an integer/],
    [['record', '123', '--segment-duration', '1.5'], /Expected an integer/],
    [['watch', '--interval', '-1'], /Expected an integer/],
    [['batch', '--config', ''], /Expected a non-empty path/],
    [['d', '--quiet'], /未提供视频链接/],
    [['download', 'https://v.douyin.com/example/', '--timeout', '12abc'], /Expected an integer/],
    [['download', 'https://v.douyin.com/example/', '--concurrency', '0'], /Expected an integer/],
    [['download', 'https://v.douyin.com/example/', '--retries', '99'], /Expected an integer/],
    [['record', '123', 'extra'], /too many arguments/],
    [['record', 'https://example.invalid/123'], /房间 ID/],
    [['batch', 'extra'], /too many arguments/],
    [['record', '123', '--cookies', 'fake', '--cookies-file', 'fake.txt'], /cannot be used with/],
  ];

  for (const [args, message] of invalidCases) {
    const result = runCli(...args);
    // 参数错误统一为退出码 2
    assert.equal(result.status, 2, args.join(' '));
    assert.match(result.output, message, args.join(' '));
  }
});

test('a video link or share code at the default record entry points to download', () => {
  for (const input of [
    'w5NgQ7l8q8M',
    'https://v.douyin.com/w5NgQ7l8q8M/',
    'https://www.douyin.com/video/7643476113360014619',
  ]) {
    const result = runCli(input);
    assert.equal(result.status, 2);
    assert.match(result.output, /download </);
  }
});

test('unknown options do not echo inline Cookie values', () => {
  const result = runCli('batch', '--cookies=TEST_PLACEHOLDER');
  assert.equal(result.status, 2);
  assert.match(result.output, /--cookies=\[redacted\]/);
  assert.doesNotMatch(result.output, /TEST_PLACEHOLDER/);
});
