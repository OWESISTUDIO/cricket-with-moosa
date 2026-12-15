import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { oversText } from '@/engine/replay';
import type { MatchState } from '@/engine/types';
import type { StoredMatch } from '@/store/matches';
import { Card, Segmented } from '@/ui/kit';
import { useOpenClaim } from '@/ui/MatchCards';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * The match's players, team by team: what each did in this match (batting and bowling), and a
 * tap opens the player with their clips from this match.
 */
export function MatchPlayers({ match, state }: { match: StoredMatch; state: MatchState }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: player-row double-push
  const [team, setTeam] = useState<0 | 1>(state.current.batting);
  const bpo = state.setup.rules.ballsPerOver;
  const batInn = state.innings.find((i) => i.batting === team && i.order.length > 0);
  const bowlInn = state.innings.find((i) => i.batting !== team && i.order.length > 0);
  const colour = match.teamColours[team];

  return (
    <View style={{ gap: space(3) }}>
      <Segmented<'0' | '1'>
        value={team === 0 ? '0' : '1'}
        onChange={(v) => setTeam(v === '0' ? 0 : 1)}
        options={[
          { value: '0', label: state.setup.teams[0].name },
          { value: '1', label: state.setup.teams[1].name },
        ]}
      />
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        <View style={{ height: 4, backgroundColor: colour }} />
        {state.setup.teams[team].players.map((p, i) => {
          const b = batInn?.batters.find((x) => x.player === p.id);
          const w = bowlInn?.bowlers.find((x) => x.player === p.id);
          const bat = b ? `${String(b.runs)}${b.out ? '' : '*'} (${String(b.balls)})` : batInn ? 'Did not bat' : '';
          const bowl = w ? `${String(w.wickets)}-${String(w.runs)} (${oversText(w.balls, bpo)})` : '';
          return (
            <Pressable accessibilityRole="button" accessibilityLabel={p.name}
              key={p.id}
              onPress={() => { if (claimOpen()) router.push(`/player/${encodeURIComponent(p.name)}?match=${match.setup.id}` as never); }}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: space(4), paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.line, backgroundColor: pressed ? c.surface2 : 'transparent' })}
            >
              <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colour }}>
                <Text style={{ color: '#FFF', fontWeight: '800' }}>{p.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700' }} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>
                  {[bat ? `Bat ${bat}` : '', bowl ? `Bowl ${bowl}` : ''].filter(Boolean).join('  ·  ') || 'Yet to play'}
                </Text>
              </View>
              {b && b.sixes + b.fours > 0 ? (
                <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: c.surface2 }}>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: c.text }}>
                    {b.fours}×4 {b.sixes}×6
                  </Text>
                </View>
              ) : null}
              <Ionicons name="chevron-forward" size={18} color={c.muted} />
            </Pressable>
          );
        })}
      </Card>
      <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center' }}>Tap a player for their clips and records.</Text>
    </View>
  );
}
