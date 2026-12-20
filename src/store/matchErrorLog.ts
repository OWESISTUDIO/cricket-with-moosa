import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

/**
 * Per-match error log (FAISAL, 2026-12-20): the camera screen shows only
 * a small auto-hiding pill, so the full wording of every error/notice
 * is kept here — one log per match, persisted in AsyncStorage and
 * mirrored to a real file (`match-logs/<matchId>.log` in the app's
 * document folder) that camera Settings can share. Logging must never
 * break the live: every failure in here is swallowed.
 */
export interface MatchLogEntry {
  at: number;
  kind: 'error' | 'info' | 'success';
  text: string;
}

export const MATCH_LOG_MAX = 300;
const keyFor = (matchId: string) => `cwm-match-error-log:${matchId}`;

/** Keep the newest entries; a log that grows forever helps nobody. */
export function capLog(entries: MatchLogEntry[]): MatchLogEntry[] {
  return entries.length > MATCH_LOG_MAX ? entries.slice(entries.length - MATCH_LOG_MAX) : entries;
}

/** Same text back-to-back (a retry loop) is one line, not fifty. */
export function appendLog(entries: MatchLogEntry[], entry: MatchLogEntry): MatchLogEntry[] {
  const last = entries[entries.length - 1];
  if (last && last.text === entry.text && entry.at - last.at < 60_000) return entries;
  return capLog([...entries, entry]);
}

export function parseLog(raw: string | null): MatchLogEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return capLog(
      parsed.filter(
        (e): e is MatchLogEntry =>
          !!e && typeof e === 'object' &&
          typeof (e as MatchLogEntry).at === 'number' &&
          typeof (e as MatchLogEntry).text === 'string',
      ).map((e) => ({ at: e.at, kind: e.kind === 'info' || e.kind === 'success' ? e.kind : 'error', text: e.text })),
    );
  } catch {
    return [];
  }
}

/** The shareable .log file body: one timestamped line per entry. */
export function formatLog(matchTitle: string, entries: MatchLogEntry[]): string {
  const head = `Cricket with Moosa — match error log\n${matchTitle}\n${entries.length} entries\n`;
  if (!entries.length) return `${head}\n(no errors recorded)\n`;
  const lines = entries.map((e) => `[${new Date(e.at).toISOString()}] ${e.kind.toUpperCase()}: ${e.text}`);
  return `${head}\n${lines.join('\n')}\n`;
}

export function logFileName(matchId: string): string {
  return `${matchId.replace(/[^A-Za-z0-9_-]/g, '_')}.log`;
}

// Writes are serialised per match so two notices in the same second
// cannot read-modify-write over each other and lose a line.
const chains = new Map<string, Promise<unknown>>();

async function writeFile(matchId: string, matchTitle: string, entries: MatchLogEntry[]): Promise<void> {
  if (Platform.OS === 'web') return;
  const FS = await import('expo-file-system/legacy');
  if (!FS.documentDirectory) return;
  const dir = `${FS.documentDirectory}match-logs/`;
  await FS.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  await FS.writeAsStringAsync(`${dir}${logFileName(matchId)}`, formatLog(matchTitle, entries));
}

/** Record one notice against its match. Fire-and-forget; never throws. */
export function logMatchNotice(matchId: string, matchTitle: string, kind: MatchLogEntry['kind'], text: string): void {
  if (!matchId || !text.trim()) return;
  const run = async () => {
    const entries = appendLog(parseLog(await AsyncStorage.getItem(keyFor(matchId))), {
      at: Date.now(),
      kind,
      text: text.trim(),
    });
    await AsyncStorage.setItem(keyFor(matchId), JSON.stringify(entries));
    // The .log file mirrors storage; it must not hold up the next
    // entry's storage write (a slow file import would lose lines if
    // the app died in between).
    void writeFile(matchId, matchTitle, entries).catch(() => undefined);
  };
  const next = (chains.get(matchId) ?? Promise.resolve()).then(run, run).catch(() => undefined);
  chains.set(matchId, next);
}

export async function loadMatchLog(matchId: string): Promise<MatchLogEntry[]> {
  try {
    return parseLog(await AsyncStorage.getItem(keyFor(matchId)));
  } catch {
    return [];
  }
}

/** Path of the match's .log file, or null on web / before any entry. */
export async function matchLogFileUri(matchId: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const FS = await import('expo-file-system/legacy');
    if (!FS.documentDirectory) return null;
    const uri = `${FS.documentDirectory}match-logs/${logFileName(matchId)}`;
    const info = await FS.getInfoAsync(uri);
    return info.exists ? uri : null;
  } catch {
    return null;
  }
}
