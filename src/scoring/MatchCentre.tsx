import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { chipFor, stripFor } from '@/design/scoreModel';
import { inningsQuotaOvers, oversText } from '@/engine/replay';
import type { MatchEvent, MatchState, PlayerId } from '@/engine/types';
import { Badge, Card, Segmented, TeamDot } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';
import { CommentaryFeed } from './CommentaryFeed';
import { HighlightsList } from './Highlights';
import { Manhattan } from './Manhattan';
import { PotmCard } from './PotmCard';
import { InningsCard } from './Scorecard';

export type CentreTab = 'overview' | 'scorecard' | 'commentary';

/** The three match-centre pages, shared by the live link and the scorer's screen. */
export function MatchCentre({
  tab,
  state,
  events,
  colours,
}: {
  tab: CentreTab;
  state: MatchState;
  events: readonly MatchEvent[];
  colours: [string, string];
}) {
  const c = useColors();
  // Scorecard team by team: one team's batting, then the same team's bowling.
  const [team, setTeam] = useState<0 | 1>(state.result ? state.setup.battingFirst : state.current.batting);
  if (tab === 'scorecard') {
    const played = state.innings.filter((i) => i.order.length > 0);
    const batInn = played.find((i) => i.batting === team);
    const bowlInn = played.find((i) => i.batting !== team);
    return (
      <View>
        {played.length === 0 ? (
          <EmptyNote text="No balls yet." />
        ) : (
          <>
            <Segmented<'0' | '1'>
              value={team === 0 ? '0' : '1'}
              onChange={(v) => setTeam(v === '0' ? 0 : 1)}
              options={[
                { value: '0', label: state.setup.teams[0].name },
                { value: '1', label: state.setup.teams[1].name },
              ]}
            />
            {batInn ? <InningsCard state={state} inn={batInn} colour={colours[team]} colours={colours} part="batting" /> : <EmptyNote text={`${state.setup.teams[team].name} have not batted yet.`} />}
            {bowlInn ? <InningsCard state={state} inn={bowlInn} colour={colours[team]} colours={colours} part="bowling" /> : null}
          </>
        )}
        <Manhattan state={state} colours={colours} />
      </View>
    );
  }
  if (tab === 'commentary') {
    return events.length ? <CommentaryFeed setup={state.setup} events={events} /> : <EmptyNote text="Commentary starts with the first ball." />;
  }
  return (
    <View>
      <OverviewCard state={state} colours={colours} />
      <PotmCard state={state} />
      <Card style={{ marginBottom: space(4) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space(2) }}>
          <Ionicons name="star" size={18} color={c.accent} />
          <Text style={{ fontWeight: '800', fontSize: 17 }}>Highlights</Text>
        </View>
        <HighlightsList setup={state.setup} events={events} limit={6} filters={false} />
      </Card>
      <Manhattan state={state} colours={colours} />
    </View>
  );
}

function EmptyNote({ text }: { text: string }) {
  const c = useColors();
  return (
    <Card style={{ marginBottom: space(4) }}>
      <Text style={{ color: c.muted, textAlign: 'center' }}>{text}</Text>
    </Card>
  );
}

