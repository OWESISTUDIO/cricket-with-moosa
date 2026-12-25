import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useRef } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import { scoreModel } from '@/design/scoreModel';
import { inningsQuotaOvers, oversText, wonByText } from '@/engine/replay';
import { tossPending } from '@/engine/toss';
import type { MatchState } from '@/engine/types';
import { deleteMatch, startMatch, stateOf, type StoredMatch } from '@/store/matches';
import { TeamDot } from '@/ui/kit';
import { markBack } from '@/ui/backClaim';
import { Squish } from '@/ui/Motion';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

const GOLD = '#FFC93C';
const NAVY = '#101B3A';

// One delete dialog (and delete) per match: the card's 1 s open claim
// expired while the dialog/delete ran, so the card being deleted
// could be opened, or a second dialog queued behind the first.
const deletingIds = new Set<string>();

/** Delete needs a confirmation; on the web the browser's own confirm box is used. */
export function askDelete(id: string, title: string): void {
  if (deletingIds.has(id)) return;
  deletingIds.add(id);
  let settled = false;
  const go = () => {
    if (settled) return;
    settled = true;
    markBack(); // 35C: alert-dismiss fallthrough
    void deleteMatch(id).then(
      () => deletingIds.delete(id),
      () => deletingIds.delete(id),
    );
  };
  const cancel = () => { if (!settled) { settled = true; markBack(); deletingIds.delete(id); } };
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`Delete "${title}"? This cannot be undone.`)) go();
    else cancel();
    return;
  }
  Alert.alert('Delete match?', `"${title}" and its score will be deleted for good.`, [
    { text: 'Cancel', style: 'cancel', onPress: cancel },
    { text: 'Delete', style: 'destructive', onPress: go },
  ], { onDismiss: cancel });
}

export const scoreOf = (m: StoredMatch, st: MatchState, side: 0 | 1) => {
  const inn = st.innings.find((i) => i.batting === side && i.order.length > 0);
  return inn ? { runs: `${String(inn.runs)}/${String(inn.wickets)}`, overs: oversText(inn.legalBalls, m.setup.rules.ballsPerOver) } : null;
};

export function resultLine(m: StoredMatch, st: MatchState): string {
  const r = st.result;
  if (!r) return '';
  if (r.kind === 'won') return wonByText(st) ?? '';
  return r.kind === 'tie' ? 'Match tied' : 'No result';
}

/**
 * One open claim per card, shared by the card and every button nested in
 * it: a fast double tap (or Score-then-card, poster-then-card, and on web
 * a nested button's click bubbling to the card) pushed two screens, so
 * Back landed on a duplicate. ScheduledCard got this in Pass 24; the
 * live/result/list cards still pushed unguarded. Exported for the other
 * cards with buttons nested in them (team rows, directory cards).
 */
export function useOpenClaim() {
  const lastOpenRef = useRef(0);
  /* eslint-disable react-hooks/purity -- claim/peek run from tap handlers, never during render. */
  const claim = () => {
    if (Date.now() - lastOpenRef.current < 1000) return false;
    lastOpenRef.current = Date.now();
    return true;
  };
  // 43C: peek without consuming, for handlers that must pass TWO
  // claims (the match screen's Back: this + the global Back claim).
  // Claiming one first ate it when the second then refused, so the
  // retry was dead for a second though nothing had happened.
  claim.peek = () => Date.now() - lastOpenRef.current >= 1000;
  /* eslint-enable react-hooks/purity */
  return claim;
}

