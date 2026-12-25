import { Ionicons } from '@expo/vector-icons';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { OpenAbsorb } from '@/ui/Sheet';
import { Choices, Group, Row, Toggle as RowToggle } from '@/ui/SettingsKit';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/ui/Text';
import { summaryText, tossText } from '@/engine/summary';
import { liveUrl, overlayUrl } from '@/live/links';
import { PotmCard } from '@/scoring/PotmCard';
import { ScoreHeader } from '@/scoring/ScoreHeader';
import { ScoringPanel } from '@/scoring/ScoringPanel';
import { ShareImages } from '@/scoring/ShareImage';
import { TeamSheet } from '@/team/TeamSheet';
import { OwnerLivePanel } from '@/team/OwnerLivePanel';
import { record, setLiveSession, stateOf, useMatch } from '@/store/matches';
import { loadPlan, youTubeToken } from '@/accounts/auth';
import { serializeSessions } from '@/accounts/prepare';
import { scheduleYouTube, streamTitle } from '@/accounts/youtubeApi';
import { MatchCentre } from '@/scoring/MatchCentre';
import { MatchPlayers } from '@/scoring/MatchPlayers';
import { setVoicePrefs, useVoiceCommentary, useVoicePrefs } from '@/scoring/Voice';
import { QrCode } from '@/ui/QrCode';
import { DEFAULT_RULES, type MatchEvent, type MatchSetup } from '@/engine/types';
import { Backdrop, Button, Empty, Screen, Segmented } from '@/ui/kit';
import { useOpenClaim } from '@/ui/MatchCards';
import { radius, space, useColors } from '@/ui/tokens';

const NO_EVENTS: MatchEvent[] = [];
const EMPTY_SETUP: MatchSetup = { id: '', title: '', overs: 1, battingFirst: 0, rules: DEFAULT_RULES, teams: [{ name: '', short: '', players: [] }, { name: '', short: '', players: [] }] };

