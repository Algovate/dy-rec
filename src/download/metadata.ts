import type { Page } from 'puppeteer';
import { Logger } from '../utils/logger.js';
import { getErrorMessage } from '../utils/errors.js';

export interface VideoMetadata {
  anchorName: string;
  title: string;
  description?: string;
  publishTime?: string;
  publishTimestamp?: number;
  publishTimeISO?: string;
  stats?: {
    likes?: string;
    comments?: string;
    shares?: string;
    views?: string;
  };
}

/**
 * 从视频详情页提取元数据；任何失败都只降级为 undefined，不影响下载。
 */
export async function extractVideoMetadata(page: Page): Promise<VideoMetadata | undefined> {
  try {
    const metadata = await page.evaluate(() => {
      const result: {
        anchorName: string;
        title: string;
        description?: string;
        publishTime?: string;
        publishTimestamp?: number;
        publishTimeISO?: string;
        stats?: {
          likes?: string;
          comments?: string;
          shares?: string;
          views?: string;
        };
      } = {
        anchorName: '',
        title: '',
      };

      // 提取视频标题 - 优先从h1获取，清理格式
      const h1 = document.querySelector('h1');
      if (h1) {
        result.title = h1.textContent?.trim() || '';
        // 清理标题：移除"第X集 |"前缀，只保留标题主体
        result.title = result.title.replace(/^第\d+集\s*\|\s*/, '');
        // 移除末尾的描述性文字
        if (result.title.includes('金融投资本质上')) {
          result.title = result.title.split('金融投资本质上')[0].trim();
        }
        // 限制长度
        if (result.title.length > 200) {
          result.title = result.title.substring(0, 200);
        }
      }

      // 如果没有找到或太长，尝试meta标签
      if (!result.title || result.title.length === 0) {
        const metaTitle = document.querySelector('meta[property="og:title"]');
        if (metaTitle) {
          result.title = metaTitle.getAttribute('content') || '';
        }
      }

      // 提取作者名称 - 从用户链接中提取
      const userLinks = Array.from(document.querySelectorAll('a[href*="/user/"]'));
      for (const link of userLinks) {
        const href = link.getAttribute('href');
        const text = link.textContent?.trim();
        // 确保是有效的用户链接
        if (
          href &&
          text &&
          href.includes('/user/') &&
          !href.includes('self') &&
          !href.includes('search') &&
          text.length > 0 &&
          text.length < 50
        ) {
          // 检查是否在视频详情区域
          const videoDetailSection = link.closest(
            '[class*="video-detail"], [class*="author"], [class*="user"]'
          );
          if (videoDetailSection || link.textContent === text) {
            result.anchorName = text;
            break;
          }
        }
      }

      // 如果还没找到，尝试从页面数据结构中提取
      if (!result.anchorName) {
        try {
          const scripts = Array.from(document.querySelectorAll('script'));
          for (const script of scripts) {
            if (script.textContent && script.textContent.includes('nickname')) {
              const match = script.textContent.match(/"nickname":"([^"]+)"/);
              if (match && match[1]) {
                result.anchorName = match[1];
                break;
              }
            }
          }
        } catch {
          // Ignore
        }
      }

      // 提取发布时间
      const timeElements = Array.from(document.querySelectorAll('*'));
      for (const element of timeElements) {
        const text = element.textContent || '';
        if (text.includes('发布时间：')) {
          const timeMatch = text.match(/发布时间：\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/);
          if (timeMatch && timeMatch[1]) {
            result.publishTime = timeMatch[1];
            // 尝试转换为时间戳
            try {
              const date = new Date(timeMatch[1].replace(' ', 'T'));
              if (!isNaN(date.getTime())) {
                result.publishTimestamp = date.getTime();
                result.publishTimeISO = date.toISOString();
              }
            } catch {
              // Ignore
            }
          }
        }
      }

      // 提取统计信息（点赞、评论、分享、观看数）
      // 这些信息通常在特定的元素中，需要根据实际DOM结构调整
      // 可以尝试查找包含数字和"万"、"K"等单位的文本
      // TODO: 实现统计信息提取逻辑

      return result;
    });

    // 如果提取到了基本信息，返回元数据
    if (metadata.title || metadata.anchorName) {
      return metadata;
    }

    return undefined;
  } catch (error) {
    Logger.verbose(`[VideoDownloader] 提取元数据失败: ${getErrorMessage(error)}`);
    return undefined;
  }
}
