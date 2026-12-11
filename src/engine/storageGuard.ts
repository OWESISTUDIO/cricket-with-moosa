/**
 * The storage guard's maths, kept pure: how fast a live recording eats the
 * phone, how long what is free will last, and when to warn. The numbers come
 * from the native recorder itself — LiveStudioView.prepareVideo prepares at
 * 4.5 Mbps for 1080p and 2.5 Mbps for 720p, and the phone writes ONE clean
 * recording at that rate. (Audio and container overhead add a little on top;
 * these figures are the honest planning numbers, ≈2.0 GB/h at 1080p.)
 */

export const STREAM_BITRATE_BPS: Record<720 | 1080, number> = { 1080: 4_500_000, 720: 2_500_000 };

/** Bytes one hour of the sole clean recording writes. */
export function recordingBytesPerHour(quality: 720 | 1080): number {
  return (STREAM_BITRATE_BPS[quality] * 3600) / 8;
}

export type StorageLevel = 'ok' | 'low' | 'critical' | 'unknown';

/** Warn under 2 GB free; warn hard under 1 GB. An unreadable free-space figure never warns. */
export function storageLevel(freeBytes: number | null | undefined): StorageLevel {
  if (freeBytes == null || !Number.isFinite(freeBytes)) return 'unknown';
  if (freeBytes < 1_000_000_000) return 'critical';
  if (freeBytes < 2_000_000_000) return 'low';
  return 'ok';
}

/** Whole minutes of recording the free space still holds at the given rate. */
export function recordingMinutesLeft(freeBytes: number, bytesPerHour: number): number {
  if (!Number.isFinite(freeBytes) || freeBytes <= 0 || bytesPerHour <= 0) return 0;
  return Math.floor(freeBytes / (bytesPerHour / 60));
}

/** 'about 25 min', 'about 1 h', 'about 3 h 20 min' — how a person would say the time left. */
export function recordingTimeText(minutes: number): string {
  if (minutes < 60) return `about ${String(Math.max(0, minutes))} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `about ${String(h)} h` : `about ${String(h)} h ${String(m)} min`;
}
