import { View } from 'react-native';
import { Text } from '@/ui/Text';
import { chipFor, stripFor } from '@/design/scoreModel';
import { designById } from '@/design/themes';
import { TABULAR } from '@/design/type';
import { oversText } from '@/engine/replay';
import type { MatchState, PlayerId } from '@/engine/types';
import type { StoredMatch } from '@/store/matches';
import { radius, space } from '@/ui/tokens';

const NAVY = '#0A1F44';
const MUTED = '#7A8699';
const CHIP_BG = '#EEF1F6';

/**
 * Design 1 "Classic Navy" (FAISAL, 2026-12-12): the scorer's white score card —
 * team name, big navy score, overs on the right, fact chips, both batters, the
 * bowler, and THIS OVER always visible. Same card on the owner's scoring screen,
 * the remote scorer and the web.
 */
export function ScoreHeader({ match, state, compact, dense }: { match: StoredMatch; state: MatchState; compact?: boolean; dense?: boolean }) {
  const p = designById(match.designId).palette;
  const inn = state.current;
  const team = match.setup.teams[inn.batting];
  const colour = match.teamColours[inn.batting];
  const bpo = match.setup.rules.ballsPerOver;
  const names = new Map(match.setup.teams.flatMap((t) => t.players.map((x) => [x.id, x.name] as const)));
  const name = (id: PlayerId) => (names.get(id) ?? '?').toUpperCase();
  const balls = inn.thisOver.length ? inn.thisOver : (inn.overs[inn.overs.length - 1] ?? []);
  const bowler = inn.bowlers.find((b) => b.player === inn.bowler);
  const strip = stripFor(state);
  const chips = strip.length ? strip : [{ text: 'CRR —', hot: false }, { text: "P'SHIP 0 (0)", hot: false }];
  if (state.target === null && !state.result) chips.push({ text: 'Target —', hot: false });

  const batterRow = (id: PlayerId | null, onStrike: boolean) => {
    if (!id) return null;
    const card = inn.batters.find((b) => b.player === id);
    return (
      <View key={id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: dense ? 0 : 2, gap: 8 }}>
        <Text style={{ color: '#D10F25', fontSize: 11, width: 14 }}>{onStrike ? '▶' : ''}</Text>
        <Text style={{ color: NAVY, fontWeight: onStrike ? '800' : '600', flex: 1, fontSize: 15, letterSpacing: 0.3 }} numberOfLines={1}>
          {name(id)}
        </Text>
        <Text style={[TABULAR, { color: NAVY, fontWeight: '800', fontSize: 15 }]}>
          {card?.runs ?? 0} <Text style={{ color: MUTED, fontWeight: '600' }}>({card?.balls ?? 0})</Text>
        </Text>
      </View>
    );
  };

  return (
    <View style={{ backgroundColor: '#FFFFFF', borderRadius: radius.lg, overflow: 'hidden', shadowColor: '#0A1F44', shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 }}>
      <View style={{ height: 4, backgroundColor: colour }} />
      <View style={{ paddingHorizontal: dense ? 12 : space(5), paddingTop: dense ? 6 : space(3), paddingBottom: dense ? 6 : space(4) }}>
        <Text style={{ color: NAVY, fontWeight: '800', fontSize: 15, letterSpacing: 0.6 }} numberOfLines={1}>
          {team.name.toUpperCase()}
          {state.innings.length === 2 ? '  ·  2ND INNINGS' : ''}
        </Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Text style={[TABULAR, { color: NAVY, fontSize: dense ? 42 : compact ? 52 : 64, fontWeight: '900', lineHeight: dense ? 45 : compact ? 56 : 68 }]}>
            {inn.runs}
            <Text style={{ color: '#9AA7BB', fontSize: compact ? 36 : 44 }}>-{inn.wickets}</Text>
          </Text>
          <View style={{ alignItems: 'flex-end', paddingBottom: dense ? 0 : 8 }}>
            <Text style={[TABULAR, { color: NAVY, fontSize: 24, fontWeight: '800' }]}>{oversText(inn.legalBalls, bpo)}</Text>
            <Text style={{ color: MUTED, fontSize: 13, fontWeight: '600' }}>of {match.setup.overs} overs</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space(1) }}>
          {chips.map((s) => (
            <View key={s.text} style={{ paddingHorizontal: dense ? 6 : 12, paddingVertical: dense ? 3 : 6, borderRadius: radius.pill, backgroundColor: s.hot ? '#D10F25' : CHIP_BG }}>
              <Text style={{ color: s.hot ? '#FFFFFF' : NAVY, fontWeight: '700', fontSize: dense ? 11 : 12.5 }}>{s.text}</Text>
            </View>
          ))}
        </View>

        {inn.striker || inn.nonStriker || bowler ? (
          <View style={{ marginTop: dense ? 4 : space(3), paddingTop: dense ? 3 : space(2), borderTopWidth: 1, borderTopColor: '#E6EAF1' }}>
            {batterRow(inn.striker, true)}
            {batterRow(inn.nonStriker, false)}
            {bowler ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: dense ? 0 : 2, gap: 8 }}>
                <View style={{ width: 14 }} />
                <Text style={{ color: NAVY, flex: 1, fontSize: 15, fontWeight: '600', letterSpacing: 0.3 }} numberOfLines={1}>
                  {name(bowler.player)}
                </Text>
                <Text style={[TABULAR, { color: NAVY, fontWeight: '800', fontSize: 15 }]}>
                  {bowler.wickets}-{bowler.runs} <Text style={{ color: MUTED, fontWeight: '600' }}>({oversText(bowler.balls, bpo)})</Text>
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* THIS OVER is always on the card (FAISAL: it must be visible). */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: dense ? 4 : space(3) }}>
          <Text style={{ color: MUTED, fontSize: 12, fontWeight: '800', letterSpacing: 1.2, marginRight: 4 }}>
            {inn.thisOver.length || !balls.length ? 'THIS OVER' : 'LAST OVER'}
          </Text>
          {balls.length ? (
            balls.map((b, i) => {
              const chip = chipFor(b, p);
              return (
                <View
                  key={i}
                  style={{
                    minWidth: 32,
                    height: 32,
                    paddingHorizontal: 6,
                    borderRadius: 16,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: chip.bg,
                    borderWidth: chip.border ? 1.5 : 0,
                    borderColor: chip.border ?? 'transparent',
                  }}
                >
                  <Text style={{ color: chip.fg, fontWeight: '900', fontSize: 13 }}>{chip.label}</Text>
                </View>
              );
            })
          ) : (
            <Text style={{ color: MUTED, fontSize: 13, fontWeight: '600' }}>—</Text>
          )}
        </View>
      </View>
    </View>
  );
}
