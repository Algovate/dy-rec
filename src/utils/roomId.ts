/**
 * Room ID extraction utilities
 */

/**
 * Extract room ID from URL or return the ID if it's already a numeric ID
 */
export function extractRoomId(roomIdOrUrl: string): string {
  const input = roomIdOrUrl.trim();
  if (isValidRoomId(input)) {
    return input;
  }

  const match = /^(?:https?:\/\/)?live\.douyin\.com\/(\d+)\/?(?:[?#].*)?$/i.exec(input);
  if (match) {
    return match[1];
  }
  throw new Error(`无法从 URL 中提取房间 ID: ${roomIdOrUrl}`);
}

/**
 * Validate if a string is a valid room ID
 */
export function isValidRoomId(roomId: string): boolean {
  return /^\d+$/.test(roomId);
}
