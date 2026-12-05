import chalk from 'chalk';
import { once } from 'node:events';
import { ConfigManager, type RoomConfig } from '../../config/configManager.js';
import { TaskManager, type TaskOutcome } from '../../core/taskManager.js';
import { RoomWatcher } from '../../monitor/roomWatcher.js';
import { extractRoomId } from '../../utils/roomId.js';
import { resolveCookieHeader } from '../cookies.js';
import {
  DEFAULT_MAX_CONCURRENT_TASKS,
  DEFAULT_RECONNECT_RETRY_DELAY,
  DEFAULT_WATCH_INTERVAL,
  MAX_TIMER_SECONDS,
  VALID_QUALITIES,
} from '../../constants.js';

export interface ConfigOptions {
  file?: string;
}

export interface WatchOptions {
  file?: string;
  interval?: number;
  cookiesFile?: string;
}

type BatchSummary = Record<TaskOutcome, number>;

function getActiveRooms(configManager: ConfigManager): Map<string, RoomConfig> {
  const rooms = new Map<string, RoomConfig>();
  for (const room of configManager.getRooms()) {
    if (typeof room.url !== 'string') {
      throw new Error('Every enabled room must have a URL or numeric room ID');
    }

    const roomId = extractRoomId(room.url);
    if (rooms.has(roomId)) {
      throw new Error(`Duplicate enabled room ID: ${roomId}`);
    }
    if (room.quality !== undefined && !VALID_QUALITIES.includes(room.quality)) {
      throw new Error(`Invalid quality for room ${roomId}: ${room.quality}`);
    }
    rooms.set(roomId, room);
  }

  if (rooms.size === 0) {
    throw new Error('No enabled rooms found in configuration');
  }
  return rooms;
}

/**
 * Record each configured room once and wait for its result.
 */
export async function recordWithConfig(options: ConfigOptions): Promise<BatchSummary> {
  console.log(chalk.blue('\n=== Douyin Live Recorder (Batch Mode) ===\n'));

  const configManager = new ConfigManager(options.file);
  const config = await configManager.loadConfig();
  const rooms = getActiveRooms(configManager);
  console.log(chalk.cyan(`Loaded ${rooms.size} room(s) from config\n`));

  const taskManager = new TaskManager({ maxConcurrent: DEFAULT_MAX_CONCURRENT_TASKS });
  let stopRequested: Promise<void> | undefined;
  const handleInterrupt = () => {
    if (stopRequested) return;
    console.log(chalk.yellow('\n[Interrupt] Stopping all recordings...'));
    stopRequested = taskManager.stopAll();
  };

  const statusTimer = setInterval(() => {
    const tasks = taskManager.getAllStatus();
    if (tasks.length === 0) return;
    console.log(chalk.cyan(`\n[Status] Active tasks: ${tasks.length}`));
    for (const task of tasks) {
      const anchor = task.streamInfo?.anchorName;
      const duration = task.recorderStatus?.duration;
      console.log(
        `  ${task.roomId}${anchor ? ` (${anchor})` : ''}: ${task.status}, elapsed ${task.elapsed}s${duration && duration !== '00:00:00' ? `, FFmpeg ${duration}` : ''}`
      );
    }
  }, 10_000).unref();

  process.on('SIGINT', handleInterrupt);
  process.on('SIGTERM', handleInterrupt);
  try {
    const tasks = await Promise.all(
      Array.from(rooms, ([roomId, room]) =>
        taskManager.addTask(roomId, config, { quality: room.quality })
      )
    );
    const outcomes = await Promise.all(tasks.map(({ result }) => result));
    const summary: BatchSummary = { completed: 0, offline: 0, failed: 0, stopped: 0 };
    for (const outcome of outcomes) {
      summary[outcome]++;
    }
    console.log(
      chalk.cyan(
        `\n[Batch Summary] ${summary.completed} completed, ${summary.offline} offline, ${summary.failed} failed, ${summary.stopped} stopped`
      )
    );
    if (summary.failed > 0) {
      throw new Error(`Batch recording failed for ${summary.failed} room(s)`);
    }
    return summary;
  } finally {
    clearInterval(statusTimer);
    process.off('SIGINT', handleInterrupt);
    process.off('SIGTERM', handleInterrupt);
    await (stopRequested ?? taskManager.stopAll());
  }
}

