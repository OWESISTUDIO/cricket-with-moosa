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
  // An unknown quality is the 1080p planning rate, not NaN: NaN
  // flowed into the minutes-left figure and printed as such.
  return ((STREAM_BITRATE_BPS[quality] ?? STREAM_BITRATE_BPS[1080]) * 3600) / 8;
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
  if (!Number.isFinite(freeBytes) || freeBytes <= 0 || !Number.isFinite(bytesPerHour) || bytesPerHour <= 0) return 0;
  return Math.floor(freeBytes / (bytesPerHour / 60));
}

/** 'about 25 min', 'about 1 h', 'about 3 h 20 min' — how a person would say the time left. */
export function recordingTimeText(minutes: number): string {
  // Whole finite minutes only: NaN/Infinity/fractional printed
  // "about NaN h NaN min" / "30.5 min" on the Videos card.
  minutes = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  if (minutes < 60) return `about ${String(minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `about ${String(h)} h` : `about ${String(h)} h ${String(m)} min`;
}

/**
 * Issue 39: warning alone let the disk fill mid-match, and then the
 * recording (and every replay/highlights cut after it) failed where
 * it stood. Recording now stops itself while a reserve is still
 * free — the live stream keeps going, the pieces already written
 * stay whole — and only resumes once real headroom is back
 * (hysteresis, so it does not flap on the boundary). An unreadable
 * free-space figure never stops a recording.
 */
export const STORAGE_STOP_RESERVE_BYTES = 250_000_000;
export const STORAGE_RESUME_BYTES = 800_000_000;

export function storageAction(
  freeBytes: number | null | undefined,
  quality: 720 | 1080,
  stopped: boolean,
): 'record' | 'stop' {
  if (freeBytes == null || !Number.isFinite(freeBytes)) return 'record';
  // At least ~3 minutes of recording as reserve, whichever is bigger.
  const reserve = Math.max(STORAGE_STOP_RESERVE_BYTES, recordingBytesPerHour(quality) / 20);
  if (stopped) return freeBytes >= Math.max(STORAGE_RESUME_BYTES, reserve * 2) ? 'record' : 'stop';
  return freeBytes <= reserve ? 'stop' : 'record';
}
