import puppeteer, { type Browser, type Page, type PuppeteerLaunchOptions } from 'puppeteer';
import { parseCookieHeader } from '../utils/cookies.js';

export interface BrowserSessionOptions {
  headless: boolean;
  userAgent: string;
  cookies?: string;
}

export interface BrowserSession {
  browser: Browser;
  page: Page;
}

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-accelerated-2d-canvas',
  '--no-first-run',
  '--no-zygote',
  '--disable-gpu',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-blink-features=AutomationControlled',
];

/**
 * 启动浏览器并准备一个已注入 UA / 视口 / Cookie 的页面。
 */
export async function openBrowserSession({
  headless,
  userAgent,
  cookies,
}: BrowserSessionOptions): Promise<BrowserSession> {
  const launchOptions: PuppeteerLaunchOptions = { headless, args: LAUNCH_ARGS };
  const browser = await puppeteer.launch(launchOptions);
  try {
    const page = await browser.newPage();

    await page.setUserAgent(userAgent);
    await page.setViewport({ width: 1920, height: 1080 });

    // 注入 Cookie（若提供），使受限/需登录的视频也能拿到 detail 响应
    if (cookies) {
      const cookieParams = parseCookieHeader(cookies).map((pair) => ({
        name: pair.name,
        value: pair.value,
        domain: '.douyin.com',
        path: '/',
      }));
      if (cookieParams.length) await page.setCookie(...cookieParams);
    }

    return { browser, page };
  } catch (error) {
    await closeBrowser(browser).catch(() => undefined);
    throw error;
  }
}

export async function closeBrowser(browser: Browser | null): Promise<void> {
  if (!browser) return;
  await browser.close();
}