/** A live match, broadcast style: the batting side's colour, the score big, this over, actions. */
export function LiveCard({ m, width, compact, onLongPress, selected }: { m: StoredMatch; width: number | '100%'; compact?: boolean; onLongPress?: () => void; selected?: boolean }) {
  const claimOpen = useOpenClaim();
  const openMatch = () => { if (claimOpen()) router.push(`/match/${m.setup.id}`); };
  const st = stateOf(m);
  const inn = st.current;
  const started = inn.order.length > 0;
  const names = new Map(m.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const bat = (id?: string | null) => {
    const b = inn.batters.find((x) => x.player === id);
    return b ? `${names.get(b.player) ?? ''} ${String(b.runs)}${b.out ? '' : '*'} (${String(b.balls)})` : '';
  };
  const batters = [bat(inn.striker), bat(inn.nonStriker)].filter(Boolean).join('   ·   ');
  const bpo = m.setup.rules.ballsPerOver;
  const crr = inn.legalBalls ? ((inn.runs * bpo) / inn.legalBalls).toFixed(2) : '0.00';
  const target = st.target;
  const need = target ? target - inn.runs : null;
  const left = inningsQuotaOvers(st, inn) * bpo - inn.legalBalls;
  const sides: (0 | 1)[] = [m.setup.battingFirst, m.setup.battingFirst === 0 ? 1 : 0];
  const chips = started ? scoreModel(st, m.designId, m.teamColours).chips : [];

  // The short form used in lists: who plays whom, how many overs, the score; a tap opens it.
  if (compact) {
    const t0 = m.setup.teams[sides[0]];
    const t1 = m.setup.teams[sides[1]];
    return (
      <Squish accessibilityRole="button" accessibilityLabel={`${t0.name} vs ${t1.name}`} onPress={openMatch} {...(onLongPress ? { onLongPress } : {})} box={{ width }} scaleTo={0.98} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#101B3A', borderWidth: 2, borderColor: selected ? '#FFC93C' : 'transparent', borderRadius: 18, paddingHorizontal: space(4), paddingVertical: 14 }}>
        <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: m.teamColours[inn.batting] }} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
            {t0.name} <Text style={{ color: 'rgba(255,255,255,0.5)', fontWeight: '600' }}>vs</Text> {t1.name}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={styles.livePill}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFF' }} />
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 10, letterSpacing: 1 }}>LIVE</Text>
            </View>
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '600' }}>{m.setup.overs} overs</Text>
          </View>
        </View>
        {started ? (
          <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 18 }}>
            {inn.runs}/{inn.wickets}
          </Text>
        ) : null}
        <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.6)" />
      </Squish>
    );
  }

  return (
    <LinearGradient colors={['#14224A', '#0B1226']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width, borderRadius: 24, overflow: 'hidden' }}>
      <LinearGradient colors={[m.teamColours[sides[0]], m.teamColours[sides[1]]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 5 }} />
      <Pressable accessibilityRole="button" accessibilityLabel={`${m.setup.teams[0].name} vs ${m.setup.teams[1].name}`} onPress={openMatch} style={{ padding: compact ? space(4) : space(5), gap: compact ? space(2) : space(3) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={styles.livePill}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#FFF' }} />
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11, letterSpacing: 1.5 }}>LIVE</Text>
          </View>
          <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '600' }}>{m.setup.overs} overs</Text>
        </View>

        {sides.map((side) => {
          const s = scoreOf(m, st, side);
          const batting = started && inn.batting === side;
          return (
            <View key={side} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <TeamDot name={m.setup.teams[side].name} colour={m.teamColours[side]} size={compact ? 28 : 36} logoUrl={m.setup.teams[side].logoUrl} />
              <Text style={{ flex: 1, color: batting ? '#FFF' : 'rgba(255,255,255,0.7)', fontWeight: batting ? '800' : '600', fontSize: 15, letterSpacing: 0.5 }} numberOfLines={1}>
                {m.setup.teams[side].name.toUpperCase()}
              </Text>
              {s ? (
                <Text style={{ color: '#FFF', fontWeight: '900', fontSize: batting ? (compact ? 22 : 28) : compact ? 15 : 18 }}>
                  {s.runs}
                  <Text style={{ color: 'rgba(255,255,255,0.55)', fontWeight: '600', fontSize: 13 }}> ({s.overs})</Text>
                </Text>
              ) : (
                <Text style={{ color: 'rgba(255,255,255,0.4)', fontSize: 13 }}>{started ? 'Yet to bat' : ''}</Text>
              )}
            </View>
          );
        })}

        {chips.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {compact ? null : <Text style={{ color: 'rgba(255,255,255,0.55)', fontSize: 11, fontWeight: '700', letterSpacing: 1, marginRight: 2 }}>THIS OVER</Text>}
            {chips.slice(-6).map((ch, i) => (
              <View key={i} style={{ minWidth: 26, height: 26, paddingHorizontal: 5, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: ch.bg, borderWidth: ch.border ? 1 : 0, borderColor: ch.border ?? 'transparent' }}>
                <Text style={{ color: ch.fg, fontWeight: '800', fontSize: 12 }}>{ch.label}</Text>
              </View>
            ))}
            {compact ? (
              <Text style={{ flex: 1, textAlign: 'right', color: GOLD, fontWeight: '700', fontSize: 12 }} numberOfLines={1}>
                {need !== null && need > 0 ? `Need ${String(need)} off ${String(left)}` : `CRR ${crr}`}
              </Text>
            ) : null}
          </View>
        ) : null}

        {compact ? null : <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.1)' }} />}
        {started ? (
          <>
            {batters && !compact ? <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13 }} numberOfLines={1}>{batters}</Text> : null}
            {compact && chips.length ? null : (
              <Text style={{ color: GOLD, fontWeight: '700', fontSize: 13 }} numberOfLines={1}>
                {need !== null && need > 0 ? `Need ${String(need)} off ${String(left)} balls` : `CRR ${crr}`}
              </Text>
            )}
          </>
        ) : (
          <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>Not started yet: choose the openers</Text>
        )}

        <View style={{ flexDirection: 'row', gap: space(3), marginTop: space(1) }}>
          <Squish accessibilityRole="button" accessibilityLabel="Score" onPress={openMatch} box={{ flex: 1 }} style={[styles.cardBtn, compact ? { paddingVertical: 9 } : null, { backgroundColor: '#FFF' }]}>
            <Ionicons name="create" size={18} color={NAVY} />
            <Text style={{ color: NAVY, fontWeight: '800' }}>Score</Text>
          </Squish>
          <Squish accessibilityRole="button" accessibilityLabel="Live camera" onPress={() => { if (claimOpen()) router.push(`/camera/${m.setup.id}`); }} box={{ flex: 1 }} style={[styles.cardBtn, compact ? { paddingVertical: 9 } : null, { backgroundColor: '#E5383B' }]}>
            <Ionicons name="videocam" size={18} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '800' }}>Live camera</Text>
          </Squish>
        </View>
      </Pressable>
    </LinearGradient>
  );
}

