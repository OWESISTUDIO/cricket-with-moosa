import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { Stack, router } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, View } from 'react-native';
import {
  allRecordingPaths,
  clearableMatches,
  formatBytes,
  hasOpenPiece,
  recordingPieces,
  matchDay,
  matchVideoBytes,
  rankVideoMatches,
  recordingPaths,
  totalVideoBytes,
} from '@/engine/storage';
import { highlightsFailureText } from '@/camera/failureText';
import { recordingBytesPerHour, recordingMinutesLeft, recordingTimeText } from '@/engine/storageGuard';
import { freeDiskBytes } from '@/store/freeSpace';
import { VideoPlayerModal } from '@/scoring/VideoPlayer';
import { clearMatchRecordings, stateOf, useMatches, type StoredMatch } from '@/store/matches';
import { playableMatchVideo } from '@/store/matchVideo';
import { fileUri, videoFileSizes } from '@/store/videoFiles';
import { Button, Card, Empty, Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * Every match video on this phone, one card per match: how much space its
 * recording files take, and the four things the owner asked for — watch the
 * clean camera recording here, save it to the gallery, share it, or delete
 * the files completely. No scoreboard is burned into these local videos; the
 * graphics version of a YouTube stream stays on YouTube. The scorecard and
 * result always stay; only video files move.
 */
export default function VideosScreen() {
  const c = useColors();
  const allMatches = useMatches();
  const [sizes, setSizes] = useState<ReadonlyMap<string, number>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [watching, setWatching] = useState<{ path: string; title: string } | null>(null);

  // Sizes are statted when the set of recording files changes — and again after
  // a deletion, because clearing a match's recordings changes that set.
  const pathsKey = useMemo(() => allRecordingPaths(allMatches).join('\n'), [allMatches]);
  useEffect(() => {
    let live = true;
    void videoFileSizes(pathsKey ? pathsKey.split('\n') : []).then((map) => {
      if (live) setSizes(map);
    });
    return () => {
      live = false;
    };
  }, [pathsKey]);

  const results = useMemo(() => new Map(allMatches.map((m) => [m.setup.id, stateOf(m).result !== null] as const)), [allMatches]);
  const ranked = useMemo(() => rankVideoMatches(allMatches, sizes, results), [allMatches, sizes, results]);
  const total = totalVideoBytes(allMatches, sizes);
  const clearable = useMemo(() => clearableMatches(allMatches, results), [allMatches, results]);
  const clearableBytes = clearable.reduce((n, m) => n + matchVideoBytes(m, sizes), 0);
  const byId = useMemo(() => new Map(allMatches.map((m) => [m.setup.id, m] as const)), [allMatches]);

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));

  /** The matches screens' confirm: a real alert on the phone, window.confirm on web. */
  const confirmAction = (title: string, text: string, action: string, go: () => void) => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(text)) go();
      return;
    }
    Alert.alert(title, text, [
      { text: 'Cancel', style: 'cancel' },
      { text: action, style: 'destructive', onPress: go },
    ]);
  };

  const fail = (e: unknown) => {
    const msg = e instanceof Error ? e.message : '';
    // The app's own plain lines (from playableMatchVideo) are shown as written;
    // anything from the native cutter goes through the highlights translator,
    // which never shows raw technical text.
    setNote(/^(The recording|No finished|No cache)/.test(msg) ? msg : highlightsFailureText(msg));
  };

  /** Runs one action for one match, with its spinner and a note when it cannot be done. */
  const run = async (m: StoredMatch, action: string, go: (m: StoredMatch) => Promise<void>) => {
    if (busy) return;
    setBusy(`${m.setup.id}:${action}`);
    setNote(null);
    try {
      await go(m);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const watch = (m: StoredMatch) =>
    run(m, 'watch', async (mm) => {
      const path = await playableMatchVideo(mm);
      setWatching({ path, title: mm.setup.title });
    });

  const download = (m: StoredMatch) =>
    run(m, 'download', async (mm) => {
      const path = await playableMatchVideo(mm);
      const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
      if (!perm?.granted) {
        setNote('Gallery permission is off, so the video could not be saved.');
        return;
      }
      // saveToLibraryAsync was removed from the main entry in expo-media-library 58
      // (it throws); Asset.create is the replacement, as in saveFullVideo.
      await MediaLibrary.Asset.create(fileUri(path));
      setNote(`Saved to the gallery: ${mm.setup.title}.`);
    });

  const share = (m: StoredMatch) =>
    run(m, 'share', async (mm) => {
      const path = await playableMatchVideo(mm);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(fileUri(path), { mimeType: 'video/mp4', dialogTitle: 'Share video' });
    });

  const remove = (m: StoredMatch) =>
    confirmAction(
      'Delete videos?',
      `${m.setup.title}: every recording file for this match will be deleted from the phone completely. The match, its scorecard and its result stay.`,
      'Delete videos',
      () => {
        void (async () => {
          setBusy(`${m.setup.id}:delete`);
          setNote(null);
          try {
            await clearMatchRecordings(m.setup.id);
            setNote(`Videos deleted for ${m.setup.title}.`);
          } catch (e) {
            fail(e);
          } finally {
            setBusy(null);
          }
        })();
      },
    );

  const removeAll = () => {
    if (!clearable.length) return;
    const count = clearable.length;
    confirmAction('Delete all videos?', `${formatBytes(clearableBytes)} of recordings from ${String(count)} match${count === 1 ? '' : 'es'} will be deleted from the phone completely. Scorecards and results stay. Live matches are skipped.`, 'Delete all', () => {
      void (async () => {
        setBusy('all:delete');
        setNote(null);
        try {
          for (const m of clearable) await clearMatchRecordings(m.setup.id);
          setNote('Videos deleted. Every scorecard and result is still here.');
        } catch (e) {
          fail(e);
        } finally {
          setBusy(null);
        }
      })();
    });
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Videos', headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Videos</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 14, marginBottom: space(2) }}>
        {ranked.length ? `${formatBytes(total)} in ${String(ranked.length)} match${ranked.length === 1 ? '' : 'es'}` : 'Match recordings on this phone'}
      </Text>
      <Text style={{ color: c.muted, fontSize: 13, marginBottom: space(4) }}>
        Clean camera video only — no scoreboard burned in. The graphics version of a YouTube stream stays on YouTube.
      </Text>
      {(() => {
        const free = freeDiskBytes();
        if (free == null) return null;
        const mins = recordingMinutesLeft(free, recordingBytesPerHour(1080));
        return (
          <Text style={{ color: c.muted, fontSize: 13, marginBottom: space(4) }}>
            {formatBytes(free)} free on this phone — {recordingTimeText(mins)} of recording at 1080p.
          </Text>
        );
      })()}
      {note ? (
        <Text style={{ color: c.primary, fontWeight: '600', marginBottom: space(4) }}>{note}</Text>
      ) : null}

      {!ranked.length ? (
        <Empty emoji="🎬" title="No videos yet" text="Clean camera recordings from matches on this phone appear here — watch them, save them to the gallery, share them, or delete them to free space. No scoreboard is burned in." />
      ) : (
        <View style={{ gap: space(4) }}>
          {ranked.map((r) => {
            const m = byId.get(r.match.setup.id);
            if (!m) return null;
            const day = matchDay(m);
            const playable = recordingPieces(m).length > 0;
            const id = m.setup.id;
            return (
              <Card key={id} style={{ gap: space(3) }}>
                <View>
                  <Text style={{ fontWeight: '800', fontSize: 16 }} numberOfLines={2}>
                    {m.setup.title}
                  </Text>
                  <Text style={{ color: c.muted, fontSize: 12.5, marginTop: 3 }}>
                    {day ? `${new Date(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ` : ''}
                    {String(recordingPaths(m).length)} recording file{recordingPaths(m).length === 1 ? '' : 's'} · {formatBytes(r.bytes)}
                  </Text>
                </View>
                {r.blocked ? (
                  <Text style={{ color: c.muted, fontSize: 12.5 }}>{hasOpenPiece(m) ? 'A recording is still open — close the camera first. Its videos can be deleted once it finishes.' : 'Match is live — its videos can be deleted once it ends.'}</Text>
                ) : !playable ? (
                  <Text style={{ color: c.muted, fontSize: 12.5 }}>No finished recording yet — watch, save and share work once a recording piece finishes.</Text>
                ) : null}
                {/* Two rows of two: four labelled buttons in one row would squeeze
                    "Download" — labels must fit by construction, never by shrinking. */}
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <ActionBtn icon="play" label="Watch" primary busy={busy === `${id}:watch`} disabled={!playable || !!busy} onPress={() => void watch(m)} />
                    <ActionBtn icon="download-outline" label="Download" busy={busy === `${id}:download`} disabled={!playable || !!busy} onPress={() => void download(m)} />
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <ActionBtn icon="share-outline" label="Share" busy={busy === `${id}:share`} disabled={!playable || !!busy} onPress={() => void share(m)} />
                    <ActionBtn icon="trash-outline" label="Delete" danger busy={busy === `${id}:delete`} disabled={r.blocked || !!busy} onPress={() => remove(m)} />
                  </View>
                </View>
              </Card>
            );
          })}
          {clearable.length ? (
            <Button title={`Delete all videos · ${formatBytes(clearableBytes)}`} tone="danger" disabled={!!busy} onPress={removeAll} />
          ) : (
            <Text style={{ color: c.muted, fontSize: 12.5, textAlign: 'center' }}>Everything here is live or still recording — delete all works once matches end.</Text>
          )}
        </View>
      )}
      <VideoPlayerModal path={watching?.path ?? null} title={watching?.title ?? ''} onClose={() => setWatching(null)} />
    </Screen>
  );
}

function ActionBtn({
  icon,
  label,
  primary,
  danger,
  busy: spinning,
  disabled,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  primary?: boolean;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const filled = !!primary || !!danger;
  const bg = danger ? '#C8102E' : primary ? c.primary : c.surface2;
  const fg = filled ? '#FFF' : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingVertical: 10,
        borderRadius: radius.pill,
        backgroundColor: bg,
        opacity: disabled && !spinning ? 0.45 : pressed ? 0.85 : 1,
      })}
    >
      {spinning ? <ActivityIndicator size="small" color={fg} /> : <Ionicons name={icon} size={16} color={fg} />}
      <Text style={{ fontWeight: '700', fontSize: 12.5, color: fg }}>{label}</Text>
    </Pressable>
  );
}