/** Big score, the badges that matter, this over with its bowler, and the two batters. */
export function OverviewCard({ state, colours }: { state: MatchState; colours: [string, string] }) {
  const c = useColors();
  const inn = state.current;
  const team = state.setup.teams[inn.batting];
  const bpo = state.setup.rules.ballsPerOver;
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const name = (id: PlayerId | null | undefined) => names.get(id ?? '') ?? '';
  const balls = inn.thisOver.length ? inn.thisOver : (inn.overs[inn.overs.length - 1] ?? []);
  const bowler = inn.bowlers.find((b) => b.player === inn.bowler);
  const strip = stripFor(state);
  const chipPalette = { bg: c.surface, panel: c.surface2, text: c.text, muted: c.muted, accent: c.accent, four: c.four, six: c.six, wicket: c.danger };

  return (
    <>
      <Card style={{ marginBottom: space(4), gap: space(3) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <TeamDot name={team.name} colour={colours[inn.batting]} size={44} logoUrl={team.logoUrl} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.muted, fontWeight: '600', fontSize: 13 }}>
              {team.name}
              {inn.superOver ? ' · Super Over' : state.innings.length === 2 ? ' · 2nd innings' : ''}
            </Text>
            <Text style={{ color: c.text, fontWeight: '800', fontSize: 34, lineHeight: 40 }}>
              {inn.runs}/{inn.wickets}{' '}
              <Text style={{ color: c.muted, fontWeight: '500', fontSize: 16 }}>
                ({oversText(inn.legalBalls, bpo)}/{inningsQuotaOvers(state, inn)} ov)
              </Text>
            </Text>
          </View>
        </View>
        {strip.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {strip.map((s) => (
              <Badge key={s.text} text={s.text} tone={s.hot ? (state.result ? 'good' : 'gold') : 'plain'} />
            ))}
          </View>
        ) : null}
      </Card>

      {balls.length ? (
        <Card style={{ marginBottom: space(4) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space(3) }}>
            <Text style={{ fontWeight: '800', fontSize: 17, flex: 1 }}>{inn.thisOver.length ? 'Current Over' : 'Last Over'}</Text>
            {bowler ? <Text style={{ color: c.muted, fontWeight: '600' }}>{name(bowler.player)}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {balls.map((b, i) => {
              const chip = chipFor(b, chipPalette);
              return (
                <View
                  key={i}
                  style={{
                    minWidth: 40,
                    height: 40,
                    paddingHorizontal: 6,
                    borderRadius: 20,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: chip.border ? c.slate : chip.bg,
                  }}
                >
                  <Text style={{ color: chip.border ? '#FFFFFF' : chip.fg, fontWeight: '800', fontSize: 14 }}>{chip.label}</Text>
                </View>
              );
            })}
          </View>
        </Card>
      ) : null}

      {inn.striker || bowler ? (
        <Card style={{ marginBottom: space(4) }}>
          <View style={{ flexDirection: 'row', paddingBottom: 6 }}>
            <Text style={{ color: c.muted, fontWeight: '700', fontSize: 12, flex: 1 }}>BATTER</Text>
            {['R', 'B', '4s', '6s'].map((h) => (
              <Text key={h} style={{ color: c.muted, fontWeight: '700', fontSize: 12, width: 34, textAlign: 'right' }}>
                {h}
              </Text>
            ))}
          </View>
          {[inn.striker, inn.nonStriker].map((id, i) => {
            const card = inn.batters.find((b) => b.player === id);
            if (!id) return null;
            return (
              <View key={id} style={{ flexDirection: 'row', paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }}>
                <Text style={{ flex: 1, fontWeight: i === 0 ? '700' : '500' }} numberOfLines={1}>
                  {name(id)}
                  {i === 0 ? ' *' : ''}
                </Text>
                <Text style={{ width: 34, textAlign: 'right', fontWeight: '700' }}>{card?.runs ?? 0}</Text>
                <Text style={{ width: 34, textAlign: 'right', color: c.muted }}>{card?.balls ?? 0}</Text>
                <Text style={{ width: 34, textAlign: 'right', color: c.muted }}>{card?.fours ?? 0}</Text>
                <Text style={{ width: 34, textAlign: 'right', color: c.muted }}>{card?.sixes ?? 0}</Text>
              </View>
            );
          })}
          {bowler ? (
            <View style={{ flexDirection: 'row', paddingTop: 10, marginTop: 4, borderTopWidth: 1, borderTopColor: c.line }}>
              <Text style={{ flex: 1, color: c.muted }} numberOfLines={1}>
                {name(bowler.player)}
              </Text>
              <Text style={{ fontWeight: '700' }}>
                {bowler.wickets}-{bowler.runs}{' '}
                <Text style={{ color: c.muted, fontWeight: '500' }}>({oversText(bowler.balls, bpo)})</Text>
              </Text>
            </View>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}
