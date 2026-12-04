import type { Quality } from '../constants.js';
import type { VideoTrack } from './douyinVideoDetails.js';

/**
 * 档位对应的分辨率上限。`origin` 取最高，`ld` 取最低，不做上限约束；
 * `uhd` 特殊处理为「分辨率不低于 1080」优先。
 */
const RESOLUTION_CAP: Partial<Record<Quality, number>> = {
  uhd: 1080,
  hd: 720,
  sd: 480,
};

function descending(tracks: VideoTrack[]): VideoTrack[] {
  return [...tracks].sort((a, b) => (b.resolution ?? -1) - (a.resolution ?? -1));
}

function ascending(tracks: VideoTrack[]): VideoTrack[] {
  // 未知分辨率（Infinity）排在最后，避免 `ld` 选中无法判断的流
  return [...tracks].sort((a, b) => (a.resolution ?? Infinity) - (b.resolution ?? Infinity));
}

/**
 * 纯函数：按请求档位给出候选顺序，供 `resolveMediaSources` 逐条探测。
 *
 * - `origin`：分辨率降序（默认，取最高档）
 * - `uhd`：优先分辨率 ≥1080 的档，其余作为回退
 * - `hd` / `sd`：优先分辨率 ≤ 上限的档（降序），超出上限的作为回退
 * - `ld`：分辨率升序（取最低档）
 *
 * 回退策略保证「尽力而为」：`hd`/`sd` 在没有满足上限的档时退到最低可用档，
 * `uhd` 在没有 1080 以上档时退到最高可用档，都不直接失败。
 */
export function selectTracks(tracks: VideoTrack[], quality: Quality = 'origin'): VideoTrack[] {
  if (!tracks.length) return [];

  const sorted = descending(tracks);
  if (quality === 'origin') return sorted;
  if (quality === 'ld') return ascending(tracks);

  const cap = RESOLUTION_CAP[quality];
  if (cap === undefined) return sorted;

  if (quality === 'uhd') {
    const meets = sorted.filter(
      (track) => track.resolution !== undefined && track.resolution >= cap
    );
    if (meets.length) {
      const rest = sorted.filter((track) => !meets.includes(track));
      return [...meets, ...rest];
    }
    return sorted;
  }

  const within = sorted.filter(
    (track) => track.resolution !== undefined && track.resolution <= cap
  );
  if (!within.length) return ascending(tracks);

  const above = sorted.filter((track) => track.resolution !== undefined && track.resolution > cap);
  const unknown = sorted.filter((track) => track.resolution === undefined);
  return [...within, ...above, ...unknown];
}
