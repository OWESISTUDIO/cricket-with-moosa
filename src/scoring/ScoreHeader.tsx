import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/ui/Text';
import { chipFor, stripFor } from '@/design/scoreModel';
import { designById } from '@/design/themes';
import { TABULAR } from '@/design/type';
import { inningsQuotaOvers, oversText } from '@/engine/replay';
import type { BallMark, MatchState, PlayerId } from '@/engine/types';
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
    // Stable card height (FAISAL, 2026-12-15): after an over the bowler
    // row vanished until the pick, then the whole pad jumped down.
    // Empty rows keep their height so the buttons never move.
    if (!id) return <View key="empty-batter" style={{ minHeight: dense ? 20 : 24 }} />;
    const card = inn.batters.find((b) => b.player === id);
    return (
      <View key={id} style={{ flexDirection: 'row', alignItems: 'center', minHeight: dense ? 20 : 24, gap: 8 }}>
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
    <View style={{ flexShrink: 0, backgroundColor: '#FFFFFF', borderRadius: radius.lg, overflow: 'hidden', shadowColor: '#0A1F44', shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 }}>
      <View style={{ height: 4, backgroundColor: colour }} />
      <View style={{ paddingHorizontal: dense ? 12 : space(5), paddingTop: dense ? 6 : space(3), paddingBottom: dense ? 6 : space(4) }}>
        <Text style={{ color: NAVY, fontWeight: '800', fontSize: 15, letterSpacing: 0.6 }} numberOfLines={1}>
          {team.name.toUpperCase()}
          {inn.superOver ? '  ·  SUPER OVER' : state.innings.length === 2 ? '  ·  2ND INNINGS' : ''}
        </Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Text style={[TABULAR, { color: NAVY, fontSize: dense ? 42 : compact ? 52 : 64, fontWeight: '900', lineHeight: dense ? 45 : compact ? 56 : 68 }]}>
            {inn.runs}
            <Text style={{ color: '#9AA7BB', fontSize: compact ? 36 : 44 }}>-{inn.wickets}</Text>
          </Text>
          <View style={{ alignItems: 'flex-end', paddingBottom: dense ? 0 : 8 }}>
            <Text style={[TABULAR, { color: NAVY, fontSize: 24, fontWeight: '800' }]}>{oversText(inn.legalBalls, bpo)}</Text>
            <Text style={{ color: MUTED, fontSize: 13, fontWeight: '600' }}>of {inningsQuotaOvers(state, inn)} overs</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'nowrap', overflow: 'hidden', gap: 8, marginTop: space(1), minHeight: dense ? 22 : 30 }}>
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
              <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: dense ? 20 : 24, gap: 8 }}>
                <View style={{ width: 14 }} />
                <Text style={{ color: NAVY, flex: 1, fontSize: 15, fontWeight: '600', letterSpacing: 0.3 }} numberOfLines={1}>
                  {name(bowler.player)}
                </Text>
                <Text style={[TABULAR, { color: NAVY, fontWeight: '800', fontSize: 15 }]}>
                  {bowler.wickets}-{bowler.runs} <Text style={{ color: MUTED, fontWeight: '600' }}>({oversText(bowler.balls, bpo)})</Text>
                </Text>
              </View>
            ) : (
              <View style={{ minHeight: dense ? 20 : 24 }} />
            )}
          </View>
        ) : null}

        {/* THIS OVER is always on the card (FAISAL: it must be visible).
            FAISAL, 2026-12-15: the 6 legal balls in ONE line (empty slots
            for the balls still to come), the extras (wides/no-balls) in a
            line below them, and even a 20-ball over fully visible — chips
            shrink/wrap by count instead of pushing balls off the card. */}
        <ThisOver balls={balls} bpo={bpo} palette={p} dense={dense} lastOver={!(inn.thisOver.length || !balls.length)} />
      </View>
    </View>
  );
}

/** This over's balls: legal deliveries one line, extras below, all visible. */
function ThisOver({ balls, bpo, palette, dense, lastOver }: {
  balls: BallMark[];
  bpo: number;
  palette: ReturnType<typeof designById>['palette'];
  dense?: boolean;
  lastOver: boolean;
}) {
  const [width, setWidth] = useState(0);
  const legal = balls.filter((b) => b.legal);
  const extras = balls.filter((b) => !b.legal);
  const slots = Math.max(bpo, legal.length);
  // Chip size from the card's real width: the legal line never wraps, and
  // extras wrap under it at the same size (20 balls = 6 + 14 extras in two
  // short rows on a phone, every ball on the card).
  const labelW = 86;
  const gap = 5;
  const avail = width > 0 ? width - labelW : 320;
  const size = Math.max(20, Math.min(32, Math.floor((avail - gap * (slots - 1)) / slots)));
  const chip = (b: (typeof balls)[number] | null, i: number) => {
    if (!b) {
      return (
        <View key={`empty-${i}`} style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: '#E1E7F0', backgroundColor: '#F6F8FB' }} />
      );
    }
    const c = chipFor(b, palette);
    return (
      <View
        key={i}
        style={{
          minWidth: size,
          height: size,
          paddingHorizontal: 4,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: c.bg,
          borderWidth: c.border ? 1.5 : 0,
          borderColor: c.border ?? 'transparent',
        }}
      >
        <Text numberOfLines={1} style={{ color: c.fg, fontWeight: '900', fontSize: Math.max(10, Math.round(size * 0.42)) }}>{c.label}</Text>
      </View>
    );
  };
  return (
    // Reserved extras row: a wide/no-ball (or the over ending) must not
    // grow the card and push the scoring buttons down (FAISAL).
    <View style={{ marginTop: dense ? 4 : space(3), minHeight: size * 2 + gap, flexShrink: 0 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap }}>
        <Text style={{ color: MUTED, fontSize: 12, fontWeight: '800', letterSpacing: 1.2, width: labelW - gap }}>
          {lastOver ? 'LAST OVER' : 'THIS OVER'}
        </Text>
        {Array.from({ length: slots }, (_, i) => chip(legal[i] ?? null, i))}
      </View>
      {extras.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap, marginTop: gap, marginLeft: labelW }}>
          {extras.map((b, i) => chip(b, i))}
        </View>
      ) : null}
    </View>
  );
}
