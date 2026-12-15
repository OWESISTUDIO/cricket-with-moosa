import { Ionicons } from '@expo/vector-icons';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { cutPlan, inOpenPiece, playerClips, recorded, reelPick, plainRecordingPath, windowInOpenPiece, type PlayerClip } from '@/engine/clips';
import { finishingPiecePaths } from '@/engine/storage';
import { highlightsFailureText, openPieceNote } from '@/camera/failureText';
import { stateOf, useMatches } from '@/store/matches';
import { cacheDirectoryPath, deleteVideoFiles, fileUri, videoFileSizes, waitForReadableVideos } from '@/store/videoFiles';
import { Card, Segmented } from '@/ui/kit';
import { usePro } from '@/pro/license';
import { router } from 'expo-router';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';
import { makeHighlightsReliable } from '../../modules/live-studio';

type Side = 'bat' | 'bowl';

function label(c: PlayerClip, side: Side): string {
  const m = c.moment;
  if (side === 'bowl') return 'Wicket';
  if (m.kind === 'six') return 'Six';
  if (m.kind === 'four') return 'Four';
  return m.how ? `Out (${m.how === 'runout' ? 'run out' : m.how === 'hitwicket' ? 'hit wicket' : m.how})` : 'Out';
}

/**
 * One player's videos from every match recorded on this phone: batting (their 4s, 6s and how
 * they got out) or bowling (wickets they took), each as a clip, all as highlights, or a reel.
 */
