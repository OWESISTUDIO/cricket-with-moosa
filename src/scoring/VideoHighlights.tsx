import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, View } from 'react-native';
import { cutPlan, inOpenPiece, moments, recorded, reelPick, plainRecordingPath, windowInOpenPiece, type Moment } from '@/engine/clips';
import { finishingPiecePaths } from '@/engine/storage';
import { highlightsFailureText, openPieceNote } from '@/camera/failureText';
import { stateOf, type StoredMatch } from '@/store/matches';
import { cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos } from '@/store/videoFiles';
import { Card } from '@/ui/kit';
import { useOpenClaim } from '@/ui/MatchCards';
import { usePro } from '@/pro/license';
import { router } from 'expo-router';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';
import { makeHighlightsReliable } from '../../modules/live-studio';

const KIND: Record<Moment['kind'], string> = { six: 'Six', four: 'Four', wicket: 'Wicket' };

/**
 * Videos from the match recorded on this phone while live: all the 4s, 6s and wickets in one
 * video, a one-minute reel of the best, or one moment as a clip. Saved to the gallery and shared.
 */
export function VideoHighlights({ match }: { match: StoredMatch }) {
  const c = useColors();
  const [busy, setBusy] = useState<string | null>(null);
  // Synchronous twin of busy: state lands after render, so a fast double
  // tap passed the busy check twice and ran two cuts (two share sheets,
  // and the first finish re-enabled the buttons mid-second-cut).
  const busyRef = useRef<string | null>(null);
  const claimOpen = useOpenClaim(); // 35C: Watch-on-YouTube double-open
  // The last delivered cut, kept past the share sheet in case the share
  // target is still reading it — but only until the next cut or leaving
  // the screen. Kept forever, every cut left a whole video in the
  // recordings folder, invisible and never swept (the break-reel leak,
  // one caller over); nothing in the app can reach it again either way.
  const deliveredRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const stale = deliveredRef.current;
      deliveredRef.current = null;
      // A cut still in flight owns its file: deleting it here, while
      // the permission dialog / gallery copy below is still reading
      // it, made the save fail silently and the share sheet open on
      // a deleted file — the scorer got nothing and no word. The
      // in-flight make() discards (and deletes) it at its next
      // mounted check instead.
      if (stale && !busyRef.current) void deleteVideoFiles([stale]).catch(() => undefined);
    };
  }, []);
  const [note, setNote] = useState<string | null>(null);
  const list = useMemo(() => moments(match.setup, match.events, match.times), [match]);
  const recordings = match.recordings ?? [];
  // The stored pieces may point at files that are no longer on this phone
  // (deleted outside the app, storage cleared, recording never finished).
  // Check before offering buttons that can only fail, and offer the YouTube
  // video instead when the match was streamed there.
  // Gone is per file, not all-or-nothing: one moment's deleted piece used
  // to hide Full/Reel and every Clip, including moments whose files are
  // still on the phone, with no way back until the screen remounted.
  const [gonePaths, setGonePaths] = useState<ReadonlySet<string>>(new Set());
  const ytUrl = match.watch?.[0] || match.liveSession?.yt?.watchUrl || '';
  // Plain paths, JSON-keyed: raw paths never matched the size
  // map's keys, so a padded/URI-form-but-present piece was marked
  // gone (Clip hidden, reel shrunk, "files gone" banner over a
  // recording that is right there), a blank path counted as a
  // finished piece, and a newline inside a path collided two
  // different piece sets into one key, freezing the gone set.
  const pathsKey = JSON.stringify([...new Set(recordings.filter((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start).map((r) => plainRecordingPath(r.path)).filter(Boolean))]);
  // No finished pieces (any more): a stale "files gone" from an earlier
  // set must not keep hiding the buttons.
  const closedPaths = JSON.parse(pathsKey) as string[];
  const gone = closedPaths.length > 0 && closedPaths.every((p) => gonePaths.has(p));
  // A moment whose every finished covering piece is gone cannot be cut;
  // a moment only in a still-open piece is not "gone", just not ready.
  const momentFileGone = (m: Moment) => {
    const covering = recordings.filter((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && !!plainRecordingPath(r.path) && m.at >= r.start && m.at <= r.end);
    return covering.length > 0 && covering.every((r) => gonePaths.has(plainRecordingPath(r.path)));
  };
  useEffect(() => {
    const paths = JSON.parse(pathsKey) as string[];
    if (!paths.length) return;
    let alive = true;
    void videoFileSizes(paths).then((sizes) => {
      if (alive) setGonePaths(new Set(paths.filter((p) => !(sizes.get(p) ?? 0))));
    });
    return () => { alive = false; };
  }, [pathsKey]);

  const pro = usePro();
  // Stamp for the no-Pro branch below: it returns before busyRef is
  // claimed, so a fast double tap pushed the Pro screen twice (two
  // stacked copies to back out of) — the askReplay/goLive lesson.
  const lastProPush = useRef(0);
  const make = async (key: string, chosen: Moment[], name: string) => {
    // Busy first: a cut already running owns the screen even if Pro
    // lapsed mid-cut — the tap must not push Pro over it.
    if (busyRef.current) return;
    if (!pro.active) {
      // eslint-disable-next-line react-hooks/purity -- event handler: the tap stamp itself.
      const now = Date.now();
      if (now - lastProPush.current < 1000) return;
      lastProPush.current = now;
      router.push('/pro' as never);
      return;
    }
    busyRef.current = key;
    setBusy(key);
    setNote(null);
    // The previous cut's grace period is over: its share sheet closed
    // before this tap could land, so its file goes now.
    if (deliveredRef.current) {
      void deleteVideoFiles([deliveredRef.current]).catch(() => undefined);
      deliveredRef.current = null;
    }
    // Every attempt's working file: a timed-out attempt orphaned by
    // the retry's success (or a failed cut's files) sat in the
    // recordings folder forever, invisible and never swept — the
    // saveFullVideo join leak. The delivered file itself stays: the
    // share target may still be reading it after the sheet resolves.
    const attempts: string[] = [];
    let delivered: string | null = null;
    try {
      // Moments in a piece still being written are not cuttable yet (see cutPlan): they are
      // left out and the scorer is told, instead of the cutter failing on the open file.
      const plan = cutPlan(chosen, recordings);
      // A moment in a closed piece whose window tail is still in the
      // open piece cuts truncated: same still-recording word, or the
      // clip ends mid-celebration presented as the whole moment.
      const stillRecording = chosen.some((m) => inOpenPiece(m, recordings) || windowInOpenPiece(m, recordings));
      // The match is over: a piece with no end never finished (the camera was closed long ago),
      // so "close the camera" would be a dead end. While it is still going the recorder may
      // genuinely still be running.
      const ended = !!stateOf(match).result;
      if (!chosen.length) {
        // Reel with nothing cuttable, or no moments at all: say which,
        // instead of blaming the recording for a match with no 4/6/W yet.
        setNote(list.length && list.some((m) => inOpenPiece(m, recordings))
          ? openPieceNote(ended, false)
          : list.length
            ? 'No recording for these moments (recording must be on).'
            : 'No 4s, 6s or wickets yet — highlights appear after the first one.');
        return;
      }
      if (!plan.length) {
        setNote(stillRecording ? openPieceNote(ended, false) : 'No recording for these moments (recording must be on).');
        return;
      }
      const sizes = await videoFileSizes(plan.map((x) => x.path));
      const usable = plan.filter((x) => (sizes.get(x.path) ?? 0) > 0);
      const missing = plan.filter((x) => !(sizes.get(x.path) ?? 0)).map((x) => x.path);
      if (missing.length) setGonePaths((prev) => new Set([...prev, ...missing]));
      if (!usable.length) {
        setNote(highlightsFailureText('recording not found'));
        return;
      }
      // Gallery permission before the cut, not after it (the
      // saveFullVideo / Videos Download lesson, this screen's twin):
      // asking only once a long cut had finished popped the dialog
      // minutes after the tap. A refusal does not stop the cut —
      // the share sheet below is still the way out — and leaving
      // during the dialog must not start a cut for a gone screen.
      // Left during the size check above: the permission dialog
      // must not pop over the next screen (the guard after it only
      // stops the cut, not the dialog itself).
      if (!mountedRef.current) return;
      const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
      if (!mountedRef.current) return;
      // A present piece the cutter cannot read (its muxer still
      // finishing after the camera closed, or a dead file) is skipped
      // by the cutter: wait for the newest, then say the cut is
      // partial instead of presenting it as every moment.
      const unreadable = await waitForReadableVideos(usable.map((x) => x.path), 6_000, finishingPiecePaths(recordings, usable.map((x) => x.path)));
      // Left during the readability wait: do not start a minutes-long
      // cut (heat, storage, retries) for a screen that is gone — its
      // result could only be discarded at the next mounted check.
      if (!mountedRef.current) return;
      let someGone = usable.length < plan.length || unreadable.length > 0;
      // A chosen moment in no recording at all (recording started
      // mid-match, a gap between pieces) never enters the plan, so
      // someGone stayed false and the finished note presented the
      // partial Full highlights as every moment. Still-recording
      // moments have their own note below; these were never recorded.
      const someUnrecorded = chosen.some((m) => !recorded(m, recordings));
      // The cut's working file goes in the cache (the matchVideo
      // join's home), not beside the source piece: a readable piece
      // in a folder the app cannot write — an imported recording in
      // DCIM, a root-level '/a.mp4' whose dir is '' — failed every
      // attempt, and a delivered cut there was outside the
      // app-owned delete guard, so the grace-period cleanup leaked
      // it. The source dir is only the no-cache fallback (45B).
      const first = usable[0]?.path ?? '';
      const dir = (await cacheDirectoryPath()) || first.slice(0, first.lastIndexOf('/'));
      if (!mountedRef.current) return;
      // Two cuts landing in the same cache folder in the same
      // millisecond (two matches' highlights screens) shared one
      // working name and muxed over each other.
      // eslint-disable-next-line react-hooks/purity -- event handler: the working-file nonce itself.
      const nonce = Math.random().toString(36).slice(2, 8);
      // Retried with a fresh file name per attempt (a corrupt/half-written
      // cut never poisons the retry) and timed, so busy always frees.
      const made = [
        await makeHighlightsReliable(usable, (attempt) => {
          const path = `${dir}/${name}-${String(Date.now())}-${nonce}-${String(attempt)}.mp4`;
          attempts.push(path);
          return path;
        }),
      ];
      delivered = made[0] ?? null;
      deliveredRef.current = delivered;
      // Left the screen while cutting: the unmount cleanup already
      // ran, so landing the file on the dead ref leaked it, and the
      // permission dialog / share sheet below popped over whatever
      // screen replaced this one. Discard instead — the finally
      // deletes every attempt once delivered is cleared.
      if (!mountedRef.current) {
        delivered = null;
        return;
      }
      // A piece deleted or truncated under the cutter is skipped by
      // it, so the cut can land partial even though every piece
      // statted present and readable before it (the saveFullVideo
      // post-join recheck, this screen's twin): re-stat before the
      // finished note presents it as every moment.
      const afterSizes = await videoFileSizes(usable.map((x) => x.path));
      if (usable.some((x) => !((afterSizes.get(x.path) ?? 0) > 0)) || (await waitForReadableVideos(usable.map((x) => x.path), 0)).length) someGone = true;
      if (!mountedRef.current) {
        delivered = null;
        deliveredRef.current = null;
        return;
      }
      // Permission was settled before the cut (above).
      // saveToLibraryAsync was removed from the main entry in expo-media-library 58 (it throws);
      // Asset.create is the replacement. "Saved" is only claimed when the
      // create actually landed — permission alone used to report a gallery
      // save that never happened.
      let saved = false;
      if (perm?.granted) {
        for (const f of made) {
          try {
            await MediaLibrary.Asset.create(fileUri(f));
            saved = true;
          } catch {
            // Not saved; the share below is still the way out.
          }
        }
      }
      // Left during the permission dialog / gallery copy: the share
      // sheet must not pop over the next screen. Discard the cut
      // (the finally deletes it; a gallery copy already made stays).
      if (!mountedRef.current) {
        delivered = null;
        deliveredRef.current = null;
        return;
      }
      const video = made[0];
      // A dismissed share sheet is not a failed video (it resolves),
      // but a share that throws never opened: availability alone used
      // to claim "Video ready" for a video nobody was handed.
      let sharing = !!video && (await Sharing.isAvailableAsync().catch(() => false));
      // Left during the availability check: the sheet must not pop
      // over the next screen (the Videos Share guard, this twin) —
      // discard, and the finally deletes the cut.
      if (!mountedRef.current) {
        delivered = null;
        deliveredRef.current = null;
        return;
      }
      if (video && sharing) {
        await Sharing.shareAsync(fileUri(video), { mimeType: 'video/mp4', dialogTitle: 'Share video' }).catch(() => {
          sharing = false;
        });
      }
      // Neither saved nor shareable is not "ready": the file sits in the
      // recordings folder where the scorer cannot reach it, and claiming
      // ready sent them looking for a video that was never handed over.
      // Shareable but not saved must say so too: a dismissed share sheet
      // resolves, so "ready" alone hid a failed gallery save behind a
      // video nobody was handed and nothing in the gallery.
      setNote((saved ? 'Video saved to the gallery.' : sharing ? 'Video ready to share — not saved to the gallery.' : 'Video could not be saved or shared — check gallery permission and free space, then try again.') + (someGone ? ' Some recording files could not be read, so those moments are not in it.' : '') + (someUnrecorded ? ' Some moments were not recorded on this phone, so they are not in it.' : '') + (stillRecording ? ` ${openPieceNote(ended, true)}` : ''));
    } catch (e) {
      console.warn('highlights failed', e);
      const msg = e instanceof Error ? e.message : '';
      // No all-files-gone mark here: the size check above already marks
      // the exact missing pieces, and one clip's missing file must not
      // hide the moments that can still be cut.
      setNote(highlightsFailureText(msg));
    } finally {
      // Gone by the time this landed (left during the share sheet,
      // say): nobody owns the delivered file's grace period any
      // more, so it goes with the attempts instead of leaking.
      void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);
      busyRef.current = null;
      setBusy(null);
    }
  };

  if (!recordings.length) {
    return (
      <Card style={{ gap: 6, marginBottom: space(4) }}>
        <Text style={{ fontWeight: '800', fontSize: 16 }}>Highlights video</Text>
        <Text style={{ color: c.muted, fontSize: 13 }}>
          This match was not recorded on this phone. In the camera, tap ⏺ Record (or go live) and the 4s, 6s and wickets become a video and a reel here.
        </Text>
      </Card>
    );
  }

  const button = (key: string, icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!!busy} onPress={onPress} style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: c.primary, opacity: busy && busy !== key ? 0.5 : pressed ? 0.85 : 1 })}>
      {busy === key ? <ActivityIndicator color="#FFF" /> : <Ionicons name={icon} size={18} color="#FFF" />}
      <Text style={{ color: '#FFF', fontWeight: '800' }}>{label}</Text>
    </Pressable>
  );

  return (
    <Card style={{ gap: space(3), marginBottom: space(4) }}>
      <Text style={{ fontWeight: '800', fontSize: 16 }}>Highlights video</Text>
      {/* Both teams' moments; an innings that was not recorded says so. */}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {([0, 1] as const).map((t) => {
          const all = list.filter((m) => m.team === t);
          const got = all.filter((m) => recorded(m, recordings)).length;
          return (
            <View key={t} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.surface2 }}>
              <Text style={{ fontWeight: '700', fontSize: 13, color: all.length && !got ? c.danger : c.text }}>
                {match.setup.teams[t].name}: {all.length ? (got ? `${String(got)} moments` : 'not recorded') : 'no moments'}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={{ color: c.muted, fontSize: 12 }}>About 13 s per moment. Reels are cut from the landscape recording.</Text>
      {gone ? (
        <>
          <Text style={{ color: c.danger, fontWeight: '600' }}>{highlightsFailureText('recording not found')}</Text>
          {ytUrl ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Watch highlights on YouTube" onPress={() => { if (claimOpen()) void Linking.openURL(ytUrl).catch(() => setNote('YouTube could not be opened on this phone.')); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: '#FF0000', opacity: pressed ? 0.85 : 1 })}>
              <Ionicons name="logo-youtube" size={18} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800' }}>Watch on YouTube</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        /* eslint-disable react-hooks/refs -- make() reads busyRef only inside the press handler, never during render */
        <View style={{ flexDirection: 'row', gap: space(3) }}>
          {button('all', 'film', 'Full highlights', () => void make('all', list, 'highlights'))}
          {button('reel', 'phone-landscape-outline', 'Reel (1 min)', () =>
            // Pick from moments that can actually be cut: an unrecorded six
            // must not crowd a recorded four out of the reel.
            void make('reel', reelPick(list.filter((m) => recorded(m, recordings) && !inOpenPiece(m, recordings) && !momentFileGone(m)), 5), 'reel'),
          )}
        </View>
        /* eslint-enable react-hooks/refs */
      )}
      {note ? <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text> : null}
      {list.length ? <Text style={{ fontWeight: '700', marginTop: space(2) }}>Replay clips</Text> : null}
      {list.map((m) => {
        // Another moment's missing file must not hide this Clip, and a
        // moment only in a still-open piece keeps its Clip (the tap
        // explains it is not cuttable yet).
        const clipGone = momentFileGone(m);
        return (
        <View key={m.index} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
          <Text style={{ width: 44, color: c.muted, fontWeight: '700' }}>{m.over}</Text>
          <Text style={{ flex: 1, fontWeight: '700' }}>{KIND[m.kind]}</Text>
          {recorded(m, recordings) && !clipGone ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Clip for over ${m.over}`} disabled={!!busy} onPress={() => void make(`m${String(m.index)}`, [m], `clip-${m.over}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: c.surface2, opacity: busy ? 0.6 : 1 }}>
              {busy === `m${String(m.index)}` ? <ActivityIndicator color={c.primary} size="small" /> : <Ionicons name="play-circle" size={18} color={c.primary} />}
              <Text style={{ fontWeight: '700' }}>Clip</Text>
            </Pressable>
          ) : (
            // This moment's file is gone: no Clip button offering a cut
            // that could only fail.
            <Text style={{ color: c.muted, fontSize: 12 }}>{recorded(m, recordings) ? 'File missing' : 'Not recorded'}</Text>
          )}
        </View>
        );
      })}
    </Card>
  );
}
