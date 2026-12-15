import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Linking, Platform, Pressable, Share, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Text } from '@/ui/Text';
import { useLive } from '@/live/useLive';
import { PollCard } from '@/live/PollCard';
import { loadMyVote, saveMyVote, usePollVoteSender, useVoterId } from '@/live/poll';
import { preStartDetails } from '@/live/preStart';
import { tossText } from '@/engine/summary';
import { youTubeArea, youTubeVideoId, youTubeWatchUrl } from '@/live/youtubeEmbed';
import { YouTubePlayer } from '@/live/YouTubePlayer';
import { viewerShareText } from '@/live/viewerShare';
import { liveUrl } from '@/live/links';
import { derivedHighlights } from '@/live/highlightLinks';
import { isScoringFresh } from '@/live/staleness';
import type { SnapshotHighlight } from '@/live/sync';
import { winProbability } from '@/engine/winProb';
import { MatchCentre, type CentreTab } from '@/scoring/MatchCentre';
import { Card, Empty, LiveBadge, Loading, Screen, Segmented, TeamDot } from '@/ui/kit';
import { useOpenClaim } from '@/ui/MatchCards';
import { radius, space, useColors } from '@/ui/tokens';

/** The app's navy (AppHeader, MatchCards) — the pre-start panel's header band. */
const NAVY = '#101B3A';
const GOLD = '#FFC93C';

/** One team in the pre-start face-off: ringed badge in the team's colour, name under it. */
function PreStartTeam({ name, colour, logoUrl }: { name: string; colour: string; logoUrl?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 7 }}>
      <View style={{ borderWidth: 3, borderColor: colour, borderRadius: 999, padding: 3 }}>
        <TeamDot name={name} colour={colour} size={58} logoUrl={logoUrl} />
      </View>
      <Text style={{ fontWeight: '700', fontSize: 14, textAlign: 'center' }} numberOfLines={2}>
        {name}
      </Text>
    </View>
  );
}

/** One labelled row (DAY / TIME / VENUE) in the pre-start details box. */
function DetailRow({
  icon,
  label,
  value,
  first,
}: {
  icon: 'calendar' | 'time' | 'location';
  label: string;
  value: string;
  first: boolean;
}) {
  const c = useColors();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        paddingVertical: space(3),
        borderTopWidth: first ? 0 : 1,
        borderTopColor: c.line,
      }}
    >
      <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={16} color={c.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.2 }}>{label}</Text>
        <Text style={{ color: c.text, fontSize: 14, fontWeight: '700', marginTop: 1 }} numberOfLines={2}>
          {value}
        </Text>
      </View>
    </View>
  );
}

