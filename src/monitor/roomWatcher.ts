import { DouyinApi, DouyinApiOptions, RoomInfo } from '../api/douyinApi.js';
import chalk from 'chalk';
import { ROOM_STATUS_LIVE, ROOM_STATUS_OFFLINE, DEFAULT_WATCH_INTERVAL } from '../constants.js';
import { getErrorMessage } from '../utils/errors.js';

export interface RoomWatcherOptions {
  cookies?: string;
  proxy?: any;
  interval?: number;
  autoStart?: boolean;
  onLive?: (roomId: string, roomInfo: RoomInfo, started: boolean) => Promise<void> | void;
  onLiveEnd?: (roomId: string, recordingInfo: RecordingInfo) => Promise<void> | void;
  onOffline?: (roomId: string) => Promise<void> | void;
  onUnknown?: (roomId: string) => Promise<void> | void;
  isRecording?: (roomId: string) => boolean;
}

export interface RecordingInfo {
  startTime: number;
  anchorName: string;
  title: string;
  duration?: number;
}

export interface WatcherStatus {
  isWatching: boolean;
  interval: number;
  recordingRooms: Array<{
    roomId: string;
    startTime: number;
    anchorName: string;
    title: string;
    duration: number;
  }>;
}

/**
 * 直播间监控器
 * 定时检查直播状态，自动开始/停止录制
 */
export class RoomWatcher {
  private apiClient: DouyinApi;
  private interval: number;
  private autoStart: boolean;
  private onLive?: RoomWatcherOptions['onLive'];
  private onLiveEnd?: (roomId: string, recordingInfo: RecordingInfo) => Promise<void> | void;
  private onOffline?: RoomWatcherOptions['onOffline'];
  private onUnknown?: RoomWatcherOptions['onUnknown'];
  private recordingActive?: RoomWatcherOptions['isRecording'];
  private controller?: AbortController;
  private activePoll?: Promise<void>;
  private watchTimeout?: NodeJS.Timeout;
  private liveRooms = new Map<string, RecordingInfo>();

  constructor(options: RoomWatcherOptions = {}) {
    const apiOptions: DouyinApiOptions = {
      cookies: options.cookies,
      proxy: options.proxy,
    };
    this.apiClient = new DouyinApi(apiOptions);
    this.interval = options.interval ?? DEFAULT_WATCH_INTERVAL * 1000;
    if (
      !Number.isSafeInteger(this.interval) ||
      this.interval <= 0 ||
      this.interval > 2_147_483_647
    ) {
      throw new Error('Watch interval must be a positive integer within the Node.js timer range');
    }
    this.autoStart = options.autoStart !== false;
    this.onLive = options.onLive;
    this.onLiveEnd = options.onLiveEnd;
    this.onOffline = options.onOffline;
    this.onUnknown = options.onUnknown;
    this.recordingActive = options.isRecording;
  }

  async watch(roomIds: string | string[]): Promise<void> {
    if (this.controller) {
      console.log(chalk.yellow('[Room Watcher] 已经在监控中'));
      return;
    }

    const rooms = typeof roomIds === 'string' ? [roomIds] : [...roomIds];
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;

    console.log(
      chalk.blue(
        `[Room Watcher] 开始监控 ${rooms.length} 个直播间，检查间隔: ${this.interval / 1000} 秒`
      )
    );

    const poll = (): Promise<void> => {
      this.activePoll = this.checkRooms(rooms, signal).then(() => {
        if (!signal.aborted) {
          this.watchTimeout = setTimeout(() => {
            void poll();
          }, this.interval);
        }
      });
      return this.activePoll;
    };

    // A restarted watcher waits for the previous run's in-flight request to settle.
    await this.activePoll;
    if (!signal.aborted) {
      await poll();
    }
  }

  private async checkRooms(roomIds: string[], signal: AbortSignal): Promise<void> {
    for (const roomId of roomIds) {
      if (signal.aborted) return;
      try {
        const roomInfo = await this.apiClient
          .getRoomInfo(roomId, signal)
          .catch((error: unknown) => {
            if (!signal.aborted) {
              console.error(
                chalk.yellow(
                  `[Room Watcher] 无法确认房间 ${roomId} 的状态: ${getErrorMessage(error)}`
                )
              );
            }
          });
        if (signal.aborted) return;
        await this.updateRoom(roomId, roomInfo || undefined);
      } catch (error: unknown) {
        if (!signal.aborted) {
          console.error(
            chalk.red(`[Room Watcher] 检查房间 ${roomId} 失败: ${getErrorMessage(error)}`)
          );
        }
      }
    }
  }

  private async updateRoom(roomId: string, roomInfo?: RoomInfo): Promise<void> {
    const current = this.liveRooms.get(roomId);
    if (roomInfo?.status === ROOM_STATUS_LIVE) {
      if (!current) {
        console.log(chalk.green(`[Room Watcher] 房间 ${roomId} 开播了`));
        this.liveRooms.set(roomId, {
          startTime: Date.now(),
          anchorName: roomInfo.anchorName,
          title: roomInfo.title,
        });
      }
      if (this.autoStart) {
        await this.onLive?.(roomId, roomInfo, !current);
      }
    } else if (roomInfo?.status === ROOM_STATUS_OFFLINE) {
      if (current) {
        console.log(chalk.yellow(`[Room Watcher] 房间 ${roomId} 下播了`));
        this.liveRooms.delete(roomId);
      }
      if (this.autoStart) {
        if (current) {
          const duration = Math.floor((Date.now() - current.startTime) / 1000);
          await this.onLiveEnd?.(roomId, { ...current, duration });
        }
        await this.onOffline?.(roomId);
      }
    } else if (this.autoStart) {
      await this.onUnknown?.(roomId);
    }
  }

  stop(): void {
    if (!this.controller) return;

    this.controller.abort();
    this.controller = undefined;
    clearTimeout(this.watchTimeout);
    this.watchTimeout = undefined;
    this.liveRooms.clear();
    console.log(chalk.blue('[Room Watcher] 停止监控'));
  }

  async waitForPoll(): Promise<void> {
    await this.activePoll;
  }

  getStatus(): WatcherStatus {
    return {
      isWatching: this.controller !== undefined,
      interval: this.interval,
      recordingRooms: this.autoStart
        ? Array.from(this.liveRooms, ([roomId, info]) => ({
            roomId,
            ...info,
            duration: Math.floor((Date.now() - info.startTime) / 1000),
          })).filter(({ roomId }) => this.isRecording(roomId))
        : [],
    };
  }

  isRecording(roomId: string): boolean {
    return (
      this.autoStart && this.liveRooms.has(roomId) && (this.recordingActive?.(roomId) ?? false)
    );
  }
}
