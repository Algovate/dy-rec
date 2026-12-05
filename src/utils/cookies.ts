/**
 * Cookie header 解析
 *
 * 抖音的 Cookie 以 `name=value; name2=value2` 形式传递，
 * 下载链路需要把它转成 Puppeteer 的 CookieParam。
 */

export interface CookiePair {
  name: string;
  value: string;
}

/**
 * 解析 Cookie header，跳过空段与无值段，保留 value 中的 `=`
 */
export function parseCookieHeader(header: string): CookiePair[] {
  const pairs: CookiePair[] = [];
  for (const segment of header.split(';')) {
    const entry = segment.trim();
    if (!entry) continue;

    const separator = entry.indexOf('=');
    if (separator <= 0) continue;

    const name = entry.slice(0, separator).trim();
    if (!name) continue;

    const value = entry.slice(separator + 1).trim();
    pairs.push({ name, value });
  }
  return pairs;
}

export function douyinPageCookies(header?: string) {
  return header
    ? parseCookieHeader(header).map(({ name, value }) => ({
        name,
        value,
        domain: '.douyin.com',
        path: '/',
      }))
    : [];
}
