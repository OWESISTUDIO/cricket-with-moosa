import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, View } from 'react-native';
import { lastAccountProblem } from '@/accounts/errors';
import { loadPlan, savePlan, type LivePlan } from '@/accounts/plan';
import { setVoicePrefs, useVoicePrefs } from '@/scoring/Voice';
import { allRecordingPaths, formatBytes, recordingPaths, totalVideoBytes } from '@/engine/storage';
import { describeImport, exportBackup, importBackup } from '@/store/backup';
import { useMatches } from '@/store/matches';
import { loadStreamKeys } from '@/store/streamKeys';
import { videoFileSizes } from '@/store/videoFiles';
import { AccountsGroup } from '@/team/AccountsCard';
import { sendRecordSettingToCameras } from '@/team/host';
import { useDefaultDesign } from '@/design/defaultDesign';
import { DESIGNS, designParts } from '@/design/themes';
import { useRole, useViewerPrefs } from '@/store/role';
import { setScoreboardSize, useScoreboardSize, type ScoreboardSize } from '@/design/scoreboardSize';
import { APP_VERSION, installUpdate, useUpdate } from '@/update/useUpdate';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Screen } from '@/ui/kit';
import { Choices, Toggle } from '@/ui/SettingsKit';
import { usePro } from '@/pro/license';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

const BLUE = '#1A6FD1';
const GREEN = '#1E9E5A';
const PURPLE = '#6C4BD8';
const ORANGE = '#E8862A';
const GREY = '#6B6B73';

/** Sharp light-blue stadium photo behind the settings, like Home / My Teams. */
const STADIUM = require('../../assets/images/stadium-blue.jpg') as number;

/**
 * Settings groups in the new design language: solid dark section titles, clean white
 * cards with a tight neutral shadow (no coloured glow), and solid dark text for every
 * label, sub-line and value — no faded grey. Same API as the shared SettingsKit
 * Group/Row, kept local here so the shared helper (used by other screens) is untouched.
 */
function Group({ title, children }: { title?: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ marginBottom: space(6) }}>
      {title ? <Text style={{ color: c.text, fontSize: 13, fontWeight: '800', letterSpacing: 1.2, marginBottom: space(2), marginLeft: space(1) }}>{title.toUpperCase()}</Text> : null}
      {/* Outer view carries the shadow (overflow hidden would clip it); the inner view clips the rows to the rounded card. */}
      <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, borderWidth: 1, borderColor: c.line, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
        <View style={{ borderRadius: radius.xl, overflow: 'hidden' }}>{children}</View>
      </View>
    </View>
  );
}

/** A coloured rounded square with a white icon, the row's mark. */
function RowIcon({ name, colour }: { name: keyof typeof Ionicons.glyphMap; colour?: string }) {
  const c = useColors();
  return (
    <View style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: colour ?? c.primary, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={name} size={18} color="#FFFFFF" />
    </View>
  );
}