/** Anyone with the link: works in a browser and inside the app. */
function LiveViewer() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const c = useColors();
  const live = useLive(code);
  const [tab, setTab] = useState<CentreTab>('overview');
  // Captured once per mount (lazy init) for the pre-start panel's Aaj/Kal day label.
  const [now] = useState(() => Date.now());
  // One share at a time, Back locked while it runs: this Pressable
  // had no claim at all, so a double tap opened two share sheets.
  const shareBusyRef = useRef(false);
  useBackLayer(() => shareBusyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [shareBusy, setShareBusy] = useState(false);
  const claimOpen = useOpenClaim(); // 35C: Watch/moment external-open double tap
  const goBack = () => { if (shareBusyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  // Viewer poll: this device's voter id, its remembered vote on the current poll,
  // and the way back to the host with a new vote.
  const voterId = useVoterId();
  const voteSender = usePollVoteSender(code);
  const pollId = live.status === 'live' ? live.snapshot.poll?.id : undefined;
  const [myVote, setMyVote] = useState<number | null>(null);
  // Synchronous twin of myVote, keyed by poll: state lands after render,
  // so tapping two options fast cast BOTH votes (the second overwriting
  // the first on the host and in storage) despite vote-once. It also
  // stops the remembered-vote load below from wiping a vote cast while
  // that load was still in flight, which re-opened voting.
  const votedPollRef = useRef<string | null>(null);
  // A new poll means a new vote: forget the old one while rendering (the documented
  // replacement for resetting it in an effect), then load this poll's remembered vote.
  const [prevPollId, setPrevPollId] = useState(pollId);
  if (prevPollId !== pollId) {
    setPrevPollId(pollId);
    setMyVote(null);
  }
  useEffect(() => {
    if (!code || !pollId) return;
    let alive = true;
    void loadMyVote(code, pollId).then((v) => {
      if (!alive || votedPollRef.current === pollId) return;
      if (v !== null) votedPollRef.current = pollId;
      setMyVote(v);
    });
    return () => {
      alive = false;
    };
  }, [code, pollId]);
  const castVote = (option: number) => {
    if (!code || !pollId || !voterId || myVote !== null || votedPollRef.current === pollId) return;
    votedPollRef.current = pollId;
    setMyVote(option);
    void saveMyVote(code, pollId, option);
    voteSender.castVote(pollId, option, voterId);
  };
  // Nothing for two minutes usually means a mistyped code or a scorer who has not started.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 120_000);
    return () => clearTimeout(t);
  }, [code]);
  // A slow clock for the staleness note below: re-checked every minute, so a
  // match abandoned while this page sits open is called out without a reload.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  // Highlights (item 93), derived up here with the other hooks: the scorer's
  // phone publishes the moments with their YouTube seconds inside the
  // snapshot; a snapshot from an older app carries none, so its moments are
  // derived from its events instead — the same list, but with no seconds
  // (this phone cannot know them).
  const liveSnapshot = live.status === 'live' ? live.snapshot : null;
  const derived = useMemo(() => (liveSnapshot ? derivedHighlights(liveSnapshot.setup, liveSnapshot.events) : []), [liveSnapshot]);
  const [embedStart, setEmbedStart] = useState(0);
  // The YouTube video id (item 48), read up here with the other hooks: the
  // snapshot's own watch link carries the broadcast's URL. A player that
  // fails to load falls back to the external Watch button — and a new
  // video (a restarted broadcast) earns a fresh try, reset while rendering
  // like the poll vote above.
  const ytId = youTubeVideoId(liveSnapshot?.watch?.[0]);
  const [embedFailed, setEmbedFailed] = useState(false);
  const [prevYtId, setPrevYtId] = useState(ytId);
  if (prevYtId !== ytId) {
    setPrevYtId(ytId);
    setEmbedFailed(false);
  }

  if (live.status === 'connecting') {
    return (
      <Screen nav="matches">
        <Stack.Screen options={{ headerShown: false }} />
        <Loading title="Connecting…" text={`Getting the score for ${code ?? ''}`} />
      </Screen>
    );
  }
  if (live.status === 'waiting') {
    return (
      <Screen nav="matches">
        <Stack.Screen options={{ headerShown: false }} />
        <Empty
          emoji="⏳"
          title={`Match ${code ?? ''} abhi shuru nahi hua`}
          text={
            slow
              ? 'Nothing for a while. Check the 6-letter code, or ask the scorer if scoring has started and they are online. If the match is finished, its final page only lives while the scorer keeps the match — a deleted match\'s page is gone.'
              : 'The score appears here as soon as the first ball is scored.'
          }
        />
      </Screen>
    );
  }

  const { state, snapshot } = live;
  const watch = snapshot.watch;
  // Abandoned-match honesty (see live/staleness): the scorer's phone stamps
  // the snapshot with its last ball's time; past an hour with no ball, this
  // page says so plainly instead of pulsing LIVE over a frozen score. A
  // snapshot from an older app carries no stamp and simply shows no note.
  const scoringStale = !state.result && snapshot.lastScoringAt != null && !isScoringFresh(snapshot.lastScoringAt, nowMs);
  // The official YouTube player (item 48) plays IN the app on every
  // platform now — an iframe on web, a WebView-hosted player page in the
  // app — tap-to-play, never autoplay, so views and watch time count
  // genuinely for the channel. The external Watch button survives only
  // as the fallback: no embeddable video (e.g. a Facebook-only stream),
  // or a player that failed to load.
  const ytArea = youTubeArea(ytId, Boolean(watch?.[0]), embedFailed);
  const showPlayer = ytArea === 'player';
  // Highlights (item 93): the published list when the snapshot carries one,
  // else the derived list — and only for a YouTube-streamed match at all.
  const momentRows: SnapshotHighlight[] = snapshot.highlights ?? (ytId ? derived : []);
  const openMoment = (m: SnapshotHighlight) => {
    if (!ytId) return;
    if (showPlayer) {
      // Seek the in-app player: a new start reloads it at the moment (the
      // viewer still presses play — no autoplay, as item 48 requires).
      setEmbedStart(m.t ?? 0);
      if (Platform.OS === 'web') window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      if (claimOpen()) void Linking.openURL(youTubeWatchUrl(ytId, m.t));
    }
  };
  // The viewer's WhatsApp share (item 90): score/result text with the
  // YouTube link when this match is streamed there, via the system sheet —
  // the same machinery the organizer's share uses.
  const shareScore = async () => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    setShareBusy(true);
    try {
      await Share.share({ message: viewerShareText(state, liveUrl(code ?? ''), ytId ? (watch?.[0] ?? null) : null, snapshot.events) });
    } catch {
      // Dismissed sheet; nothing to say.
    } finally {
      shareBusyRef.current = false;
      setShareBusy(false);
    }
  };
  // Before the first ball, an early viewer gets the pre-start panel (when and where the
  // match starts); the first ball retires it and the normal live view takes over.
  const preStart = preStartDetails(snapshot, now);
  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={shareBusy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }} numberOfLines={1}>
          {snapshot.setup.teams[0].short} vs {snapshot.setup.teams[1].short}
        </Text>
      </View>
      {/* Match archive (item 44): a finished match's link stays a page — the
          final snapshot is retained on the brokers, so this same screen shows
          the final scorecard under a finished banner instead of going dead.
          It lasts while the retained snapshot does: until the scorer deletes
          the match or the broker drops it. There is no backend copy. */}
      {state.result ? (
        <View style={{ backgroundColor: NAVY, borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: space(3), marginBottom: space(4), gap: 2 }}>
          <Text style={{ color: GOLD, fontWeight: '900', fontSize: 12, letterSpacing: 1.5 }}>🏁 MATCH FINISHED · FINAL PAGE</Text>
          <Text style={{ color: '#FFF', fontWeight: '700', fontSize: 14.5 }}>
            {state.result.kind === 'won'
              ? `${snapshot.setup.teams[state.result.winner].name} won by ${String(state.result.margin)} ${state.result.by === 'runs' ? 'runs' : 'wickets'}${state.result.superOver ? ' (Super Over)' : ''}`
              : state.result.kind === 'tie'
                ? 'Match tied'
                : 'No result'}
          </Text>
          <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12 }}>Is match ka final scorecard — neeche poori scorecard aur summary maujood hai.</Text>
        </View>
      ) : null}
      {preStart ? (
        <View
          style={{
            backgroundColor: c.glass,
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: c.glassEdge,
            overflow: 'hidden',
            shadowColor: c.shadow,
            shadowOpacity: 1,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 6 },
            elevation: 2,
            marginBottom: space(4),
          }}
        >
          {/* Navy band: what state the match is in, and its format. */}
          <View style={{ backgroundColor: NAVY, paddingHorizontal: space(4), paddingVertical: space(3), gap: space(2) }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="hourglass-outline" size={18} color="#FFF" />
              </View>
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 16 }}>Match abhi shuru nahi hua</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: 'rgba(255,255,255,0.72)', fontSize: 12, flex: 1 }}>Pehli ball parte hi score yahin live hoga</Text>
              <View style={{ borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>{preStart.formatText}</Text>
              </View>
            </View>
          </View>
          <View style={{ padding: space(4), gap: space(4) }}>
            {preStart.title ? (
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 18, textAlign: 'center' }} numberOfLines={2}>
                {preStart.title}
              </Text>
            ) : null}
            {/* Face-off: both teams, ringed in their own colours, VS between them. */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <PreStartTeam name={snapshot.setup.teams[0].name} colour={snapshot.teamColours[0]} logoUrl={snapshot.setup.teams[0].logoUrl} />
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', marginTop: 16 }}>
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 13 }}>VS</Text>
              </View>
              <PreStartTeam name={snapshot.setup.teams[1].name} colour={snapshot.teamColours[1]} logoUrl={snapshot.setup.teams[1].logoUrl} />
            </View>
            {/* When and where, one labelled row each — only what was actually planned. */}
            {preStart.dayText || preStart.timeText || preStart.venue ? (
              <View style={{ backgroundColor: c.surface2, borderRadius: radius.lg, paddingHorizontal: space(4) }}>
                {preStart.dayText ? <DetailRow icon="calendar" label="DAY" value={preStart.dayText} first /> : null}
                {preStart.timeText ? <DetailRow icon="time" label="TIME" value={preStart.timeText} first={!preStart.dayText} /> : null}
                {preStart.venue ? <DetailRow icon="location" label="VENUE" value={preStart.venue} first={!preStart.dayText && !preStart.timeText} /> : null}
              </View>
            ) : null}
          </View>
        </View>
      ) : null}
      {/* Before the first ball, the pre-start panel above is the whole screen (FAISAL:
          "ooper wala kafi hai") — the empty live card, score bar and match centre stay
          hidden until play begins, then everything below appears as usual. */}
      {!preStart ? (
      <View style={{ marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <View style={{ gap: space(4) }}>
      {showPlayer && ytId ? <YouTubePlayer key={`${ytId}-${String(embedStart)}`} videoId={ytId} startSeconds={embedStart} onError={() => setEmbedFailed(true)} /> : null}
      {watch && (watch[0] || watch[1]) ? (
        <View style={{ flexDirection: 'row', gap: space(2) }}>
          {watch[0] && !showPlayer ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Watch on YouTube" onPress={() => { if (claimOpen()) void Linking.openURL(watch[0]); }} style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, borderRadius: 999, backgroundColor: '#FF0000', opacity: pressed ? 0.85 : 1 })}>
              <Ionicons name="logo-youtube" size={18} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800' }}>Watch on YouTube</Text>
            </Pressable>
          ) : null}
          {watch[1] ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Watch on Facebook" onPress={() => { if (claimOpen()) void Linking.openURL(watch[1]); }} style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, borderRadius: 999, backgroundColor: '#1877F2', opacity: pressed ? 0.85 : 1 })}>
              <Ionicons name="logo-facebook" size={18} color="#FFF" />
              <Text style={{ color: '#FFF', fontWeight: '800' }}>Watch on Facebook</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {/* The viewer's own share (item 90): the score as a WhatsApp-ready
          message, with the YouTube link when the match is streamed there. */}
      <Pressable accessibilityRole="button" accessibilityLabel={state.result ? 'Share result on WhatsApp' : 'Share score on WhatsApp'} disabled={shareBusy} onPress={() => void shareScore()} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 999, backgroundColor: '#1E7A4C', opacity: shareBusy ? 0.6 : pressed ? 0.85 : 1 })}>
        <Ionicons name="logo-whatsapp" size={18} color="#FFF" />
        <Text style={{ color: '#FFF', fontWeight: '800' }}>{state.result ? 'Share result on WhatsApp' : 'Share score on WhatsApp'}</Text>
      </Pressable>
      {/* Viewer poll, when the host is running one: vote once, then live results. */}
      {snapshot.poll ? <PollCard poll={snapshot.poll} myVote={myVote} onVote={castVote} /> : null}
      {/* Match-up: both sides face to face, with the state of play */}
      <Card style={{ backgroundColor: c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3, gap: space(3) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {state.result ? (
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: 12, letterSpacing: 1.2 }}>RESULT</Text>
          ) : scoringStale ? (
            <Text style={{ color: c.muted, fontWeight: '700', fontSize: 12, letterSpacing: 1.2 }}>UPDATE RUKA HUA</Text>
          ) : live.connected ? (
            <LiveBadge small />
          ) : (
            <Text style={{ color: c.accent, fontWeight: '700', fontSize: 12 }}>Reconnecting…</Text>
          )}
          <Text style={{ color: c.muted, fontSize: 12 }}>{snapshot.setup.overs} overs</Text>
        </View>
        {scoringStale ? (
          <Text style={{ color: c.muted, fontSize: 12.5 }}>Is match ka score kafi der se update nahi hua — lagta hai scoring ruk gayi hai.</Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {[0, 'vs', 1].map((s) => {
            if (s === 'vs') {
              return (
                <Text key="vs" style={{ color: c.muted, fontWeight: '800', fontSize: 13, paddingHorizontal: 6 }}>
                  vs
                </Text>
              );
            }
            const side = s as 0 | 1;
            const team = snapshot.setup.teams[side];
            const inn = state.innings.find((i) => i.batting === side && i.order.length > 0);
            return (
              <View key={side} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
                <TeamDot name={team.name} colour={snapshot.teamColours[side]} size={52} logoUrl={team.logoUrl} />
                <Text style={{ fontWeight: '700', fontSize: 14, textAlign: 'center' }} numberOfLines={2}>
                  {team.name}
                </Text>
                <Text style={{ fontWeight: '800', fontSize: 18 }}>{inn ? `${String(inn.runs)}/${String(inn.wickets)}` : '—'}</Text>
              </View>
            );
          })}
        </View>
        {tossText(state.setup) ? (
          <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center' }} numberOfLines={2}>
            {tossText(state.setup)}
          </Text>
        ) : null}
      </Card>
      {/* No broadcast scoreboard on this page (FAISAL, from his phone: the
          stream bar squeezed into portrait wraps its score and clips the
          batsman pills) — the clean summary card in the Overview tab below
          is the page's score face. The bar itself is untouched where it
          belongs: on the stream. */}
      {/* Win probability during a chase: the simple estimate from engine/winProb,
          labelled as one — a two-colour bar in the teams' own colours. */}
      {(() => {
        const wp = winProbability(state);
        if (!wp) return null;
        const batSide = state.current.batting;
        const bowlSide = batSide === 0 ? 1 : 0;
        return (
          <View style={{ marginBottom: space(3), gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 12.5 }}>
                {snapshot.setup.teams[batSide].short} {wp.batting}%
              </Text>
              <Text style={{ color: c.muted, fontWeight: '700', fontSize: 11, letterSpacing: 1 }}>WIN PROBABILITY · ESTIMATE</Text>
              <Text style={{ color: c.text, fontWeight: '800', fontSize: 12.5 }}>
                {wp.bowling}% {snapshot.setup.teams[bowlSide].short}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', height: 9, borderRadius: 5, overflow: 'hidden', backgroundColor: snapshot.teamColours[bowlSide] }}>
              <View style={{ width: `${String(wp.batting)}%`, backgroundColor: snapshot.teamColours[batSide] }} />
            </View>
          </View>
        );
      })()}
      {/* Highlights (item 93): the match's big moments, each a door into the
          YouTube video at that moment. Only for a YouTube-streamed match —
          the highlights ARE the stream video; there is no server copy. */}
      {momentRows.length ? (
        <View style={{ gap: space(2) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 16 }}>Highlights</Text>
            <View style={{ backgroundColor: GOLD, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
              <Text style={{ color: NAVY, fontWeight: '800', fontSize: 10.5, letterSpacing: 0.6 }}>ON YOUTUBE</Text>
            </View>
          </View>
          <Card style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(2), gap: 2 }}>
            {momentRows.map((m, i) => (
              <Pressable
                key={`${m.over}-${String(i)}`}
                accessibilityRole="button"
                accessibilityLabel={`Watch highlight: ${m.text}`}
                onPress={() => openMoment(m)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: space(2) }}
              >
                <View
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 15,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: m.kind === 'six' ? '#D62828' : m.kind === 'four' ? GOLD : NAVY,
                  }}
                >
                  <Text style={{ color: m.kind === 'four' ? NAVY : '#FFF', fontWeight: '900', fontSize: 13 }}>{m.kind === 'six' ? '6' : m.kind === 'four' ? '4' : 'W'}</Text>
                </View>
                <Text style={{ color: c.muted, fontWeight: '800', fontSize: 12.5, width: 48 }}>{m.over} ov</Text>
                <Text style={{ flex: 1, color: c.text, fontSize: 13.5 }} numberOfLines={2}>
                  {m.text}
                </Text>
                <Ionicons name="play-circle" size={22} color="#FF0000" />
              </Pressable>
            ))}
          </Card>
          <Text style={{ color: c.muted, fontSize: 12 }}>
            {momentRows.some((m) => m.t !== undefined) ? 'Tap a moment to jump straight to it in the video.' : 'Tap a moment to open the video.'}
          </Text>
        </View>
      ) : !ytId && derived.length ? (
        <Text style={{ color: c.muted, fontSize: 12.5 }}>
          📼 Is match ke highlights nahi hain — highlights YouTube stream se bante hain, aur ye match YouTube par stream nahi hua.
        </Text>
      ) : null}
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'overview', label: 'Overview' },
          { value: 'scorecard', label: 'Scorecard' },
          { value: 'commentary', label: 'Commentary' },
        ]}
      />
      <MatchCentre tab={tab} state={state} events={snapshot.events} colours={snapshot.teamColours} />
        </View>
      </View>
      ) : null}
    </Screen>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function LiveViewerRoute() {
  const params = useLocalSearchParams<{ code?: string }>();
  return <LiveViewer key={params.code ?? ''} />;
}
