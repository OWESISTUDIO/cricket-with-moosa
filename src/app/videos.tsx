import { loadPlan } from '@/accounts/plan';
import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { Stack, router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, View } from 'react-native';
import {
  allRecordingPaths,
  clearableMatches,
  clearableVideoBytes,
  formatBytes,
  hasOpenPiece,
  hasOpenRecordingPiece,
  piecesStamp,
  recordingPieces,
  matchDay,
  rankVideoMatches,
  recordingPaths,
  totalVideoBytes,
} from '@/engine/storage';
import { highlightsFailureText } from '@/camera/failureText';
import { recordingBytesPerHour, recordingMinutesLeft, recordingTimeText } from '@/engine/storageGuard';
import { freeDiskBytes } from '@/store/freeSpace';
import { VideoPlayerModal } from '@/scoring/VideoPlayer';
import { clearMatchRecordings, getMatch, stateOf, useMatches, type StoredMatch } from '@/store/matches';
import { playableMatchVideoInfo } from '@/store/matchVideo';
import { deletableVideoPath, fileUri, videoFileSizes } from '@/store/videoFiles';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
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
  // Synchronous twin of busy: state lands after render, so a fast double
  // tap passed the busy check (and the disabled buttons) twice and ran
  // two joins / share sheets, the first finish re-enabling the buttons
  // mid-second-action. The token also stops one action's finish from
  // clearing another action's busy.
  const busyRef = useRef<string | null>(null);
  useBackLayer(() => !!busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const claimBusy = (token: string): boolean => {
    if (busyRef.current) return false;
    busyRef.current = token;
    setBusy(token);
    return true;
  };
  const releaseBusy = (token: string) => {
    if (busyRef.current === token) busyRef.current = null;
    setBusy((prev) => (prev === token ? null : prev));
  };
  const [noteId,setNoteId]=useState('');
  const [resolution,setResolution]=useState<720|1080>(1080);
  useEffect(()=>{void loadPlan({youtube:false,facebook:false}).then(plan=>setResolution(plan.quality??1080)).catch(()=>undefined);},[]);
  const [note, setNote] = useState<string | null>(null);
  // A join finishing after leaving must not pop the share sheet over
  // the next screen (hardware back is not blocked by busy).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [watching, setWatching] = useState<{ path: string; title: string } | null>(null);

  // Sizes are statted when the set of recording files changes — and again after
  // a deletion, because clearing a match's recordings changes that set.
  // JSON-keyed: a newline inside a stored path collided two
  // different file sets into one key, so the sizes never re-statted
  // when the set changed between them.
  const pathsKey = useMemo(() => JSON.stringify(allRecordingPaths(allMatches)), [allMatches]);
  useEffect(() => {
    let live = true;
    void videoFileSizes(JSON.parse(pathsKey) as string[]).then((map) => {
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
  // Bytes delete-all actually frees: a file shared by two clearable
  // matches counts once, and a file also booked to a live/recording
  // match delete-all skips is not freed at all (the delete keeps
  // any file another match still books) — either way the confirm
  // must not promise more space than deleting returns.
  // Only bytes the delete guard will actually take: a recording
  // outside the app's folders (imported, in DCIM) survives the
  // delete, so promising its bytes overstates what frees (51B).
  // Until the guard is known, promise nothing.
  const [deletable, setDeletable] = useState<((path: string) => boolean) | null>(null);
  useEffect(() => {
    let live = true;
    void deletableVideoPath().then((fn) => {
      if (live) setDeletable(() => fn);
    }).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const clearableBytes = clearableVideoBytes(allMatches, results, sizes, deletable ?? (() => false));
  const byId = useMemo(() => new Map(allMatches.map((m) => [m.setup.id, m] as const)), [allMatches]);

  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  /** The matches screens' confirm: a real alert on the phone, window.confirm on web. */
  const confirmAction = (title: string, text: string, action: string, go: () => void, cancel: () => void) => {
    // Android fires onDismiss after a button tap too: settle once, so
    // confirming never also runs the cancel (which would release the
    // busy claim mid-delete and re-enable every button).
    let settled = false;
    const goOnce = () => { if (!settled) { settled = true; markBack(); go(); } }; // 35C: alert-dismiss fallthrough
    const cancelOnce = () => { if (!settled) { settled = true; markBack(); cancel(); } };
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(text)) goOnce();
      else cancelOnce();
      return;
    }
    Alert.alert(title, text, [
      { text: 'Cancel', style: 'cancel', onPress: cancelOnce },
      { text: action, style: 'destructive', onPress: goOnce },
    ], { onDismiss: cancelOnce });
  };

  const fail = (e: unknown) => {
    const msg = e instanceof Error ? e.message : '';
    // The app's own plain lines (from playableMatchVideo) are shown as written;
    // anything from the native cutter goes through the highlights translator,
    // which never shows raw technical text.
    setNote(/^(The recording|No finished|No cache)/.test(msg) ? msg : highlightsFailureText(msg));
  };

  // The join ran on the tap-time snapshot: recording resumed (or a
  // piece closed into the set) while it muxed makes the handed-out
  // file part of the match even when the snapshot had no open tail —
  // re-read the match before Watch/Download/Share present it whole.
  const partialNow = (mm: StoredMatch, partial: boolean): boolean => {
    if (partial) return true;
    const fresh = getMatch(mm.setup.id);
    return !fresh || hasOpenRecordingPiece(fresh) || piecesStamp(fresh) !== piecesStamp(mm);
  };

  /** Runs one action for one match, with its spinner and a note when it cannot be done. */
  const run = async (m: StoredMatch, action: string, go: (m: StoredMatch) => Promise<void>) => {
    const token = `${m.setup.id}:${action}`;
    if (!claimBusy(token)) return;
    setNoteId(m.setup.id);setNote(null);
    try {
      await go(m);
    } catch (e) {
      fail(e);
    } finally {
      releaseBusy(token);
    }
  };

  const watch = (m: StoredMatch) =>
    run(m, 'watch', async (mm) => {
      const { path, partial: joinedPartial } = await playableMatchVideoInfo(mm);
      const partial = partialNow(mm, joinedPartial);
      // Left while the join ran: no player modal over the next screen
      // (the share guard below, for Watch).
      if (!mountedRef.current) return;
      // A join that skipped a missing/unreadable piece, or one made
      // while the tail piece is still open, is part of the match,
      // not the whole recording: say so instead of
      // presenting it as complete (Download/Share below, same word).
      if (partial) setNote('This video is only part of the match — a recording piece is still open or could not be read.');
      setWatching({ path, title: mm.setup.title });
    });

  const download = (m: StoredMatch) =>
    run(m, 'download', async (mm) => {
      // Permission before the join, not after (the saveFullVideo
      // lesson, this screen's twin): joining a whole match can take
      // minutes, and asking only then popped the dialog over
      // whatever screen came next — a refusal threw the join away.
      // The gallery copy itself still lands if the scorer leaves
      // during the join: that save is what they asked for.
      const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
      if (!perm?.granted) {
        setNote('Gallery permission is off, so the video could not be saved.');
        return;
      }
      const { path, partial: joinedPartial } = await playableMatchVideoInfo(mm);
      const partial = partialNow(mm, joinedPartial);
      // saveToLibraryAsync was removed from the main entry in expo-media-library 58
      // (it throws); Asset.create is the replacement, as in saveFullVideo.
      // A failed gallery copy is not "could not make the video" (the
      // join worked): say which step failed, permission already granted.
      try {
        await MediaLibrary.Asset.create(fileUri(path));
      } catch {
        setNote('The video could not be saved to the gallery — check free space and try again.');
        return;
      }
      setNote(`Saved to the gallery: ${mm.setup.title}.${partialNow(mm, partial) ? ' It is only part of the match — a recording piece is still open or could not be read.' : ''}`);
    });

  const share = (m: StoredMatch) =>
    run(m, 'share', async (mm) => {
      const { path, partial: joinedPartial } = await playableMatchVideoInfo(mm);
      const partial = partialNow(mm, joinedPartial);
      if (!mountedRef.current) return;
      if (partial) setNote('This video is only part of the match — a recording piece is still open or could not be read.');
      // No silent dead button when sharing is unavailable, and a
      // dismissed share sheet is not a failed video.
      if (!(await Sharing.isAvailableAsync().catch(() => false))) {
        setNote('Sharing is not available on this phone — Download saves it to the gallery instead.');
        return;
      }
      // A dismissed sheet resolves; a throw means it never opened,
      // and swallowing it left a silent dead button (note was cleared
      // at the start of the action).
      // Left during the availability check: same guard again, right
      // before the sheet itself.
      if (!mountedRef.current) return;
      await Sharing.shareAsync(fileUri(path), { mimeType: 'video/mp4', dialogTitle: 'Share video' }).catch(() => {
        setNote('Sharing did not open — Download saves it to the gallery instead.');
      });
    });

  const remove = (m: StoredMatch) => {
    // Claim before the confirm, not inside it: busy was only set after
    // confirming, so a fast double tap queued two delete dialogs and
    // confirming both ran the delete twice. Cancel releases the claim.
    const token = `${m.setup.id}:delete`;
    if (!claimBusy(token)) return;
    confirmAction(
      'Delete videos?',
      `${m.setup.title}: every recording file for this match will be deleted from the phone completely. The match, its scorecard and its result stay.`,
      'Delete videos',
      () => {
        void (async () => {
          setNote(null);
          try {
            const cleared = await clearMatchRecordings(m.setup.id);
            setNote(
              cleared === 'deleted'
                ? `Videos deleted for ${m.setup.title}.`
                : cleared === 'partial'
                  ? `kuch videos delete nahi huin — file phone par reh gayi hai, is liye list mein dikh rahi hai. Dobara koshish karen. (${m.setup.title})`
                  : 'Videos were not deleted — the match is live or still recording.',
            );
          } catch (e) {
            fail(e);
          } finally {
            releaseBusy(token);
          }
        })();
      },
      () => releaseBusy(token),
    );
  };

  const removeAll = () => {
    if (!clearable.length) return;
    const count = clearable.length;
    if (!claimBusy('all:delete')) return;
    confirmAction('Delete all videos?', `${formatBytes(clearableBytes)} of recordings from ${String(count)} match${count === 1 ? '' : 'es'} will be deleted from the phone completely. Scorecards and results stay. Live matches are skipped.`, 'Delete all', () => {
      void (async () => {
        setNote(null);
        try {
          let cleared = 0;
          let partial = 0;
          for (const m of clearable) {
            const result = await clearMatchRecordings(m.setup.id);
            if (result === 'deleted') cleared++;
            else if (result === 'partial') partial++;
          }
          setNote(cleared === clearable.length
            ? 'Videos deleted. Every scorecard and result is still here.'
            : partial
              ? `Videos deleted for ${String(cleared)} of ${String(clearable.length)} matches — kuch videos delete nahi huin, file phone par reh gayi hai aur list mein dikh rahi hai.`
              : `Videos deleted for ${String(cleared)} of ${String(clearable.length)} matches — the rest are live or still recording.`);
        } catch (e) {
          fail(e);
        } finally {
          releaseBusy('all:delete');
        }
      })();
    }, () => releaseBusy('all:delete'));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Videos', headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={!!busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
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
        const mins = recordingMinutesLeft(free, recordingBytesPerHour(resolution));
        return (
          <Text style={{ color: c.muted, fontSize: 13, marginBottom: space(4) }}>
            {formatBytes(free)} free on this phone — {recordingTimeText(mins)} of recording at {resolution}p (estimate).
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
                {note&&noteId===id?<Text accessibilityLiveRegion="polite" style={{color:c.text}}>{note}</Text>:null}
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
