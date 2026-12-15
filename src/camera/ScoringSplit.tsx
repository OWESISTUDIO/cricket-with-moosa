import { Ionicons } from '@expo/vector-icons';
import { Pressable, View } from 'react-native';
import { markBack } from '@/ui/backClaim';
import { Text } from '@/ui/Text';
import { oversText } from '@/engine/replay';
import type { MatchState } from '@/engine/types';
import { ScoringPanel, type ScoreActions } from '@/scoring/ScoringPanel';
import type { StoredMatch } from '@/store/matches';
import { APP_VERSION } from '@/update/useUpdate';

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
}) {
  const inn = state.current;
  const team = match.setup.teams[inn.batting];
  return (
    <View style={{ flex: 1, backgroundColor: '#F7F5EF' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 2, gap: 6 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: streaming ? '#D10F25' : '#1E7A4C' }} />
        <Text style={{ color: '#7A8699', fontWeight: '600', fontSize: 12, flex: 1 }}>
          {streaming ? 'Live' : 'Connected'}{APP_VERSION ? ` · v${APP_VERSION}` : ''}
        </Text>
        {onReplay ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Preparing replay' : 'Show replay'}
            hitSlop={6}
            onPress={onReplay}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: replayState ? '#D10F25' : NAVY, opacity: pressed ? 0.8 : 1 })}
          >
            <Ionicons name={replayState === 'playing' ? 'play-skip-forward' : 'play-back'} size={14} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 }}>
              {replayState === 'playing' ? 'Skip replay' : replayState === 'preparing' ? 'Preparing…' : 'Replay'}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close scoring"
          hitSlop={6}
          onPress={() => { markBack(); onClose(); }}
          style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? '#EEF1F6' : 'transparent' })}
        >
          <Ionicons name="close" size={20} color={NAVY} />
        </Pressable>
      </View>
      {/* Compact score line only — no THIS OVER (FAISAL, 2026-12-14), so the pad gets the height. */}
      <View style={{ marginHorizontal: 10, backgroundColor: '#FFFFFF', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 6, shadowColor: NAVY, shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ color: NAVY, fontWeight: '800', fontSize: 12, letterSpacing: 0.6 }} numberOfLines={1}>{team.name.toUpperCase()}</Text>
            <Text style={{ color: NAVY, fontWeight: '900', fontSize: 30, lineHeight: 34 }}>
              {inn.runs}<Text style={{ color: '#9AA7BB', fontSize: 24 }}>-{inn.wickets}</Text>
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end', paddingBottom: 4 }}>
            <Text style={{ color: NAVY, fontWeight: '800', fontSize: 18 }}>{oversText(inn.legalBalls, match.setup.rules.ballsPerOver)}</Text>
            <Text style={{ color: '#7A8699', fontWeight: '600', fontSize: 11 }}>of {match.setup.overs} overs</Text>
          </View>
        </View>
      </View>
      <View style={{ flex: 1, padding: 10, paddingTop: 8 }}>
        <ScoringPanel match={match} state={state} compact split floatPickers allowEndInnings {...(actions ? { actions } : {})} />
      </View>
    </View>
  );
}