/** Scoring only: the full keypad with no camera. "Live camera" switches to live + scoring. */
function Scoring() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const match = useMatch(id);
  const state = useMemo(() => (match ? stateOf(match) : null), [match]);
  const [note, setNote] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  // Synchronous twin: a fast double-tap used to create two scheduled broadcasts.
  const schedulingRef = useRef(false);
  // One navigation claim for the header and the More sheet: a fast
  // double tap on Back popped two screens, on Live camera / Edit /
  // Players / Highlights pushed the screen twice, and on a share row
  // opened two share sheets — the sheet closes on the first tap but
  // its rows stay tappable through the closing animation.
  const claimNav = useOpenClaim();
  useBackLayer(() => !claimNav.peek()); // 49C: hardware back honours the same busy lock as in-screen Back
  const endingRef = useRef(false);
  // 43C: latest event count for the End-match dialog's stale check
  // (its closure captures the match as it was when asked).
  const eventsLengthRef = useRef(0);
  useEffect(() => { eventsLengthRef.current = match?.events.length ?? 0; }, [match?.events.length]);
  // 44C: same-length remote edits move no count — the dialog's stale
  // check compares the exact event list it was asked over.
  const eventsContextRef = useRef('');
  useEffect(() => { eventsContextRef.current = match ? `${match.setup.id}|${JSON.stringify(match.events)}` : ''; }, [match]);
  // One share/copy across the More rows, QR and OBS dialogs: each
  // surface claimed only itself (nav claim / Button), so closing one
  // and tapping another share opened a second sheet over the first.
  const shareBusyRef = useRef(false);
  // No Balls/commentary tab here (FAISAL, 2026-12-07: alongside scoring and
  // the scorecard it earned nothing) — commentary still lives on the live
  // viewer page, where the audience reads it.
  const [tab, setTab] = useState<'scoring' | 'scorecard' | 'players'>('scoring');
  const [qrOpen, setQrOpen] = useState(false);
  const [obsOpen, setObsOpen] = useState(false);
  const [obsCopied, setObsCopied] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [imagesOpen, setImagesOpen] = useState(false);
  const params = useLocalSearchParams<{ team?: string }>();
  const [teamOpen, setTeamOpen] = useState(params.team === '1');
  const voice = useVoicePrefs();
  useVoiceCommentary(match?.setup ?? EMPTY_SETUP, match?.events ?? NO_EVENTS);

  if (!match || !state) {
    return (
      <Screen>
        <Empty emoji="🔎" title="Match not found" text="It may have been deleted." action={<Button title="Back" onPress={() => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); }} />} />
      </Screen>
    );
  }

  const copyObs = async () => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    const url = overlayUrl(match.liveCode);
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setObsCopied(true);
      } else {
        await Share.share({ message: url });
      }
    } catch {
      setNote(`Link: ${url}`);
    } finally {
      shareBusyRef.current = false;
    }
  };

  const shareText = async (message: string) => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    try {
      await Share.share({ message });
    } catch {
      // Dismissed sheet; nothing to say.
    } finally {
      shareBusyRef.current = false;
    }
  };

  const share = async () => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    const url = liveUrl(match.liveCode);
    const text = `${match.setup.title} — live score: ${url}`;
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setNote('Link copied. Send it on WhatsApp.');
      } else {
        await Share.share({ message: text });
      }
    } catch {
      setNote(`Could not share. The code is ${match.liveCode}`);
    } finally {
      shareBusyRef.current = false;
    }
  };

  // Schedule the YouTube stream ahead of time (item 66): the broadcast is
  // created now with the planned start, viewers can set a reminder on the
  // watch link, and going live later resumes THIS broadcast (the camera's
  // existing resume path reads the saved session). Needs the planned day —
  // without it there is no honest start time to give YouTube.
  const scheduleStream = async () => {
    if (scheduling || schedulingRef.current) return;
    if (match.scheduledDay == null) {
      setNote('Pehle is match ka din aur time set karen (Edit match) — phir stream schedule hoga.');
      setMoreOpen(false);
      return;
    }
    const day = new Date(match.scheduledDay);
    const [hh, mm] = (match.scheduledTime ?? '15:00').split(':').map((x) => parseInt(x, 10) || 0);
    day.setHours(hh, mm, 0, 0);

    if (day.getTime() <= Date.now()) {
      // A past start time is refused by YouTube with a generic error that read
      // as "account not connected". Say the real reason instead.
      setNote('Match ka time guzar chuka hai — Edit match mein aane wala din/time set karen, phir stream schedule karen.');
      setMoreOpen(false);
      return;
    }
    schedulingRef.current = true;
    setScheduling(true);
    try {
      const session = await scheduleYouTube(await youTubeToken(), {
        title: streamTitle(match.setup),
        // Honour the destination sheet's Who-can-watch choice; hardcoding
        // public silently published a stream the scorer set to Link-only.
        privacy: (await loadPlan({ youtube: false, facebook: false })).privacy,
        startTime: day.toISOString(),
      });
      // Merge, never replace: a saved Facebook session must survive scheduling.
      await setLiveSession(match.setup.id, { ...match.liveSession, ...serializeSessions([session]) });
      setNote(`YouTube stream schedule ho gaya ✓ Watch link: ${session.watchUrl} — viewers reminder set kar sakte hain.`);
    } catch {
      setNote('YouTube stream schedule nahi ho saka — YouTube account connected hai? Live streaming enabled hai? Phir try karen.');
    } finally {
      schedulingRef.current = false;
      setScheduling(false);
      setMoreOpen(false);
    }
  };

  const endMatch = () => {
    if (state.result || endingRef.current) return;
    endingRef.current = true;
    const askedAtLength = match.events.length;
    const askedContext = eventsContextRef.current;
    const release = () => { endingRef.current = false; };
    // Settled once, and the claim is held until the record lands:
    // releasing in go() let a second End dialog queue behind the
    // first while its record was still in flight.
    let settled = false;
    const go = () => {
      if (settled) return;
      settled = true;
      markBack(); // 35C: alert-dismiss fallthrough
      // 43C: a remote ball/result while the dialog sat open made
      // this confirm abandon a match that had moved on (or already
      // finished). Refuse visibly instead.
      if (eventsLengthRef.current !== askedAtLength || eventsContextRef.current !== askedContext) {
        setNote('The score changed on another phone — check it, then tap End match again.');
        release();
        return;
      }
      void record(match.setup.id, { type: 'end-innings', reason: 'abandoned' }).then(release, release);
    };
    const cancel = () => { if (!settled) { settled = true; markBack(); release(); } };
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm('End this match now with no result?')) go();
      else cancel();
      return;
    }
    Alert.alert('End match?', 'The match stops now with no result.', [
      { text: 'Cancel', style: 'cancel', onPress: cancel },
      { text: 'End match', style: 'destructive', onPress: go },
    ], { onDismiss: cancel });
  };

  const sheetRows: { key: string; icon: keyof typeof Ionicons.glyphMap; colour: string; label: string; sub: string; onPress: () => void }[] = [
    { key: 'link', icon: 'link', colour: '#2F6FE4', label: 'Live score link', sub: 'Anyone can follow the score', onPress: () => void share() },
    { key: 'qr', icon: 'qr-code', colour: '#101B3A', label: 'QR code', sub: 'Scan to follow the score', onPress: () => setQrOpen(true) },
    ...(match.events.every((e) => e.type !== 'ball') && !state.result
      ? [
          match.liveSession?.yt
            ? {
                key: 'ytsched',
                icon: 'logo-youtube' as const,
                colour: '#FF0000',
                label: 'YouTube stream scheduled ✓',
                sub: 'Tap to share the watch link — viewers can set a reminder',
                onPress: () => void shareText(`Watch live: ${match.liveSession?.yt?.watchUrl ?? ''}`),
              }
            : {
                key: 'ytsched',
                icon: 'logo-youtube' as const,
                colour: '#FF0000',
                label: 'Schedule YouTube stream',
                sub: 'Create the broadcast now — viewers set reminders, you go live on it later',
                onPress: () => void scheduleStream(),
              },
        ]
      : []),
    { key: 'obs', icon: 'desktop', colour: '#6C4BD8', label: 'OBS / Streamlabs', sub: 'Score overlay for a computer stream', onPress: () => setObsOpen(true) },
    { key: 'images', icon: 'images', colour: '#E08A1E', label: 'Scorecard images', sub: 'Summary and both innings', onPress: () => setImagesOpen(true) },
    { key: 'text', icon: 'logo-whatsapp', colour: '#1E7A4C', label: 'Text summary', sub: 'Score and key moments as text', onPress: () => void shareText(summaryText(state, liveUrl(match.liveCode), match.events)) },
    // Highlights inside the match only (FAISAL, 2026-12-21): no separate
    // Highlights button/icon anywhere else — tap a match, then this row.
    { key: 'highlights', icon: 'film', colour: '#E08A1E', label: 'Highlights', sub: 'Big moments of this match', onPress: () => router.push({ pathname: '/highlights/[id]' as never, params: { id: match.setup.id } }) },
    { key: 'edit', icon: 'create', colour: c.primary, label: 'Edit match', sub: 'Overs, player names, any ball', onPress: () => router.push(`/edit/${match.setup.id}` as never) },
    { key: 'players', icon: 'people', colour: '#2F6FE4', label: 'Players', sub: 'Rename or add', onPress: () => router.push({ pathname: '/players/[id]', params: { id: match.setup.id } }) },
    { key: 'end', icon: 'stop-circle', colour: '#8A8A93', label: 'End match', sub: 'Stop it with no result (started by mistake)', onPress: () => endMatch() },
    { key: 'phone', icon: 'phone-portrait', colour: '#101B3A', label: 'Second phone', sub: match.team ? 'On: code and camera' : 'One phone films, one scores', onPress: () => setTeamOpen(true) },
  ];

  return (
    <View style={{ flex: 1 }}>
      <Backdrop />
      {/* FAISAL (2026-12-12): no team-name/LIVE header card — minimal row only. */}
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: insets.top + 4, paddingHorizontal: space(3), maxWidth: 720, width: '100%', alignSelf: 'center' }}>
        <HeaderIcon name="arrow-back" label="Back" onPress={() => { if (!claimNav.peek()) return; if (!claimBack()) return; claimNav(); if (router.canGoBack()) router.back(); else router.replace('/'); }} />
        <View style={{ flex: 1 }} />
        {state.result ? null : <HeaderIcon name="videocam" label="Live camera" onPress={() => { if (claimNav()) router.push(`/camera/${match.setup.id}`); }} />}
        <HeaderIcon name="ellipsis-horizontal" label="More" onPress={() => { if (!schedulingRef.current) setMoreOpen(true); }} />
      </View>
      {tab === 'scoring' ? (
        // Design 1 (FAISAL 2026-12-12): score, then the scoring pad, then
        // Graphics / Ads / Settings sections below in the scroll.
        // No bottom tab bar; a little scroll is fine.
        <ScrollView contentContainerStyle={{ padding: space(3), gap: space(3), maxWidth: 720, width: '100%', alignSelf: 'center', paddingBottom: space(8) }} keyboardShouldPersistTaps="handled">
          {note ? <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text> : null}
          {/* Tabs on TOP on every screen (FAISAL, 2026-12-14): scoring had
              them at the bottom, scorecard/players at the top. */}
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'scoring', label: 'Scoring' },
              { value: 'scorecard', label: 'Scorecard' },
              { value: 'players', label: 'Players' },
            ]}
          />
          <ScoreHeader match={match} state={state} compact />
          {/* The pad gets a fixed height so its keys fill it; a picker/result
              renders inline at full height instead (FAISAL, 2026-12-14: the
              strike picker was clipped inside this box in a dark frame). */}
          {/* Keyed by phase (FAISAL, 2026-12-15): picker -> pad must mount
              fresh, or the pad keeps the picker's tall layout and spills
              past this box over the panel below (remote scorer, every over). */}
          {/* Fixed pad-box height in EVERY phase (FAISAL, 2026-12-18):
              the bowler/batter picker used to replace the pad at its
              own height, pushing the graphics buttons below down —
              then the pad returned and they jumped back up. The
              picker now floats inside this same box (own scroll for
              a long player list), so the graphics below never move. */}
          <View key={`padbox-${state.result ? 'result' : state.current.needs ?? 'pad'}`} style={{ height: 260, marginTop: -6, flexShrink: 0, overflow: state.result || state.current.needs ? 'visible' : 'hidden', zIndex: state.result || state.current.needs ? 10 : undefined, elevation: state.result || state.current.needs ? 10 : undefined }}>
            <ScoringPanel key={`${match.setup.id}-${state.result ? 'result' : state.current.needs ?? 'pad'}`} match={match} state={state} split floatPickers shiftKey={note ?? ''} />
          </View>
          {match.team?.ownerRole === 'score' ? <OwnerLivePanel key={match.setup.id} matchId={match.setup.id} sections /> : null}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={{ padding: space(4), gap: space(4), maxWidth: 720, width: '100%', alignSelf: 'center' }}>
          {note ? <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text> : null}
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'scoring', label: 'Scoring' },
              { value: 'scorecard', label: 'Scorecard' },
              { value: 'players', label: 'Players' },
            ]}
          />
          {tab === 'players' ? (
            <MatchPlayers match={match} state={state} />
          ) : (
            <>
              <PotmCard state={state} />
              <MatchCentre tab={tab} state={state} events={match.events} colours={match.teamColours} />
            </>
          )}
          <Text style={{ color: c.muted, textAlign: 'center', fontSize: 12, marginTop: space(2) }}>
            {tossText(match.setup) ? `${tossText(match.setup) ?? ''} · ` : ''}Live code {match.liveCode}
          </Text>
        </ScrollView>
      )}
      {/* Close stamps the nav claim and the closing sheet takes no
          taps: Close-then-a-row through the slide-out shared/pushed/
          ended what the scorer had just cancelled. */}
      <Modal visible={moreOpen} transparent animationType="slide" onRequestClose={() => { claimNav(); markBack(); setMoreOpen(false); }}>
        <View pointerEvents={moreOpen ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.5)', justifyContent: 'flex-end' }}>
          <Pressable accessibilityLabel="Close" onPress={() => { claimNav(); markBack(); setMoreOpen(false); }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
          <View style={{ backgroundColor: c.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '88%', maxWidth: 720, width: '100%', alignSelf: 'center', overflow: 'hidden' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(5), paddingTop: space(4), paddingBottom: space(2) }}>
              <Text style={{ fontWeight: '800', fontSize: 19, flex: 1 }}>Match</Text>
              <Pressable onPress={() => { claimNav(); markBack(); setMoreOpen(false); }} hitSlop={10} accessibilityLabel="Close">
                <Ionicons name="close" size={26} color={c.muted} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ paddingHorizontal: space(4), paddingBottom: space(10), paddingTop: space(2) }}>
              {/* Grouped like Settings: share, pictures and text, the match itself, the voice. */}
              {/* eslint-disable-next-line react-hooks/refs -- claimNav/schedulingRef are read inside the rows' press handlers, never during render. */}
              {SHEET_GROUPS.map((g) => (
                <Group key={g.title} title={g.title}>
                  {g.keys.map((k, i) => {
                    const r = sheetRows.find((x) => x.key === k);
                    if (!r) return null;
                    return (
                      <Row
                        key={r.key}
                        first={i === 0}
                        icon={r.icon}
                        colour={r.colour}
                        title={r.label}
                        sub={r.sub}
                        onPress={() => {
                          if (!claimNav()) return;
                          setMoreOpen(false);
                          r.onPress();
                        }}
                      />
                    );
                  })}
                </Group>
              ))}
              <Group title="Voice commentary">
                <Row first icon="megaphone-outline" colour="#E08A1E" title="Commentary" right={<RowToggle value={voice.on} onChange={(v) => setVoicePrefs({ on: v })} />} />
                {voice.on ? (
                  <>
                    <Row icon="language-outline" colour="#2F6FE4" title="Language" right={<Choices value={voice.lang} options={[['ur', 'Urdu'], ['en', 'English']]} onChange={(v) => setVoicePrefs({ lang: v })} />} />
                    <Row icon="chatbubbles-outline" colour="#E08A1E" title="Style" sub={voice.style === 'short' ? 'One word: Six! Out!' : 'Lively lines with names'} right={<Choices value={voice.style === 'short' ? 'short' : 'full'} options={[['full', 'Full'], ['short', 'Short']]} onChange={(v) => setVoicePrefs({ style: v })} />} />
                    <Row icon="repeat-outline" colour="#6C4BD8" title="Every ball" sub="Off: only 4s, 6s and wickets" right={<RowToggle value={voice.everyBall} onChange={(v) => setVoicePrefs({ everyBall: v })} />} />
                    <Row icon="people-outline" colour="#1E7A4C" title="Crowd cheer" right={<RowToggle value={voice.crowd} onChange={(v) => setVoicePrefs({ crowd: v })} />} />
                  </>
                ) : null}
                <Row icon="mic-outline" colour={c.primary} title="Record my voice" sub="Your own words for each moment" onPress={() => { if (!claimNav()) return; setMoreOpen(false); router.push('/voice' as never); }} />
              </Group>
            </ScrollView>
          </View>
          {/* 44C: the row set shifts under an open sheet — the first
              remote ball removes the Schedule row, a saved session
              swaps its label, voice rows expand — pulling End match
              up into a tap aimed at the row above. Re-arm the absorb
              on the row-set/voice key, like the camera sheets. */}
          <OpenAbsorb key={`${match.events.some((e) => e.type === 'ball') ? 'ball' : ''}|${match.liveSession?.yt ? 'yt' : ''}|${state.result ? 'result' : ''}|${voice.on ? 'voice' : ''}`} open={moreOpen} />
        </View>
      </Modal>
      <Modal visible={obsOpen} transparent animationType="fade" onRequestClose={() => { markBack(); setObsOpen(false); }}>
        <View pointerEvents={obsOpen ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.72)', alignItems: 'center', justifyContent: 'center', padding: space(5) }}>
          <Pressable accessibilityLabel="Close" onPress={() => { markBack(); setObsOpen(false); }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
          <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space(6), gap: space(3), maxWidth: 460, width: '100%', shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
            <Text style={{ fontWeight: '800', fontSize: 20 }}>Score in OBS / Streamlabs</Text>
            <Text style={{ color: c.muted }}>Only the score bar shows; the rest is transparent. Keep scoring in this app.</Text>
            <View style={{ backgroundColor: c.surface2, borderRadius: radius.md, padding: space(3) }}>
              <Text selectable style={{ fontWeight: '700', fontSize: 13 }}>{overlayUrl(match.liveCode)}</Text>
            </View>
            <Button title={obsCopied ? 'Copied' : Platform.OS === 'web' ? 'Copy link' : 'Share link'} icon={<Ionicons name="copy" size={18} color="#FFFFFF" />} onPress={() => copyObs()} />
            <View style={{ gap: 6 }}>
              {[
                '1. In OBS / Streamlabs press + → "Browser Source"',
                '2. Paste this link as the URL',
                '3. Set width 1280, height 720',
                '4. For the score at the top, add ?pos=top to the link',
              ].map((s) => (
                <Text key={s} style={{ color: c.text, fontSize: 14 }}>
                  {s}
                </Text>
              ))}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => { markBack(); setObsOpen(false); }} style={{ alignSelf: 'center', padding: 6 }}>
              <Text style={{ color: c.muted, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </View>
          <OpenAbsorb open={obsOpen} />
        </View>
      </Modal>
      <TeamSheet match={match} visible={teamOpen} onClose={() => setTeamOpen(false)} />
      <ShareImages visible={imagesOpen} onClose={() => setImagesOpen(false)} state={state} colours={match.teamColours} link={liveUrl(match.liveCode)} />
      <Modal visible={qrOpen} transparent animationType="fade" onRequestClose={() => { markBack(); setQrOpen(false); }}>
        <View pointerEvents={qrOpen ? 'auto' : 'none'} style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.72)', alignItems: 'center', justifyContent: 'center', padding: space(5) }}>
          <Pressable accessibilityLabel="Close" onPress={() => { markBack(); setQrOpen(false); }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
          <View style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space(6), alignItems: 'center', gap: space(3), maxWidth: 380, width: '100%', shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
            <Text style={{ fontWeight: '800', fontSize: 20 }}>Scan to follow live</Text>
            <Text style={{ color: c.muted, textAlign: 'center' }}>Point a phone camera at the QR to open the score.</Text>
            <QrCode value={liveUrl(match.liveCode)} size={240} />
            <Text style={{ fontWeight: '800', fontSize: 22, letterSpacing: 3 }}>{match.liveCode}</Text>
            <Button title="Share link" icon={<Ionicons name="share-social" size={18} color="#FFFFFF" />} onPress={() => share()} />
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => { markBack(); setQrOpen(false); }} style={{ padding: 6 }}>
              <Text style={{ color: c.muted, fontWeight: '600' }}>Close</Text>
            </Pressable>
          </View>
          <OpenAbsorb open={qrOpen} />
        </View>
      </Modal>
    </View>
  );
}

const SHEET_GROUPS = [
  { title: 'Share', keys: ['link', 'qr', 'obs'] },
  { title: 'Pictures and text', keys: ['images', 'highlights', 'text'] },
  { title: 'Match', keys: ['edit', 'players', 'phone', 'end'] },
];

function HeaderIcon({ name, label, onPress, active }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; active?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? c.primarySoft : pressed ? c.surface2 : 'transparent' })}
    >
      <Ionicons name={name} size={22} color={active ? c.primary : c.text} />
    </Pressable>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function ScoringRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <Scoring key={params.id ?? ''} />;
}
