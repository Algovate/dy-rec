/**
 * CLI 层的 Cookie 来源解析
 *
 * `record` 与 `download` 共用同一套语义：
 * `--cookies-file` 优先，其次 `--cookies`，最后回退到 `DY_CAPTURE_COOKIES`。
 */
import { readFile } from 'node:fs/promises';

export interface CookieSource {
  cookies?: string;
  cookiesFile?: string;
}

export async function resolveCookieHeader(source: CookieSource): Promise<string | undefined> {
  const cookies = source.cookiesFile
    ? (await readFile(source.cookiesFile, 'utf8')).trim()
    : (source.cookies?.trim() ?? process.env.DY_CAPTURE_COOKIES?.trim());

  if (cookies && /[\r\n]/.test(cookies)) {
    throw new Error('Cookie header must be a single line.');
  }
  return cookies;
}