/** A match that has not started yet: who plays whom, the overs, when it was made; a tap opens the scorer. */
/** 'HH:MM' (24h, as stored) → '5:30 PM' for display. */
function time12(t: string): string {
  const [hRaw, mRaw] = t.split(':');
  const h = Number(hRaw);
  const mm = (mRaw ?? '00').padStart(2, '0');
  if (!Number.isFinite(h)) return t;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12)}:${mm} ${suffix}`;
}

export function ScheduledCard({ m, onLongPress, selected }: { m: StoredMatch; onLongPress?: () => void; selected?: boolean }) {
  const c = useColors();
  // One claim for the card and its poster button: a fast double tap (or
  // card-then-poster) started the match and pushed two screens, so Back
  // landed on a duplicate toss/match screen.
  const claimOpen = useOpenClaim();
  // A match created for a future day shows that real day (and time); older matches
  // have none stored, so they show the day they were created — never an invented one.
  const when = new Date(m.scheduledDay ?? m.createdAt);
  return (
    <Squish accessibilityRole="button" accessibilityLabel={`${m.setup.teams[0].name} vs ${m.setup.teams[1].name}, scheduled`} onPress={() => { if (!claimOpen()) return; void startMatch(m.setup.id); router.push(tossPending(m.setup, m.startedAt, m.events.length) ? `/toss/${m.setup.id}` : `/match/${m.setup.id}`); }} {...(onLongPress ? { onLongPress } : {})} scaleTo={0.98} style={{ backgroundColor: c.surface, borderWidth: selected ? 2 : 1, borderColor: selected ? '#FFC93C' : c.line, borderRadius: 20, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
      <LinearGradient colors={[m.teamColours[0], m.teamColours[1]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 5 }} />
      <View style={{ padding: space(4), gap: space(2) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ backgroundColor: '#E8EEF7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 }}>
            <Text style={{ color: '#1B2A5E', fontWeight: '800', fontSize: 10, letterSpacing: 1 }}>SCHEDULED</Text>
          </View>
          <Text style={{ flex: 1, color: c.text, fontSize: 12, fontWeight: '600', textAlign: 'right' }}>
            {m.setup.overs} overs · {when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}{m.scheduledTime ? ` · ${time12(m.scheduledTime)}` : ''}
          </Text>
        </View>
        {m.setup.teams.map((tm, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TeamDot name={tm.name} colour={m.teamColours[i as 0 | 1]} size={26} logoUrl={tm.logoUrl} />
            <Text style={{ flex: 1, fontWeight: '700', color: c.text }} numberOfLines={1}>
              {tm.name}
            </Text>
          </View>
        ))}
        {m.venue ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Ionicons name="location" size={13} color={c.muted} />
            <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }} numberOfLines={1}>{m.venue}</Text>
          </View>
        ) : null}
        {m.tournament ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Ionicons name="trophy" size={13} color="#D9A400" />
            <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }} numberOfLines={1}>{m.tournament.name}</Text>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
          <Text style={{ flex: 1, color: c.primary, fontWeight: '700', fontSize: 13 }}>Tap to start scoring</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Match poster"
            hitSlop={8}
            onPress={() => { if (claimOpen()) router.push(`/poster/${m.setup.id}?kind=upcoming`); }}
            style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
          >
            <Ionicons name="image" size={17} color={c.text} />
          </Pressable>
        </View>
      </View>
    </Squish>
  );
}

/** A finished match as a card in the results row: team colours on top, the winner in gold. */
export function ResultCard({ m, wide, onLongPress, selected }: { m: StoredMatch; wide?: boolean; onLongPress?: () => void; selected?: boolean }) {
  const c = useColors();
  const claimOpen = useOpenClaim();
  const st = stateOf(m);
  const r = st.result;
  const winner = r?.kind === 'won' ? r.winner : null;
  const sides: (0 | 1)[] = [m.setup.battingFirst, m.setup.battingFirst === 0 ? 1 : 0];
  const when = new Date(m.updatedAt);
  return (
    <Squish accessibilityRole="button" accessibilityLabel={`${m.setup.teams[sides[0]].name} vs ${m.setup.teams[sides[1]].name}`} onPress={() => { if (claimOpen()) router.push(`/match/${m.setup.id}`); }} {...(onLongPress ? { onLongPress } : {})} scaleTo={0.97} style={[styles.result, wide ? { width: '100%' } : null, { backgroundColor: c.surface, borderColor: selected ? c.primary : c.line, borderWidth: selected ? 2 : 1 }]}>
      <LinearGradient colors={[m.teamColours[sides[0]], m.teamColours[sides[1]]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 5 }} />
      <View style={{ padding: space(4), gap: space(2) }}>
        {sides.map((side) => {
          const s = scoreOf(m, st, side);
          const won = winner === side;
          return (
            <View key={side} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TeamDot name={m.setup.teams[side].name} colour={m.teamColours[side]} size={26} logoUrl={m.setup.teams[side].logoUrl} />
              <Text style={{ flex: 1, fontWeight: won ? '800' : '500', color: won ? c.text : c.muted }} numberOfLines={1}>
                {m.setup.teams[side].name}
              </Text>
              {won ? <Ionicons name="trophy" size={14} color="#E0A800" /> : null}
              <Text style={{ fontWeight: won ? '800' : '600', color: won ? c.text : c.muted }}>{s ? s.runs : '—'}</Text>
            </View>
          );
        })}
        <Text style={{ color: c.primary, fontWeight: '700', fontSize: 13, marginTop: 2 }} numberOfLines={1}>
          {resultLine(m, st)}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, color: c.muted, fontSize: 12 }}>{when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</Text>
          <Pressable hitSlop={10} accessibilityLabel="Delete" onPress={() => { if (claimOpen()) askDelete(m.setup.id, m.setup.title); }}>
            <Ionicons name="trash-outline" size={17} color={c.muted} />
          </Pressable>
        </View>
      </View>
    </Squish>
  );
}

export type MatchListBucket = 'live' | 'upcoming' | 'completed';

/**
 * A match in the My Matches list — redesigned 2026-12-21 (FAISAL: redesign
 * My Matches): one compact broadcast card. Team-colour strip on top, status
 * badge + overs/date, then both teams as rows with logo, full name (wrapping,
 * never cut) and each side's own score; the winner's trophy sits beside his
 * name instead of in an empty slot above it. The footer line is the result,
 * the chase equation, or where/when it starts. No "View Details" button —
 * the whole card is the button, like every other card in the app.
 */
export function MatchListCard({ m, bucket, onLongPress, selected }: { m: StoredMatch; bucket: MatchListBucket; onLongPress?: () => void; selected?: boolean }) {
  const c = useColors();
  const claimOpen = useOpenClaim();
  const st = stateOf(m);
  const winner = bucket === 'completed' && st.result?.kind === 'won' ? st.result.winner : null;
  const bpo = m.setup.rules.ballsPerOver;
  const current = st.current;
  const sides: (0 | 1)[] = [m.setup.battingFirst, m.setup.battingFirst === 0 ? 1 : 0];
  const dateText = new Date(bucket === 'upcoming' ? (m.scheduledDay ?? m.createdAt) : m.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const info = `${String(m.setup.overs)} overs · ${bucket === 'live' ? `${st.innings.length >= 2 ? '2nd' : '1st'} innings · ` : ''}${dateText}${bucket === 'upcoming' && m.scheduledTime ? ` · ${time12(m.scheduledTime)}` : ''}`;
  const badge =
    bucket === 'live' ? (
      <View style={styles.livePill}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFF' }} />
        <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11, letterSpacing: 0.5 }}>LIVE</Text>
      </View>
    ) : bucket === 'upcoming' ? (
      <View style={{ backgroundColor: '#E8F6EE', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
        <Text style={{ color: '#1E7A4C', fontWeight: '800', fontSize: 11 }}>Upcoming</Text>
      </View>
    ) : (
      <View style={{ backgroundColor: '#EEF0F3', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
        <Text style={{ color: '#5A6472', fontWeight: '800', fontSize: 11 }}>Completed</Text>
      </View>
    );
  const need = bucket === 'live' && st.target ? st.target - current.runs : null;
  const ballsLeft = bucket === 'live' ? inningsQuotaOvers(st, current) * bpo - current.legalBalls : 0;
  const footer =
    bucket === 'completed'
      ? resultLine(m, st)
      : bucket === 'live'
        ? need !== null && need > 0
          ? `${m.setup.teams[current.batting].short} need ${String(need)} off ${String(ballsLeft)} balls`
          : current.order.length > 0
            ? `CRR ${current.legalBalls ? ((current.runs * bpo) / current.legalBalls).toFixed(2) : '0.00'}`
            : 'Not started yet — choose the openers'
        : [m.venue, m.tournament?.name].filter(Boolean).join(' · ') || 'Tap to start scoring';
  const go = () => { if (claimOpen()) router.push(`/match/${m.setup.id}`); };
  return (
    <Squish accessibilityRole="button" accessibilityLabel={`${m.setup.teams[0].name} vs ${m.setup.teams[1].name}, ${bucket}`} onPress={go} {...(onLongPress ? { onLongPress } : {})} scaleTo={0.98} style={{ backgroundColor: c.surface, borderWidth: selected ? 2 : 1, borderColor: selected ? '#FFC93C' : c.line, borderRadius: 20, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
      <LinearGradient colors={[m.teamColours[sides[0]], m.teamColours[sides[1]]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 5 }} />
      <View style={{ padding: space(4), gap: space(2) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {badge}
          <Text style={{ flex: 1, color: c.muted, fontSize: 12, fontWeight: '600', textAlign: 'right' }} numberOfLines={1}>
            {info}
          </Text>
          {bucket === 'upcoming' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Match poster"
              hitSlop={8}
              onPress={() => { if (claimOpen()) router.push(`/poster/${m.setup.id}?kind=upcoming`); }}
              style={({ pressed }) => ({ width: 32, height: 32, borderRadius: 16, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
            >
              <Ionicons name="image" size={16} color={c.text} />
            </Pressable>
          ) : null}
        </View>
        {sides.map((side) => {
          const score = scoreOf(m, st, side);
          const won = winner === side;
          const batting = bucket === 'live' && current.order.length > 0 && current.batting === side;
          return (
            <View key={side} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <TeamDot name={m.setup.teams[side].name} colour={m.teamColours[side]} size={34} logoUrl={m.setup.teams[side].logoUrl} />
              <Text style={{ flex: 1, fontWeight: won || batting ? '800' : '600', fontSize: 15, lineHeight: 18, color: bucket === 'completed' && winner !== null && !won ? c.muted : c.text }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>
                {m.setup.teams[side].name}
                {batting ? <Text style={{ color: c.primary, fontWeight: '900' }}> ●</Text> : null}
              </Text>
              {won ? <Ionicons name="trophy" size={16} color="#E0A800" /> : null}
              {score ? (
                <Text style={{ fontWeight: '900', fontSize: 17, color: c.text }}>
                  {score.runs}
                  <Text style={{ color: c.muted, fontWeight: '600', fontSize: 12 }}> ({score.overs})</Text>
                </Text>
              ) : (
                <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '600' }}>{bucket === 'upcoming' ? '' : 'Yet to bat'}</Text>
              )}
            </View>
          );
        })}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: c.line, paddingTop: space(2) }}>
          <Text style={{ flex: 1, color: bucket === 'completed' ? c.primary : c.muted, fontWeight: '700', fontSize: 13 }} numberOfLines={2}>
            {footer}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={c.muted} />
        </View>
      </View>
    </Squish>
  );
}

const styles = StyleSheet.create({
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#E5383B', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  cardBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 999 },
  result: { width: 250, borderRadius: 20, borderWidth: 1, overflow: 'hidden' },
});