export function PlayerVideos({ name, matchId, onBusyChange }: { name: string; matchId?: string; onBusyChange?: (busy: boolean) => void }) {
  const c = useColors();
  const all = useMatches();
  const matches = useMemo(() => (matchId ? all.filter((m) => m.setup.id === matchId) : all), [all, matchId]);
  const [side, setSide] = useState<Side>('bat');
  const [busy, setBusy] = useState<string | null>(null);
  // Synchronous twin of busy: state lands after render, so a fast double
  // tap passed the busy check twice and ran two cuts (two share sheets,
  // and the first finish re-enabled the buttons mid-second-cut).
  const busyRef = useRef<string | null>(null);
  // See VideoHighlights: the delivered cut is kept past the share
  // sheet, then deleted at the next cut or on leaving — kept forever
  // it was an invisible whole video per cut, never swept.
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
  // A note belongs to the scope/side it was cut under: switching either
  // after the cut left it sitting under the other list (the mid-cut
  // switch is locked below / in the parent, this is the after-cut twin).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing the previous scope's note IS this effect's job.
    setNote(null);
  }, [matchId]);
  const recs = useMemo(() => new Map(matches.map((m) => [m.setup.id, m.recordings ?? []] as const)), [matches]);
  const clips = useMemo(() => playerClips(matches, name, side), [matches, name, side]);
  // Gone is per file, as on the match highlights screen: a moment whose
  // recording file was deleted outside the app must not crowd a present
  // moment out of the reel, nor offer a Clip that can only fail. This
  // screen used to pick the reel blind and present the partial cut.
  const [gonePaths, setGonePaths] = useState<ReadonlySet<string>>(new Set());
  // Plain paths, JSON-keyed (see VideoHighlights): raw paths
  // never matched the size map's keys, so a padded/URI-form-but-
  // present piece read as gone, and a newline in a path collided
  // two piece sets into one key.
  const pathsKey = useMemo(
    () => JSON.stringify([...new Set(matches.flatMap((m) => (m.recordings ?? []).filter((r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start).map((r) => plainRecordingPath(r.path)).filter(Boolean)))]),
    [matches],
  );
  useEffect(() => {
    const paths = JSON.parse(pathsKey) as string[];
    if (!paths.length) return;
    let alive = true;
    void videoFileSizes(paths).then((sizes) => {
      if (alive) setGonePaths(new Set(paths.filter((path) => !(sizes.get(path) ?? 0))));
    });
    return () => { alive = false; };
  }, [pathsKey]);
  const clipFileGone = (x: PlayerClip) => {
    const covering = (recs.get(x.matchId) ?? []).filter(
      (r) => r.end != null && Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && !!plainRecordingPath(r.path) && x.moment.at >= r.start && x.moment.at <= r.end,
    );
    return covering.length > 0 && covering.every((r) => gonePaths.has(plainRecordingPath(r.path)));
  };
  const usable = clips.filter((x) => recorded(x.moment, recs.get(x.matchId) ?? []) && !clipFileGone(x));

  const pro = usePro();
  // Stamp for the no-Pro branch below: it returns before busyRef is
  // claimed, so a fast double tap pushed the Pro screen twice (two
  // stacked copies to back out of) — the askReplay/goLive lesson.
  const lastProPush = useRef(0);
  const make = async (key: string, chosen: PlayerClip[], file: string) => {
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
    // Synchronous, like the ref claim: the parent's This match / All
    // matches switch locks on this, and a fast cut-then-switch must
    // not slip past it before a render lands (the side switch below,
    // one level up — it changed matchId mid-cut and put the spinner
    // and the finished note under the other scope's list).
    onBusyChange?.(true);
    setBusy(key);
    setNote(null);
    if (deliveredRef.current) {
      void deleteVideoFiles([deliveredRef.current]).catch(() => undefined);
      deliveredRef.current = null;
    }
    // See VideoHighlights: orphaned attempt files are deleted, the
    // delivered file stays for the share target still reading it.
    const attempts: string[] = [];
    let delivered: string | null = null;
    try {
      // Each match's pieces from that match's recordings, all joined into one video.
      // Moments in a piece still being written are not cuttable yet (see cutPlan): they are
      // left out and the scorer is told, instead of the cutter failing on the open file.
      // Match groups ordered by their LATEST chosen moment, not first
      // appearance: the still-finishing piece belongs to the match with
      // the latest moment, and waitForReadableVideos waits on the plan's
      // last piece — grouping by first appearance put an older match's
      // pieces last whenever a resumed match's early moments came first,
      // so the finishing piece was never waited for and its moments
      // dropped out of the cut as "unreadable".
      const matchOrder = [...new Set(chosen.map((x) => x.matchId))].sort(
        (a, b) =>
          Math.max(...chosen.filter((x) => x.matchId === a).map((x) => x.moment.at)) -
          Math.max(...chosen.filter((x) => x.matchId === b).map((x) => x.moment.at)),
      );
      const plan = matchOrder.flatMap((id) =>
        cutPlan(
          chosen.filter((x) => x.matchId === id).map((x) => x.moment),
          recs.get(id) ?? [],
        ),
      );
      // Window tail still in an open piece: truncated clip, same
      // still-recording word (see VideoHighlights).
      const stillRecording = chosen.some((x) => inOpenPiece(x.moment, recs.get(x.matchId) ?? []) || windowInOpenPiece(x.moment, recs.get(x.matchId) ?? []));
      // All of these moments' matches over: a piece with no end never finished (the camera was
      // closed long ago), so "close the camera" would be a dead end. Any match still going may
      // genuinely still be recording.
      // Reel picks nothing when every usable moment is still in an
      // open piece: chosen is empty, so judge "ended" (and the note
      // below) from the usable moments, not vacuously from none —
      // otherwise the tap claimed "not recorded" for a recording
      // that is still being written (VideoHighlights' empty-chosen
      // branch, this twin).
      const ended = (chosen.length ? chosen : usable).every((x) => {
        const m = matches.find((mm) => mm.setup.id === x.matchId);
        return m ? !!stateOf(m).result : false;
      });
      if (!chosen.length) {
        setNote(usable.some((x) => inOpenPiece(x.moment, recs.get(x.matchId) ?? []))
          ? openPieceNote(ended, false)
          : 'These moments were not recorded on this phone.');
        return;
      }
      if (!plan.length) {
        setNote(stillRecording ? openPieceNote(ended, false) : 'These moments were not recorded on this phone.');
        return;
      }
      // A recording file deleted outside the app must not silently drop its
      // moments from the video (VideoHighlights already says so; this screen
      // used to present the partial cut as complete).
      const sizes = await videoFileSizes(plan.map((x) => x.path));
      const usablePlan = plan.filter((x) => (sizes.get(x.path) ?? 0) > 0);
      const missing = plan.filter((x) => !(sizes.get(x.path) ?? 0)).map((x) => x.path);
      if (missing.length) setGonePaths((prev) => new Set([...prev, ...missing]));
      if (!usablePlan.length) {
        setNote(highlightsFailureText('recording not found'));
        return;
      }
      // Gallery permission before the cut, not after it (see
      // VideoHighlights): a refusal does not stop the cut — the
      // share sheet is still the way out — and leaving during the
      // dialog must not start a cut for a gone screen.
      // Left during the size check above: the permission dialog
      // must not pop over the next screen (the guard after it only
      // stops the cut, not the dialog itself).
      if (!mountedRef.current) return;
      const perm = await MediaLibrary.requestPermissionsAsync(true).catch(() => null);
      if (!mountedRef.current) return;
      // See VideoHighlights: wait for a still-finishing piece, and
      // say so when a piece cannot be read instead of presenting a
      // partial cut as complete.
      const unreadable = await waitForReadableVideos(usablePlan.map((x) => x.path), 6_000, finishingPiecePaths([...recs.values()].flat(), usablePlan.map((x) => x.path)));
      // Left during the readability wait: do not start a minutes-long
      // cut (heat, storage, retries) for a screen that is gone — its
      // result could only be discarded at the next mounted check.
      if (!mountedRef.current) return;
      let someGone = usablePlan.length < plan.length || unreadable.length > 0;
      // The all-moments cut is chosen from the usable clips only, so
      // a clip listed below as Not recorded / File missing never
      // enters the plan and someGone stayed false — the finished
      // note presented the partial highlights as every moment (the
      // VideoHighlights twin). Reel (best 5) and single clips make
      // no every-moment claim, so only 'all' says so.
      const someExcluded = key === 'all' && clips.length > chosen.length;
      // Cache dir for the working file, not beside the source
      // piece (see VideoHighlights): an unwritable source folder
      // failed every attempt, and the delivered cut there sat
      // outside the app-owned delete guard and leaked (45B).
      const first = usablePlan[0]?.path ?? '';
      const dir = (await cacheDirectoryPath()) || first.slice(0, first.lastIndexOf('/'));
      if (!mountedRef.current) return;
      // eslint-disable-next-line react-hooks/purity -- event handler: the working-file nonce itself.
      const nonce = Math.random().toString(36).slice(2, 8);
      // Capped: a name past the file-name limit (a route-param name
      // is not roster-capped) made every attempt name ENAMETOOLONG.
      const safe = name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 60);
      const video = await makeHighlightsReliable(
        usablePlan,
        (attempt) => {
          const path = `${dir}/${safe}-${file}-${String(Date.now())}-${nonce}-${String(attempt)}.mp4`;
          attempts.push(path);
          return path;
        },
      );
      delivered = video;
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
      // it (see VideoHighlights): re-stat before the finished note
      // presents a partial cut as every moment.
      const afterSizes = await videoFileSizes(usablePlan.map((x) => x.path));
      if (usablePlan.some((x) => !((afterSizes.get(x.path) ?? 0) > 0)) || (await waitForReadableVideos(usablePlan.map((x) => x.path), 0)).length) someGone = true;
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
        try {
          await MediaLibrary.Asset.create(fileUri(video));
          saved = true;
        } catch {
          // Not saved; the share below is still the way out.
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
      // A dismissed share sheet is not a failed video (it resolves),
      // but a share that throws never opened: availability alone used
      // to claim "Video ready" for a video nobody was handed.
      let sharing = await Sharing.isAvailableAsync().catch(() => false);
      // Left during the availability check: the sheet must not pop
      // over the next screen (see VideoHighlights) — discard, and
      // the finally deletes the cut.
      if (!mountedRef.current) {
        delivered = null;
        deliveredRef.current = null;
        return;
      }
      if (sharing) {
        await Sharing.shareAsync(fileUri(video), { mimeType: 'video/mp4', dialogTitle: 'Share video' }).catch(() => {
          sharing = false;
        });
      }
      setNote(
        // Neither saved nor shareable is not "ready", and shareable
        // but not saved says so (see VideoHighlights).
        (saved ? 'Video saved to the gallery.' : sharing ? 'Video ready to share — not saved to the gallery.' : 'Video could not be saved or shared — check gallery permission and free space, then try again.') +
          (someGone ? ' Some recording files could not be read, so those moments are not in it.' : '') +
          (someExcluded ? ' Some moments were not recorded on this phone, so they are not in it.' : '') +
          (stillRecording ? ` ${openPieceNote(ended, true)}` : ''),
      );
    } catch (e) {
      console.warn('highlights failed', e);
      setNote(highlightsFailureText(e instanceof Error ? e.message : ''));
    } finally {
      // Gone by the time this landed (left during the share sheet,
      // say): nobody owns the delivered file's grace period any
      // more, so it goes with the attempts instead of leaking.
      void deleteVideoFiles(attempts.filter((path) => path !== delivered || !mountedRef.current)).catch(() => undefined);
      busyRef.current = null;
      onBusyChange?.(false);
      setBusy(null);
    }
  };

  const big = (key: string, icon: keyof typeof Ionicons.glyphMap, text: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={text} disabled={!!busy || !usable.length} onPress={onPress} style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: c.primary, opacity: !usable.length || (busy && busy !== key) ? 0.45 : pressed ? 0.85 : 1 })}>
      {busy === key ? <ActivityIndicator color="#FFF" /> : <Ionicons name={icon} size={18} color="#FFF" />}
      <Text style={{ color: '#FFF', fontWeight: '800' }}>{text}</Text>
    </Pressable>
  );

  return (
    <Card style={{ gap: space(3) }}>
      <Text style={{ fontWeight: '800', fontSize: 18 }}>Videos</Text>
      <Segmented<Side>
        value={side}
        // Locked while a cut runs: switching sides mid-cut put the
        // spinner on the other side's button (same busy key) and landed
        // the finished note under the wrong list. The ref, not the
        // state: busy lands after render, so a fast cut-then-switch
        // passed the state check before the spinner ever showed.
        onChange={(v) => { if (!busyRef.current) { setSide(v); setNote(null); } }}
        options={[
          { value: 'bat', label: 'Batting' },
          { value: 'bowl', label: 'Bowling' },
        ]}
      />
      {/* eslint-disable react-hooks/refs -- make() reads busyRef only inside the press handler, never during render */}
      <View style={{ flexDirection: 'row', gap: space(3) }}>
        {big('all', 'film', side === 'bat' ? 'Batting highlights' : 'Bowling highlights', () => void make('all', usable, side === 'bat' ? 'batting' : 'bowling'))}
      </View>
      <View style={{ flexDirection: 'row', gap: space(3) }}>
        {big(
          'reel',
          'phone-landscape-outline',
          'Reel (best 5)',
          () => {
            // Pick from moments that can actually be cut: one still in an
            // open piece must not crowd a finished moment out of the reel.
            const cuttable = usable.filter((x) => !inOpenPiece(x.moment, recs.get(x.matchId) ?? []));
            const pick = new Set(reelPick(cuttable.map((x) => x.moment), 5));
            void make('reel', cuttable.filter((x) => pick.has(x.moment)), 'reel');
          },
        )}
      </View>
      {/* eslint-enable react-hooks/refs */}
      {note ? <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text> : null}

      {clips.length === 0 ? (
        <Text style={{ color: c.muted }}>{side === 'bat' ? `No 4s, 6s or dismissals for ${name} yet.` : `No wickets for ${name} yet.`}</Text>
      ) : (
        clips.map((x) => {
          const ok = recorded(x.moment, recs.get(x.matchId) ?? []) && !clipFileGone(x);
          const key = `${x.matchId}-${String(x.moment.index)}`;
          const k = x.moment.kind;
          return (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }}>
              <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: k === 'six' ? c.six : k === 'four' ? c.four : c.danger }}>
                <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 13 }}>{k === 'six' ? '6' : k === 'four' ? '4' : 'W'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700' }}>{label(x, side)}</Text>
                <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>
                  {x.title} · over {x.moment.over}
                </Text>
              </View>
              {ok ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`Clip for over ${x.moment.over}`} disabled={!!busy} onPress={() => void make(key, [x], `clip-${x.moment.over}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: c.surface2, opacity: busy ? 0.6 : 1 }}>
                  {busy === key ? <ActivityIndicator color={c.primary} size="small" /> : <Ionicons name="play-circle" size={18} color={c.primary} />}
                  <Text style={{ fontWeight: '700' }}>Clip</Text>
                </Pressable>
              ) : (
                <Text style={{ color: c.muted, fontSize: 12 }}>{recorded(x.moment, recs.get(x.matchId) ?? []) ? 'File missing' : 'Not recorded'}</Text>
              )}
            </View>
          );
        })
      )}
    </Card>
  );
}