function Row({
  icon,
  colour,
  title,
  sub,
  right,
  value,
  onPress,
  first,
  below,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  colour?: string;
  title: string;
  sub?: string;
  /** Anything on the right: a switch, a button. */
  right?: ReactNode;
  /** A short current value shown before the chevron. */
  value?: string;
  onPress?: () => void;
  /** The first row in a group has no line above it. */
  first?: boolean;
  /** Something full-width under the title (e.g. a segmented choice). */
  below?: ReactNode;
}) {
  const c = useColors();
  const body = (
    <View style={{ paddingHorizontal: space(4), paddingVertical: 14, gap: below ? 12 : 0, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <RowIcon name={icon} {...(colour ? { colour } : {})} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontWeight: '600', fontSize: 15, color: c.text }}>{title}</Text>
          {sub ? <Text style={{ color: c.text, fontSize: 12, marginTop: 2 }}>{sub}</Text> : null}
        </View>
        {value ? <Text style={{ color: c.text, fontSize: 14, flexShrink: 1 }}>{value}</Text> : null}
        {right}
        {onPress && !right ? <Ionicons name="chevron-forward" size={18} color={c.text} /> : null}
      </View>
      {below ? <View style={{ marginLeft: 44 }}>{below}</View> : null}
    </View>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => ({ backgroundColor: pressed ? c.surface2 : 'transparent' })}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** The organizer's settings: accounts, live defaults, commentary and help. Short words, one line each. */
function OrganizerSettings() {
  const pro = usePro();
  const c = useColors();
  const voice = useVoicePrefs();
  const [plan, setPlan] = useState<LivePlan | null>(null);
  const [backupNote, setBackupNote] = useState<string | null>(null);

  // Updates: the quiet manual check lives here now (Home shows the banner only
  // when the website genuinely lists a newer build — never a standing row).
  const { update, checking, checkForUpdate } = useUpdate();
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  // Synchronous claim for check + install: `installing`/`checking` state
  // lands after render, so a fast double tap opened the no-checksum URL
  // twice, ran two checks, and stacked two blocked alerts.
  const updateBusyRef = useRef(false);
  const onCheckForUpdate = async () => {
    if (updateBusyRef.current) return;
    updateBusyRef.current = true;
    try {
    if (update) {
      // A newer build is already known: this tap installs it (hash-checked first
      // when the publisher included a checksum, exactly as on Home's banner).
      if (!update.sha256) {
        void Linking.openURL(update.url);
        return;
      }
      setInstalling(true);
      const result = await installUpdate(update);
      setInstalling(false);
      if (result.status === 'blocked') {
        Alert.alert(
          result.reason === 'mismatch' ? 'Update blocked' : 'Could not verify update',
          result.reason === 'mismatch'
            ? 'The downloaded file did not match the published checksum, so it was not installed. Please try again later.'
            : 'The update could not be checked before installing, so it was not opened. Check your connection and try again.',
          [{ text: 'OK', onPress: () => markBack() }], // 35C: alert-dismiss fallthrough
        );
      }
      return;
    }
    setCheckNote(null);
    const result = await checkForUpdate();
    if (result.status === 'none') setCheckNote(`You're on the latest version · v${APP_VERSION}`);
    else if (result.status === 'error') setCheckNote('Could not check — tap to try again');
    } finally {
      // 43C: hold the claim a second, like Home/ViewerHome (36C) —
      // the no-checksum path returns synchronously after openURL, so
      // releasing here let the double tap open the browser twice.
      setTimeout(() => { updateBusyRef.current = false; }, 1000);
    }
  };
  const updateSub = update
    ? installing
      ? 'Downloading & checking the file…'
      : `Version ${update.version} is available — tap to install`
    : (checkNote ?? `Version ${APP_VERSION}`);

  // The standing scoreboard design (the Design screen's choice), by name.
  const defaultDesign = useDefaultDesign();
  const designName = DESIGNS.find((d) => d.id === designParts(defaultDesign).style)?.name ?? 'Broadcast';

  // The two roles (phase 8) and the scoreboard size (item 85).
  const { role } = useRole();
  const boardSize = useScoreboardSize();

  // Match videos: the recording files are the one thing that can fill a phone
  // (one full-quality clean recording per match). Settings shows only the
  // summary — the total and how many matches hold videos; watching, saving,
  // sharing and deleting live on the Videos screen the row opens. Sizes are
  // statted when the set of recording files changes, which a deletion there does.
  const allMatches = useMatches();
  const [videoSizes, setVideoSizes] = useState<ReadonlyMap<string, number>>(new Map());
  // JSON-keyed, as the Videos screen keys it: a newline inside a
  // stored path split into two bogus paths here, so that file
  // statted as fragments and the Settings total read 0 for it.
  const videoPathsKey = useMemo(() => JSON.stringify(allRecordingPaths(allMatches)), [allMatches]);
  useEffect(() => {
    let live = true;
    void videoFileSizes(JSON.parse(videoPathsKey) as string[]).then((map) => {
      if (live) setVideoSizes(map);
    });
    return () => {
      live = false;
    };
  }, [videoPathsKey]);
  const videoTotal = totalVideoBytes(allMatches, videoSizes);
  const videoMatchCount = allMatches.filter((m) => recordingPaths(m).length > 0).length;

  // Share and Restore are plain rows (no Button guard): a fast double
  // tap, or Share then Restore, opened two share sheets / two document
  // pickers and could import the same backup twice.
  const backupBusyRef = useRef(false);
  useBackLayer(() => backupBusyRef.current || updateBusyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [backupBusy, setBackupBusy] = useState(false);
  const doBackup = async () => {
    if (backupBusyRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    setBackupNote(null);
    try {
      const text = exportBackup();
      if (Platform.OS === 'web') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        setTimeout(() => URL.revokeObjectURL(a.href), 1000); // 51C: blob URL leaked per download
        a.download = 'cricket-with-moosa-backup.json';
        a.click();
        setBackupNote('Backup file downloaded.');
        return;
      }
      const FS = await import('expo-file-system/legacy');
      const uri = `${FS.cacheDirectory ?? ''}cricket-with-moosa-backup.json`;
      await FS.writeAsStringAsync(uri, text);
      await Sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: 'Matches backup' });
    } catch {
      setBackupNote('Could not make the backup. Try again.');
    } finally {
      backupBusyRef.current = false;
      setBackupBusy(false);
    }
  };

  const doRestore = async () => {
    if (backupBusyRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    setBackupNote(null);
    try {
      const pick = await DocumentPicker.getDocumentAsync({ type: ['application/json', '*/*'], copyToCacheDirectory: true });
      const file = pick.canceled ? null : pick.assets[0];
      if (!file) return;
      const text = Platform.OS === 'web' ? await (await fetch(file.uri)).text() : await (await import('expo-file-system/legacy')).readAsStringAsync(file.uri);
      setBackupNote(describeImport(await importBackup(text)));
    } catch (e) {
      setBackupNote(e instanceof Error ? e.message : 'Could not open the backup.');
    } finally {
      backupBusyRef.current = false;
      setBackupBusy(false);
    }
  };

  useEffect(() => {
    void loadStreamKeys().then(async (k) => setPlan(await loadPlan({ youtube: !!k.youtube.trim(), facebook: !!k.facebook.trim() })));
  }, []);

  const savingPlan = useRef(false);
  const change = async (patch: Partial<LivePlan>) => {
    if (!plan || savingPlan.current) { Alert.alert('Please wait for settings to finish loading or saving.'); return; }
    savingPlan.current=true;
    const next={...plan,...patch,...(patch.record===false?{saveFull:false}:{})};
    try {
      await savePlan(next);
      setPlan(next);
      if (patch.record !== undefined) sendRecordSettingToCameras(patch.record);
    } catch { Alert.alert('Could not apply settings','Check storage and camera connection, then retry.'); }
    finally {savingPlan.current=false;}
  };
  const problem = lastAccountProblem();
  // Back mid-restore left the import finishing into an unmounted screen
  // (its result note never seen) — the poster family's busy-Back lock.
  const goBack = () => { if (backupBusyRef.current || updateBusyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  return (
    <Screen>
      {/* No top bar here at all (FAISAL: the navy AppHeader lives on Home only, and a
          Settings screen carrying its own gear used to stack Settings on Settings). */}
      <Stack.Screen options={{ title: 'Settings', headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={backupBusy || installing} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Settings</Text>
      </View>

      {/* Crisp stadium behind the groups, full opacity in light mode; the fade into the
          page background is short and low (480–560) so the photo stays sharp and no milky
          veil sits over the content. Groups below the photo sit on the page background. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 560 }} cachePolicy="memory-disk" contentFit="cover" />
        <LinearGradient colors={['transparent', c.bg]} style={{ position: 'absolute', top: 480, left: 0, right: 0, height: 80 }} />
        <View>
          <Group title="Pro">
            <Row first icon="star" colour="#D49A00" title={pro.paid ? 'Pro is on' : pro.trial ? 'Free trial chal raha hai' : 'Get Pro'} sub={pro.active && pro.until ? `Until ${new Date(pro.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : '3 din free trial · Live, replays, highlights, all designs'} onPress={() => router.push('/pro' as never)} />
          </Group>

          <Group title="Your role">
            <Row
              first
              icon="people-outline"
              colour={BLUE}
              title="Your role"
              sub={role === 'viewer' ? 'Just Watching — live matches and your team' : 'Match Organizer — the full app'}
              value={role === 'viewer' ? 'Just Watching' : 'Organizer'}
              onPress={() => router.push('/role' as never)}
            />
          </Group>

          <AccountsGroup />

          <Group title="Live">
            <Row first icon="phone-landscape-outline" colour={BLUE} title="Orientation" value="Landscape" />
            <Row icon="sparkles-outline" colour={PURPLE} title="Quality" below={<Choices fill value={String(plan?.quality ?? 1080)} options={[['1080', '1080p'], ['720', '720p']]} onChange={(v) => change({ quality: v === '720' ? 720 : 1080 })} />} />
            <Row icon="speedometer-outline" colour={BLUE} title="Frame rate" sub="60 needs a strong phone; it drops to 30 by itself if the phone cannot keep up" below={<Choices fill value={String(plan?.fps ?? 30)} options={[['30', '30 fps'], ['60', '60 fps']]} onChange={(v) => change({ fps: v === '60' ? 60 : 30 })} />} />
            <Row icon="albums-outline" colour={ORANGE} title="Score bar height" sub="Small ▬  ·  Medium ▰" below={<Choices fill value={plan?.barSize ?? 'small'} options={[['small', 'Small'], ['medium', 'Medium']]} onChange={(v) => change({ barSize: v })} />} />
            <Row icon="expand-outline" colour={ORANGE} title="Overall scoreboard scale" sub="How big the scoreboard itself sits, on the stream and the live page" below={<Choices<ScoreboardSize> fill value={boardSize.size} options={[['small', 'Chhota'], ['normal', 'Normal'], ['large', 'Bara']]} onChange={(v) => void setScoreboardSize(v)} />} />
            <Row icon="color-palette-outline" colour={PURPLE} title="Scoreboard design" sub="How the score looks on the stream" value={designName} onPress={() => router.push('/design' as never)} />
            <Row icon="play-back" title="Instant replay" sub="Pro · Camera records automatically. Check readiness on the camera phone." right={<Toggle value={plan?.record ?? true} onChange={(v) => !v&&plan?.saveFull?Alert.alert('Stop both recordings?', 'Full match video requires Instant replay.',[{text:'Cancel'},{text:'Stop both',onPress:()=>void change({record:false})}]):void change({record:v})} />} />
            <Row icon="download-outline" colour="#1E7A4C" title="Save full match video" sub="Clean camera video to the gallery, about 2 GB an hour" right={<Toggle value={!!plan?.saveFull} onChange={(v) => change({ saveFull: v, ...(v ? { record: true } : {}) })} />} />
            <Row icon="logo-facebook" colour="#1877F2" title="Facebook audience" below={<Choices fill value={plan?.fbPrivacy ?? 'EVERYONE'} options={[['EVERYONE', 'Public'], ['ALL_FRIENDS', 'Friends'], ['SELF', 'Only me']]} onChange={(v) => change({ fbPrivacy: v })} />} />
          </Group>

          <Group title="Commentary">
            <Row first icon="megaphone-outline" title="Voice commentary" right={<Toggle value={voice.on} onChange={(v) => setVoicePrefs({ on: v })} />} />
            {voice.on ? (
              <>
                <Row icon="language-outline" colour={BLUE} title="Language" right={<Choices value={voice.lang} options={[['ur', 'Urdu'], ['en', 'English']]} onChange={(v) => setVoicePrefs({ lang: v })} />} />
                <Row icon="chatbubbles-outline" colour="#E08A1E" title="Style" sub={voice.style === 'short' ? 'One word: Six! Out!' : 'Lively lines with names'} right={<Choices value={voice.style === 'short' ? 'short' : 'full'} options={[['full', 'Full'], ['short', 'Short']]} onChange={(v) => setVoicePrefs({ style: v })} />} />
                <Row icon="list-outline" colour={GREY} title="Every ball" right={<Toggle value={voice.everyBall} onChange={(v) => setVoicePrefs({ everyBall: v })} />} />
                <Row icon="people-outline" colour={ORANGE} title="Crowd sound" right={<Toggle value={voice.crowd} onChange={(v) => setVoicePrefs({ crowd: v })} />} />
              </>
            ) : null}
            <Row icon="mic-circle-outline" colour={PURPLE} title="My voice clips" onPress={() => router.push('/voice' as never)} />
          </Group>

          <Group title="Backup">
            <Row first icon="share-outline" colour={BLUE} title="Share backup" sub="Matches and tournaments as one file" onPress={() => void doBackup()} />
            <Row icon="download-outline" colour={GREEN} title="Restore backup" sub="Adds what is missing, never overwrites" onPress={() => void doRestore()} />
            {backupNote ? (
              <View style={{ padding: space(4) }}>
                <Text style={{ color: c.text, fontSize: 12 }}>{backupNote}</Text>
              </View>
            ) : null}
          </Group>

          <Group title="Storage">
            <Row
              first
              icon="film-outline"
              colour={PURPLE}
              title="Match videos"
              sub={videoMatchCount ? `${String(videoMatchCount)} match${videoMatchCount === 1 ? '' : 'es'} hold videos on this phone` : 'No match videos on this phone'}
              value={formatBytes(videoTotal)}
              onPress={() => router.push('/videos' as never)}
            />
          </Group>

          <Group title="Help">
            <Row first icon="phone-portrait-outline" colour={BLUE} title="Join with another phone" onPress={() => router.push('/join' as never)} />
            <Row icon="logo-facebook" colour="#1877F2" title="Facebook live is private?" onPress={() => void Linking.openURL('https://www.facebook.com/settings/?tab=business_tools')} />
            <Row icon="logo-youtube" colour="#FF0000" title="Turn on YouTube live" onPress={() => void Linking.openURL('https://www.youtube.com/features')} />
            <Row icon="shield-checkmark-outline" colour={GREEN} title="Privacy policy" onPress={() => router.push('/privacy' as never)} />
            <Row icon="document-text-outline" colour={GREEN} title="Terms of use" onPress={() => router.push('/terms' as never)} />
          </Group>

          <Group title="About">
            <Row first icon="refresh" colour={BLUE} title="Check for update" sub={checking ? 'Checking for updates…' : updateSub} onPress={() => void onCheckForUpdate()} />
          </Group>

          {problem ? (
            <Group title="Last problem">
              <View style={{ padding: space(4) }}>
                <Text selectable style={{ color: c.text, fontSize: 12 }}>
                  {new Date(problem.at).toLocaleTimeString()} · {problem.text}
                </Text>
              </View>
            </Group>
          ) : null}

          <Text style={{ color: c.text, fontSize: 12, textAlign: 'center', marginBottom: space(10) }}>Cricket with Moosa</Text>
        </View>
      </View>
    </Screen>
  );
}

/**
 * The viewer's settings (phase 8 polish): the same screen furniture — stadium,
 * white groups, coloured row icons — but ONLY a watcher's rows: his role, his
 * followed team, the privacy policy and the update check. No Pro, no stream
 * accounts, no Live/camera/scoring settings, no backup or videos: none of
 * that exists in his app.
 */
function ViewerSettings() {
  const c = useColors();
  const { role } = useRole();
  const prefs = useViewerPrefs();

  // The same quiet update check the organizer's About group carries.
  const { update, checking, checkForUpdate } = useUpdate();
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const updateBusyRef = useRef(false);
  useBackLayer(() => updateBusyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const onCheckForUpdate = async () => {
    if (updateBusyRef.current) return;
    updateBusyRef.current = true;
    try {
    if (update) {
      if (!update.sha256) {
        void Linking.openURL(update.url);
        return;
      }
      setInstalling(true);
      const result = await installUpdate(update);
      setInstalling(false);
      if (result.status === 'blocked') {
        Alert.alert(
          result.reason === 'mismatch' ? 'Update blocked' : 'Could not verify update',
          result.reason === 'mismatch'
            ? 'The downloaded file did not match the published checksum, so it was not installed. Please try again later.'
            : 'The update could not be checked before installing, so it was not opened. Check your connection and try again.',
          [{ text: 'OK', onPress: () => markBack() }], // 35C: alert-dismiss fallthrough
        );
      }
      return;
    }
    setCheckNote(null);
    const result = await checkForUpdate();
    if (result.status === 'none') setCheckNote(`You're on the latest version · v${APP_VERSION}`);
    else if (result.status === 'error') setCheckNote('Could not check — tap to try again');
    } finally {
      // 43C: hold the claim a second, like Home/ViewerHome (36C) —
      // the no-checksum path returns synchronously after openURL, so
      // releasing here let the double tap open the browser twice.
      setTimeout(() => { updateBusyRef.current = false; }, 1000);
    }
  };
  const updateSub = update
    ? installing
      ? 'Downloading & checking the file…'
      : `Version ${update.version} is available — tap to install`
    : (checkNote ?? `Version ${APP_VERSION}`);

  const teamSub = prefs.followCode
    ? prefs.myName
      ? `Following team ${prefs.followCode} · You are ${prefs.myName}`
      : `Following team ${prefs.followCode} — tap to open its page`
    : 'Follow a team for its record, fixtures, results and your stats';
  const goBack = () => { if (updateBusyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Settings', headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={installing} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Settings</Text>
      </View>

      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 560 }} cachePolicy="memory-disk" contentFit="cover" />
        <LinearGradient colors={['transparent', c.bg]} style={{ position: 'absolute', top: 480, left: 0, right: 0, height: 80 }} />
        <View>
          <Group title="Your role">
            <Row
              first
              icon="people-outline"
              colour={BLUE}
              title="Your role"
              sub={role === 'viewer' ? 'Just Watching — live matches and your team' : 'Match Organizer — the full app'}
              value={role === 'viewer' ? 'Just Watching' : 'Organizer'}
              onPress={() => router.push('/role' as never)}
            />
          </Group>

          <Group title="My Team">
            <Row first icon="people" colour="#1E7A4C" title="My Team" sub={teamSub} onPress={() => router.push('/viewer/team' as never)} />
          </Group>

          <Group title="Help">
            <Row first icon="shield-checkmark-outline" colour={GREEN} title="Privacy policy" onPress={() => router.push('/privacy' as never)} />
            <Row icon="document-text-outline" colour={GREEN} title="Terms of use" onPress={() => router.push('/terms' as never)} />
          </Group>

          <Group title="About">
            <Row first icon="refresh" colour={BLUE} title="Check for update" sub={checking ? 'Checking for updates…' : updateSub} onPress={() => void onCheckForUpdate()} />
          </Group>

          <Text style={{ color: c.text, fontSize: 12, textAlign: 'center', marginBottom: space(10) }}>Cricket with Moosa</Text>
        </View>
      </View>
    </Screen>
  );
}

/**
 * Settings is one route wearing two faces: the organizer's full screen above,
 * untouched, and the viewer's short one. The role decides — a watcher never
 * sees a stream, camera or creation setting.
 */
export default function Settings() {
  const { role } = useRole();
  return role === 'viewer' ? <ViewerSettings /> : <OrganizerSettings />;
}