/**
 * Watch configured rooms until interrupted.
 */
export async function watchRooms(options: WatchOptions): Promise<void> {
  console.log(chalk.blue('\n=== Douyin Live Recorder (Watch Mode) ===\n'));

  const configManager = new ConfigManager(options.file);
  const config = await configManager.loadConfig();
  const rooms = getActiveRooms(configManager);
  const seconds =
    options.interval ??
    (config.watch?.interval === undefined ? DEFAULT_WATCH_INTERVAL : config.watch.interval);
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > MAX_TIMER_SECONDS) {
    throw new Error(
      `Watch interval must be a whole number of seconds from 1 to ${MAX_TIMER_SECONDS}`
    );
  }

  if (options.cookiesFile) {
    const cookies = await resolveCookieHeader({ cookiesFile: options.cookiesFile });
    config.api = { ...config.api, cookies: cookies ?? '' };
  }

  console.log(chalk.cyan(`Watching ${rooms.size} room(s)\n`));

  const taskManager = new TaskManager({ maxConcurrent: DEFAULT_MAX_CONCURRENT_TASKS });
  const retryAfter = new Map<string, number>();
  const retryDelay = config.recording?.retryDelay ?? DEFAULT_RECONNECT_RETRY_DELAY;
  const enqueue = async (roomId: string, useBrowser = false) => {
    const room = rooms.get(roomId);
    if (!room || taskManager.hasTask(roomId) || Date.now() < (retryAfter.get(roomId) ?? 0)) return;

    if (useBrowser) {
      console.log(chalk.yellow(`[Watch] 房间 ${roomId} 状态未知，尝试浏览器探流`));
    }
    const taskConfig = useBrowser ? { ...config, mode: 'browser' as const } : config;
    const { result } = await taskManager.addTask(roomId, taskConfig, { quality: room.quality });
    void result.then((outcome) => {
      if (outcome !== 'stopped') retryAfter.set(roomId, Date.now() + retryDelay);
    });
  };
  const watcher = new RoomWatcher({
    interval: seconds * 1000,
    autoStart: config.watch?.autoStart !== false,
    cookies: config.api?.cookies,
    proxy: config.api?.proxy,
    isRecording: (roomId) =>
      taskManager.getTaskStatus(roomId)?.recorderStatus?.isRecording === true,
    onLive: async (roomId, roomInfo, started) => {
      if (started) {
        console.log(chalk.green(`\n[Live Start] Room ${roomId}: ${roomInfo.anchorName}`));
        console.log(chalk.green(`  Title: ${roomInfo.title}`));
      }
      await enqueue(roomId);
    },
    onUnknown: config.mode === 'api' ? undefined : (roomId) => enqueue(roomId, true),
    onLiveEnd: (roomId, recordingInfo) => {
      console.log(chalk.yellow(`\n[Live End] Room ${roomId}`));
      console.log(
        chalk.yellow(`  Live for ${Math.floor((recordingInfo.duration ?? 0) / 60)} minutes`)
      );
    },
    onOffline: async (roomId) => {
      await taskManager.stopTask(roomId);
      retryAfter.delete(roomId);
    },
  });

  const shutdown = new AbortController();
  const interrupted = once(shutdown.signal, 'abort');
  const handleInterrupt = () => {
    if (shutdown.signal.aborted) return;
    console.log(chalk.yellow('\n[Interrupt] Stopping...'));
    watcher.stop();
    shutdown.abort();
  };

  process.on('SIGINT', handleInterrupt);
  process.on('SIGTERM', handleInterrupt);
  try {
    await Promise.race([watcher.watch([...rooms.keys()]), interrupted]);
    await interrupted;
  } finally {
    watcher.stop();
    try {
      await Promise.all([watcher.waitForPoll(), taskManager.stopAll()]);
    } finally {
      process.off('SIGINT', handleInterrupt);
      process.off('SIGTERM', handleInterrupt);
    }
  }
}
