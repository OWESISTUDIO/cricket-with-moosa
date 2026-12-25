import { Ionicons } from '@expo/vector-icons';
import { Pressable, View } from 'react-native';
import { markBack } from '@/ui/backClaim';
import { Text } from '@/ui/Text';
import { inningsQuotaOvers, oversText } from '@/engine/replay';
import type { MatchState } from '@/engine/types';
import { ScoringPanel, type ScoreActions } from '@/scoring/ScoringPanel';
import type { StoredMatch } from '@/store/matches';


const NAVY = '#0A1F44';

/**
 * The full-screen scoring split (FAISAL, 2026-12-07): live picture left, this
 * pane right. Design 1 "Classic Navy" (FAISAL, 2026-12-12) like every other
 * scoring screen: off-white pane, compact score line first,
 * then the scoring pad. No THIS OVER here (FAISAL, 2026-12-14): it squeezed
 * the pad until its labels clipped — the split is for scoring buttons, big
 * and clean. The pane never scrolls; pickers float over it.
 */
export function ScoringSplit({
  match,
  state,
  onClose,
  streaming,
  actions,
  replayState,
  onReplay,
  onReplayBalls,
}: {
  match: StoredMatch;
  state: MatchState;
  onClose: () => void;
  streaming?: boolean;
  actions?: ScoreActions;
  /** Instant replay from inside the split: the rails (and their Replay
   * tool) are hidden here, so without this chip a landscape scorer had
   * no way to trigger a replay at all. Always passed: when replay cannot
   * play (off / no Pro / Camera 2) the tap explains why instead of the
   * chip silently not existing. */
  replayState?: 'preparing' | 'playing' | null;
  onReplay?: () => void;
  /** Visible ☰ beside Replay (long-press too): pick any ball to
   * replay. FAISAL, 2026-12-19: the chooser must not hide behind
   * the prompt or a long-press on any surface. */
  onReplayBalls?: () => void;
}) {
  const inn = state.current;
  const team = match.setup.teams[inn.batting];
  return (
    <View style={{ flex: 1, minHeight: 0, overflow: 'hidden', backgroundColor: '#F7F5EF' }}>
      {/* No empty top strip (FAISAL, 2026-12-15): Streaming/Replay/close
          live inside the score card, so the pad gets that height and
          the buttons are not squashed. Compact score line only — no
          THIS OVER (FAISAL, 2026-12-14). */}
      <View style={{ marginHorizontal: 10, marginTop: 8, backgroundColor: '#FFFFFF', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6, shadowColor: NAVY, shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: streaming ? '#D10F25' : '#1E7A4C' }} />
          <Text style={{ color: '#7A8699', fontWeight: '600', fontSize: 12, flex: 1 }} numberOfLines={1}>
            {streaming ? 'Streaming' : 'Preview'} · {team.name.toUpperCase()}
          </Text>
          {onReplay ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Cancel preparation' : 'Show replay'}
              hitSlop={6}
              onPress={onReplay}
              onLongPress={onReplayBalls}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: replayState ? '#D10F25' : NAVY, opacity: pressed ? 0.8 : 1 })}
            >
              <Ionicons name={replayState === 'playing' ? 'play-skip-forward' : 'play-back'} size={13} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
                {replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Cancel' : 'Replay'}
              </Text>
            </Pressable>
          ) : null}
          {onReplay && onReplayBalls ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose a ball to replay"
              hitSlop={6}
              onPress={() => { markBack(); onReplayBalls(); }}
              style={({ pressed }) => ({ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFC93C', opacity: pressed ? 0.8 : 1 })}
            >
              <Ionicons name="list" size={15} color={NAVY} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close scoring"
            hitSlop={6}
            onPress={() => { markBack(); onClose(); }}
            style={({ pressed }) => ({ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? '#EEF1F6' : 'transparent' })}
          >
            <Ionicons name="close" size={19} color={NAVY} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <Text style={{ color: NAVY, fontWeight: '900', fontSize: 28, lineHeight: 32 }}>
            {inn.runs}<Text style={{ color: '#9AA7BB', fontSize: 22 }}>-{inn.wickets}</Text>
          </Text>
          <View style={{ alignItems: 'flex-end', paddingBottom: 3 }}>
            <Text style={{ color: NAVY, fontWeight: '800', fontSize: 18, lineHeight: 20 }}>{oversText(inn.legalBalls, match.setup.rules.ballsPerOver)}</Text>
            <Text style={{ color: '#7A8699', fontWeight: '600', fontSize: 11, lineHeight: 13 }}>of {inningsQuotaOvers(state, inn)} overs</Text>
          </View>
        </View>
      </View>
      <View style={{ flex: 1, minHeight: 0, padding: 10, paddingTop: 6, paddingBottom: 6 }}>
        <ScoringPanel key={`${match.setup.id}-${state.result ? 'result' : state.current.needs ?? 'pad'}`} match={match} state={state} compact split floatPickers allowEndInnings {...(actions ? { actions } : {})} />
      </View>
    </View>
  );
}
