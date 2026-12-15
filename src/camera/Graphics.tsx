import type { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Image, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { chipFor } from '@/design/scoreModel';
import { designById } from '@/design/themes';
import { graphicTheme, type GraphicTheme } from './graphicTheme';
import { GradientCard, GradientChip, GradientFooter, GradientHeader, graphicFont } from './GradientSurface';
import { chase, oversText } from '@/engine/replay';
import type { BatsmanProfile } from '@/engine/profile';
import { playerOfTheMatch } from '@/engine/potm';
import { logoImageSource } from '@/team/defaultLogos';
import { tossText } from '@/engine/summary';
import { endOfOverData } from '@/engine/overSummary';
import { matchupInMatch, matchupLine } from '@/engine/history';
import { contributionSplit, partnership } from '@/engine/partnership';
import type { BatterCard, MatchState } from '@/engine/types';
import { InningsCard } from '@/scoring/Scorecard';
import { ScoreImage } from '@/scoring/ShareImage';
import { Text } from '@/ui/Text';
import { TeamDot } from '@/ui/kit';

export type Graphic = 'toss' | 'teams' | 'card' | 'bowling' | 'batter' | 'bowler' | 'partnership' | 'stats' | 'target' | 'summary' | 'potm' | 'over' | 'form' | 'table' | 'profile' | 'profileNS';

/** The graphics that make sense right now: before the toss, while batting, in a chase, at the end. */
export function graphicsFor(state: MatchState): { id: Graphic; label: string; icon: keyof typeof Ionicons.glyphMap }[] {
  const inn = state.current;
  const started = inn.order.length > 0;
  const firstBall = state.innings.length === 1 && !started;
  if (state.result) {
    return [
      { id: 'summary', label: 'Match result', icon: 'trophy' },
      { id: 'potm', label: 'Player of the match', icon: 'star' },
      { id: 'card', label: 'Last innings scorecard', icon: 'list' },
    ];
  }
  if (firstBall) {
    return [
      ...(tossText(state.setup) ? [{ id: 'toss' as const, label: 'Toss', icon: 'disc' as const }] : []),
      { id: 'teams', label: 'Teams', icon: 'people' },
    ];
  }
  if (!started) {
    // Innings break: the first innings done, the chase not begun.
    return [
      { id: 'summary', label: 'Innings summary', icon: 'reader' },
      { id: 'target', label: 'Target', icon: 'flag' },
      { id: 'teams', label: 'Teams', icon: 'people' },
    ];
  }
  return [
    ...(inn.striker ? [{ id: 'batter' as const, label: 'Batter on strike', icon: 'person' as const }] : []),
    ...(inn.striker ? [{ id: 'form' as const, label: 'Batter form — last 5 innings', icon: 'trending-up' as const }] : []),
    ...(inn.striker ? [{ id: 'profile' as const, label: 'Batsman profile', icon: 'person-circle' as const }] : []),
    ...(inn.nonStriker ? [{ id: 'profileNS' as const, label: 'Batsman profile — non-striker', icon: 'person-circle-outline' as const }] : []),
    ...(inn.bowler ? [{ id: 'bowler' as const, label: 'Bowler', icon: 'baseball' as const }] : []),
    { id: 'partnership', label: 'Partnership', icon: 'git-merge' },
    ...(state.target ? [{ id: 'target' as const, label: 'Target and rate needed', icon: 'flag' as const }] : [{ id: 'stats' as const, label: 'Run rate', icon: 'stats-chart' as const }]),
    { id: 'card', label: 'Batting scorecard', icon: 'list' },
    { id: 'bowling', label: 'Bowling figures', icon: 'podium' },
  ];
}

/**
 * The one panel every lower-third graphic is built with (FAISAL, 2026-12-07:
 * the old dark panels were "murda kaala" — dead black; 2026-12-08: no dark
 * graphics left at all): a bright name strip in the team's own colour over a
 * clean white body, the figures as pale chips with dark ink. Family resemblance
 * to the PSL bar: colour on top, light below, nothing black.
 *
 * Item 6: the panel is a gradient surface in the selected scorecard
 * design's family (see graphicTheme/GradientSurface) — white gradient body,
 * glossy team-colour header, accent pinstripe, family font/texture.
 *
 * Sized like the Batsman Profile since item 11 (FAISAL, 2026-12-08: "sab score
 * cards ka size isi tarah karo"): the panel is drawn at the profile's natural
 * width, so OverlayCapture's fit gives every card the profile's frame-filling
 * coverage, with type scaled to read as designed at that size.
 */
function PlayerPanel({ theme, colour, kicker, title, children, width = 1150, titleLines = 1, bodyGap = 14 }: { theme: GraphicTheme; colour: string; kicker: string; title: string; children?: ReactNode; width?: number; titleLines?: number; bodyGap?: number }) {
  const ink = theme.headerInk(colour);
  return (
    <GradientCard theme={theme} width={width}>
      <GradientHeader theme={theme} colour={colour} style={{ paddingHorizontal: 30, paddingTop: 14, paddingBottom: 12 }}>
        <Text style={{ color: ink, opacity: 0.85, fontWeight: '800', fontSize: 16, letterSpacing: 2 }}>{kicker}</Text>
        {/* Long names must never truncate on the stream (FAISAL's demo finding,
            2026-12-08): the title is set in the condensed face the scorecard
            uses, shrinks to fit on native, and sentence-like titles (the toss)
            wrap to a second line instead of being cut. */}
        <Text style={{ ...graphicFont(theme), color: ink, fontWeight: '900', fontSize: 44, letterSpacing: theme.titleTracking }} numberOfLines={titleLines} adjustsFontSizeToFit minimumFontScale={0.6}>
          {title}
        </Text>
      </GradientHeader>
      {children ? <View style={{ paddingHorizontal: 30, paddingBottom: 20, paddingTop: 16, gap: bodyGap }}>{children}</View> : null}
    </GradientCard>
  );
}

/** The figures on the player panel's white body: pale chips, navy values. */
function PlayerFigures({ theme, items }: { theme: GraphicTheme; items: [string, string][] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      {items.map(([k, v]) => (
        <GradientChip key={k} theme={theme} style={{ flex: 1, paddingVertical: 13, alignItems: 'center' }}>
          <Text style={{ ...graphicFont(theme), color: theme.ink, fontWeight: '900', fontSize: 40 }}>{v}</Text>
          <Text style={{ color: theme.muted, fontWeight: '800', fontSize: 14, letterSpacing: 1.5 }}>{k}</Text>
        </GradientChip>
      ))}
    </View>
  );
}

export function GraphicView({ state, graphic, colours, designId, animateScorecard = true, form = null, table = null, profiles = null }: { state: MatchState; graphic: Graphic; colours: [string, string]; designId: string; animateScorecard?: boolean; form?: { name: string; innings: { runs: number; balls: number; out: boolean }[] } | null; table?: { name: string; rows: { name: string; played: number; won: number; lost: number; points: number; nrr: number }[] } | null; profiles?: { striker: BatsmanProfile | null; nonStriker: BatsmanProfile | null } | null }) {
  const inn = state.current;
  const bpo = state.setup.rules.ballsPerOver;
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const name = (id?: string | null) => (names.get(id ?? '') ?? '').toUpperCase();
  const bat = colours[inn.batting];
  const t = graphicTheme(designId);
  const font = graphicFont(t);
  const bowlSide = inn.batting === 0 ? 1 : 0;

  if (graphic === 'table') {
    // The tournament points table (item 42), computed by CameraStudio from the
    // tournament's linked matches and passed in — this view only paints.
    // White-dominant like the current graphics family; the leader's row is
    // tinted gold. With no table data there is nothing honest to show.
    if (!table || !table.rows.length) {
      return (
        <GradientCard theme={t} width={1150} style={{ padding: 30 }}>
          <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 28 }}>POINTS TABLE</Text>
          <Text style={{ color: t.muted, fontWeight: '700', fontSize: 20, marginTop: 8 }}>No table yet for this tournament</Text>
        </GradientCard>
      );
    }
    return (
      <GradientCard theme={t} width={1150}>
        <GradientHeader theme={t} colour={t.accent} style={{ paddingHorizontal: 30, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ ...font, color: t.headerInk(t.accent), fontWeight: '900', fontSize: 28, letterSpacing: 2 }}>POINTS TABLE</Text>
          <Text style={{ color: t.headerInk(t.accent), opacity: 0.9, fontWeight: '900', fontSize: 22, flexShrink: 1, textAlign: 'right' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {table.name.toUpperCase()}
          </Text>
        </GradientHeader>
        <View style={{ paddingHorizontal: 30, paddingVertical: 12 }}>
          <View style={{ flexDirection: 'row', paddingVertical: 8 }}>
            <Text style={{ flex: 1, color: t.muted, fontWeight: '800', fontSize: 18 }}>TEAM</Text>
            {['P', 'W', 'L', 'PTS', 'NRR'].map((h) => (
              <Text key={h} style={{ width: h === 'NRR' ? 118 : 76, textAlign: 'right', color: t.muted, fontWeight: '800', fontSize: 18 }}>
                {h}
              </Text>
            ))}
          </View>
          {table.rows.map((r, i) => (
            <View key={r.name} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 10, marginHorizontal: -10, borderRadius: 10, backgroundColor: i === 0 ? t.leaderTint : 'transparent', borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.chipBorder }}>
              <Text style={{ flex: 1, color: t.ink, fontWeight: i === 0 ? '900' : '700', fontSize: 25 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                {String(i + 1)}. {r.name}
              </Text>
              <Text style={{ width: 76, textAlign: 'right', color: t.ink, fontWeight: '700', fontSize: 23 }}>{String(r.played)}</Text>
              <Text style={{ width: 76, textAlign: 'right', color: t.ink, fontWeight: '700', fontSize: 23 }}>{String(r.won)}</Text>
              <Text style={{ width: 76, textAlign: 'right', color: t.ink, fontWeight: '700', fontSize: 23 }}>{String(r.lost)}</Text>
              <Text style={{ width: 76, textAlign: 'right', color: t.ink, fontWeight: '900', fontSize: 23 }}>{String(r.points)}</Text>
              <Text style={{ width: 118, textAlign: 'right', color: t.ink, fontWeight: '700', fontSize: 23 }}>{`${r.nrr >= 0 ? '+' : ''}${r.nrr.toFixed(2)}`}</Text>
            </View>
          ))}
        </View>
      </GradientCard>
    );
  }
  if (graphic === 'form') {
    // The striker's last five innings (item 28), computed by CameraStudio from
    // the phone's stored matches and passed in — this view only paints. With
    // no history the card falls back to his name and this innings so far: it
    // never shows invented numbers.
    const strikerCard = inn.batters.find((b) => b.player === inn.striker);
    return (
      <GradientCard theme={t} width={1150}>
        <GradientHeader theme={t} colour={bat} style={{ paddingHorizontal: 30, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ ...font, color: t.headerInk(bat), fontWeight: '900', fontSize: 28, letterSpacing: 2 }}>BATTER FORM</Text>
          <Text style={{ color: t.headerInk(bat), opacity: 0.9, fontWeight: '900', fontSize: 24 }}>LAST 5 INNINGS</Text>
        </GradientHeader>
        <View style={{ paddingHorizontal: 30, paddingVertical: 18 }}>
          <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 36 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {(form?.name ?? name(inn.striker)).toUpperCase()}
          </Text>
          {form && form.innings.length ? (
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
              {form.innings.map((f, i) => (
                <GradientChip key={i} theme={t} style={{ minWidth: 118, alignItems: 'center', paddingVertical: 13, paddingHorizontal: 10 }}>
                  <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 34 }}>
                    {String(f.runs)}
                    {f.out ? '' : '*'}
                  </Text>
                  <Text style={{ color: t.muted, fontWeight: '700', fontSize: 15 }}>{String(f.balls)} BALLS</Text>
                </GradientChip>
              ))}
            </View>
          ) : (
            <Text style={{ color: t.muted, fontWeight: '700', fontSize: 22, marginTop: 8 }}>
              {strikerCard ? `This innings: ${String(strikerCard.runs)} (${String(strikerCard.balls)}) — no earlier innings on this phone` : 'No earlier innings on this phone'}
            </Text>
          )}
        </View>
        <GradientFooter theme={t} style={{ paddingHorizontal: 30, paddingVertical: 13 }}>
          <Text style={{ ...font, color: t.footerInk, fontWeight: '900', fontSize: 22, letterSpacing: 1 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {state.setup.teams[inn.batting].name.toUpperCase()} · {String(inn.runs)}/{String(inn.wickets)} · {oversText(inn.legalBalls, bpo)} OV
          </Text>
        </GradientFooter>
      </GradientCard>
    );
  }
  if (graphic === 'profile' || graphic === 'profileNS') {
    // The full-screen BATSMAN PROFILE (item 9, FAISAL's broadcast reference):
    // his career line as big label/value rows, his name in a banner along the
    // bottom, the frame filled edge to edge. NO player photo, ever — the
    // photo's place on the right is the TEAM LOGO, large. The career numbers
    // are computed by CameraStudio from the phone's stored matches and passed
    // in (engine/profile) — this view only paints, and with no career row it
    // shows his name alone rather than invented numbers.
    const onStrike = graphic === 'profile';
    const p = onStrike ? profiles?.striker : profiles?.nonStriker;
    const team = state.setup.teams[inn.batting];
    if (!p) {
      return (
        <PlayerPanel theme={t} colour={bat} kicker="BATSMAN PROFILE" title={name(onStrike ? inn.striker : inn.nonStriker)}>
          <Text style={{ color: t.muted, fontWeight: '700', fontSize: 22 }}>No career numbers on this phone yet</Text>
        </PlayerPanel>
      );
    }
    const ink = t.headerInk(bat);
    const logo = logoImageSource(team.logoUrl);
    const rows: [string, string][] = [
      ['MATCHES', String(p.matches)],
      ['RUNS', String(p.runs)],
      ['AVERAGE', p.average === null ? '—' : p.average.toFixed(2)],
      ['SR', p.strikeRate === null ? '—' : p.strikeRate.toFixed(2)],
      ['100/50', `${String(p.hundreds)}/${String(p.fifties)}`],
      ['HIGH SCORE', `${String(p.highest)}${p.highestNotOut ? '*' : ''}`],
    ];
    return (
      <GradientCard theme={t} width={1150}>
        <GradientHeader theme={t} colour={bat} style={{ paddingHorizontal: 28, paddingTop: 15, paddingBottom: 13 }}>
          <Text style={{ ...font, color: ink, fontWeight: '900', fontSize: 42, letterSpacing: t.titleTracking }}>BATSMAN PROFILE</Text>
          <Text style={{ color: ink, opacity: 0.85, fontWeight: '800', fontSize: 15, letterSpacing: 2 }} numberOfLines={1}>
            {`${state.setup.teams[0].name.toUpperCase()} v ${state.setup.teams[1].name.toUpperCase()}`}
          </Text>
        </GradientHeader>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1, paddingLeft: 28, paddingVertical: 16, gap: 9 }}>
            {rows.map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row', height: 60 }}>
                <LinearGradient colors={t.headerStops(bat)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 248, justifyContent: 'center', paddingHorizontal: 18, borderTopLeftRadius: t.chipRadius, borderBottomLeftRadius: t.chipRadius }}>
                  <Text style={{ color: ink, fontWeight: '900', fontSize: 20, letterSpacing: 1.5 }}>{k}</Text>
                </LinearGradient>
                <LinearGradient colors={t.chipGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 22, borderTopRightRadius: t.chipRadius, borderBottomRightRadius: t.chipRadius, borderWidth: 1, borderColor: t.chipBorder }}>
                  <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 36 }}>{v}</Text>
                </LinearGradient>
              </View>
            ))}
          </View>
          <View style={{ width: 320, alignItems: 'center', justifyContent: 'center', paddingVertical: 16, paddingRight: 28, gap: 12 }}>
            {logo ? (
              <View style={{ width: 236, height: 236, borderRadius: 24, backgroundColor: t.rowAlt, alignItems: 'center', justifyContent: 'center' }}>
                <Image source={logo} style={{ width: 208, height: 208 }} resizeMode="contain" />
              </View>
            ) : (
              <TeamDot name={team.name} colour={bat} size={220} />
            )}
            <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 25, textAlign: 'center' }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6}>
              {team.name.toUpperCase()}
            </Text>
            <View style={{ backgroundColor: t.leaderTint, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999 }}>
              <Text style={{ color: t.ink, fontWeight: '900', fontSize: 13, letterSpacing: 1.5 }}>{onStrike ? 'ON STRIKE' : 'AT THE CREASE'}</Text>
            </View>
          </View>
        </View>
        <LinearGradient colors={t.chipGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 3, borderTopColor: t.stripeColour(bat), paddingHorizontal: 28, paddingVertical: 12, gap: 16 }}>
          <LinearGradient colors={t.headerStops(bat)} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ width: 14, alignSelf: 'stretch', borderRadius: 4 }} />
          <Text style={{ flex: 1, ...font, color: t.ink, fontWeight: '900', fontSize: 46 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {p.name.toUpperCase()}
          </Text>
          <Text style={{ color: t.muted, fontWeight: '900', fontSize: 16, letterSpacing: 1.5 }}>{team.short.toUpperCase()}</Text>
        </LinearGradient>
      </GradientCard>
    );
  }
  if (graphic === 'summary') return <ScoreImage state={state} colours={colours} big designId={designId} />;
  if (graphic === 'card' || graphic === 'bowling') {
    const played = state.innings.filter((i) => i.order.length > 0);
    const show = inn.order.length > 0 ? inn : (played[played.length - 1] ?? inn);
    return (
      <GradientCard theme={t} width={1150} style={{ padding: 16, paddingBottom: 0 }}>
        <InningsCard state={state} inn={show} colour={graphic === 'bowling' ? colours[show.batting === 0 ? 1 : 0] : colours[show.batting]} colours={colours} part={graphic === 'bowling' ? 'bowling' : 'batting'} animate={animateScorecard} big designId={designId} />
      </GradientCard>
    );
  }
  if (graphic === 'toss') {
    return <PlayerPanel theme={t} colour={colours[state.setup.toss?.winner ?? 0]} kicker="THE TOSS" title={tossText(state.setup) ?? ''} titleLines={2} />;
  }
  if (graphic === 'teams') {
    return (
      <View style={{ flexDirection: 'row', gap: 20 }}>
        {([0, 1] as const).map((side) => (
          <PlayerPanel key={side} theme={t} colour={colours[side]} kicker="PLAYING XI" title={state.setup.teams[side].name.toUpperCase()} width={565} titleLines={2} bodyGap={8}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <TeamDot name={state.setup.teams[side].name} colour={colours[side]} size={60} logoUrl={state.setup.teams[side].logoUrl} />
              <Text style={{ color: t.muted, fontWeight: '700', fontSize: 19 }}>{String(state.setup.teams[side].players.length)} players</Text>
            </View>
            {state.setup.teams[side].players.map((p, i) => (
              <Text key={p.id} style={{ color: t.ink, fontWeight: '700', fontSize: 22 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                <Text style={{ color: 'rgba(16,27,58,0.45)' }}>{String(i + 1).padStart(2, ' ')} </Text>
                {p.name.toUpperCase()}
              </Text>
            ))}
          </PlayerPanel>
        ))}
      </View>
    );
  }
  if (graphic === 'batter') {
    const b = inn.batters.find((x) => x.player === inn.striker);
    const sr = b && b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0';
    // The matchup this innings (item 37): the striker's record against the
    // current bowler in THIS match, when they have met — the graphics carry
    // the same data the scoring screen shows from all stored matches.
    const mu = inn.striker && inn.bowler ? matchupInMatch(state, inn.striker, inn.bowler) : null;
    return (
      <PlayerPanel theme={t} colour={bat} kicker={`${state.setup.teams[inn.batting].short.toUpperCase()} · ON STRIKE`} title={name(inn.striker)}>
        <PlayerFigures theme={t}
          items={[
            ['RUNS', String(b?.runs ?? 0)],
            ['BALLS', String(b?.balls ?? 0)],
            ['4s', String(b?.fours ?? 0)],
            ['6s', String(b?.sixes ?? 0)],
            ['SR', sr],
          ]}
        />
        {mu ? (
          <Text style={{ color: t.muted, fontWeight: '700', fontSize: 18 }}>
            {`v ${name(inn.bowler)} · ${matchupLine(mu)} (this match)`}
          </Text>
        ) : null}
      </PlayerPanel>
    );
  }
  if (graphic === 'bowler') {
    const w = inn.bowlers.find((x) => x.player === inn.bowler);
    const pal = designById(designId).palette;
    const chips = inn.thisOver.map((m) => chipFor(m, pal));
    const muB = inn.striker && inn.bowler ? matchupInMatch(state, inn.striker, inn.bowler) : null;
    return (
      <PlayerPanel theme={t} colour={colours[bowlSide]} kicker={`${state.setup.teams[bowlSide].short.toUpperCase()} · BOWLING`} title={name(inn.bowler)}>
        <PlayerFigures theme={t}
          items={[
            ['OVERS', oversText(w?.balls ?? 0, bpo)],
            ['MAIDENS', String(w?.maidens ?? 0)],
            ['RUNS', String(w?.runs ?? 0)],
            ['WICKETS', String(w?.wickets ?? 0)],
            ['ECON', w && w.balls ? ((w.runs * bpo) / w.balls).toFixed(1) : '0.0'],
          ]}
        />
        {muB ? (
          <Text style={{ color: t.muted, fontWeight: '700', fontSize: 18 }}>
            {`v ${name(inn.striker)} · ${matchupLine(muB)} (this match)`}
          </Text>
        ) : null}
        {chips.length ? (
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Text style={{ color: t.muted, fontWeight: '800', fontSize: 16, letterSpacing: 1.5 }}>THIS OVER</Text>
            {chips.map((ch, i) => (
              <View key={i} style={{ minWidth: 50, height: 50, paddingHorizontal: 9, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: ch.bg === 'transparent' ? t.rowAlt : ch.bg, borderWidth: ch.border ? 1.5 : 0, borderColor: ch.border ?? 'transparent' }}>
                <Text style={{ color: ch.bg === 'transparent' ? t.ink : ch.fg, fontWeight: '900', fontSize: 22 }}>{ch.label}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </PlayerPanel>
    );
  }
  if (graphic === 'partnership') {
    // The stand in progress, redesigned full-frame (item 12, FAISAL: the old
    // two-chip panel stretched to this size was "level sahi nahi" — sparse,
    // below the profile's standard). Built the way broadcasts show it: the
    // partnership itself as the huge centrepiece with its run rate, a
    // contribution bar split between the pair by their runs, and a block per
    // batter underneath. The figures are the innings' own — stand runs/balls
    // since the last wicket (engine/partnership) and each batter's card
    // (runs, balls, 4s, 6s) exactly as the batter panel shows them.
    const stand = partnership(inn);
    const rate = stand.balls ? ((stand.runs * bpo) / stand.balls).toFixed(2) : '0.00';
    const pair = [inn.striker, inn.nonStriker]
      .map((id) => inn.batters.find((x) => x.player === id))
      .filter((b): b is BatterCard => b !== undefined);
    const split = pair.length === 2 ? contributionSplit(pair[0].runs, pair[1].runs) : null;
    const team = state.setup.teams[inn.batting];
    const ink = t.headerInk(bat);
    const logo = logoImageSource(team.logoUrl);
    const wicketLabel = `${String(inn.wickets + 1)}${['ST', 'ND', 'RD'][inn.wickets] ?? 'TH'} WICKET`;
    return (
      <GradientCard theme={t} width={1150}>
        <GradientHeader theme={t} colour={bat} style={{ paddingHorizontal: 28, paddingTop: 15, paddingBottom: 13, flexDirection: 'row', alignItems: 'center', gap: 20 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ ...font, color: ink, fontWeight: '900', fontSize: 42, letterSpacing: t.titleTracking }}>PARTNERSHIP</Text>
            <Text style={{ color: ink, opacity: 0.85, fontWeight: '800', fontSize: 15, letterSpacing: 2 }} numberOfLines={1}>
              {`${wicketLabel} · ${state.setup.teams[0].name.toUpperCase()} v ${state.setup.teams[1].name.toUpperCase()}`}
            </Text>
          </View>
          {logo ? (
            <View style={{ width: 68, height: 68, borderRadius: 14, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
              <Image source={logo} style={{ width: 56, height: 56 }} resizeMode="contain" />
            </View>
          ) : (
            <TeamDot name={team.name} colour={bat} size={60} logoUrl={team.logoUrl} />
          )}
        </GradientHeader>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 28, paddingTop: 20, gap: 30 }}>
          <View>
            <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 124, lineHeight: 126 }}>{String(stand.runs)}</Text>
            <Text style={{ color: t.muted, fontWeight: '800', fontSize: 16, letterSpacing: 2.5 }}>RUNS</Text>
          </View>
          <View style={{ flex: 1 }}>
            <PlayerFigures theme={t}
              items={[
                ['BALLS', String(stand.balls)],
                ['RUN RATE', rate],
              ]}
            />
          </View>
        </View>
        {split && pair.length === 2 ? (
          <View style={{ paddingHorizontal: 28, paddingTop: 22 }}>
            <View style={{ flexDirection: 'row', height: 64, borderRadius: 14, overflow: 'hidden' }}>
              <LinearGradient colors={t.headerStops(bat)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: split.aFlex, justifyContent: 'center', paddingHorizontal: 18, borderRightWidth: 3, borderRightColor: '#FFFFFF' }}>
                {split.aLabelled ? (
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: ink, fontWeight: '900', fontSize: 22 }}>
                    {`${name(pair[0].player)} · ${String(pair[0].runs)}`}
                  </Text>
                ) : null}
              </LinearGradient>
              <LinearGradient colors={t.footerGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: split.bFlex, justifyContent: 'center', paddingHorizontal: 18, alignItems: 'flex-end' }}>
                {split.bLabelled ? (
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 22 }}>
                    {`${name(pair[1].player)} · ${String(pair[1].runs)}`}
                  </Text>
                ) : null}
              </LinearGradient>
            </View>
          </View>
        ) : null}
        {pair.length ? (
          <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 28, paddingTop: 16, paddingBottom: 24 }}>
            {pair.map((b) => {
              const sr = b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0';
              return (
                <GradientChip key={b.player} theme={t} style={{ flex: 1, paddingVertical: 15, paddingHorizontal: 20 }}>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: t.ink, fontWeight: '900', fontSize: 25 }}>
                    {name(b.player)}
                    {b.player === inn.striker ? ' *' : ''}
                  </Text>
                  <Text style={{ ...font, color: t.ink, fontWeight: '900', fontSize: 46, marginTop: 2 }}>
                    {String(b.runs)} <Text style={{ color: t.muted, fontSize: 30 }}>({String(b.balls)})</Text>
                  </Text>
                  <Text style={{ color: t.muted, fontWeight: '700', fontSize: 17, marginTop: 2 }}>{`4s ${String(b.fours)} · 6s ${String(b.sixes)} · SR ${sr}`}</Text>
                </GradientChip>
              );
            })}
          </View>
        ) : null}
      </GradientCard>
    );
  }
  if (graphic === 'target') {
    const ch = chase(state);
    const target = state.target ?? inn.runs + 1;
    return (
      <PlayerPanel theme={t} colour={bat} kicker={`${state.setup.teams[inn.batting].name.toUpperCase()} NEED`} title={ch ? `${String(ch.runs)} RUNS FROM ${String(ch.balls)} BALLS` : `TARGET ${String(target)}`}>
        <PlayerFigures theme={t}
          items={[
            ['TARGET', String(target)],
            ['SCORE', `${String(inn.runs)}/${String(inn.wickets)}`],
            ['CRR', inn.legalBalls ? ((inn.runs * bpo) / inn.legalBalls).toFixed(2) : '0.00'],
            ['RRR', ch ? ch.rate.toFixed(2) : '-'],
          ]}
        />
      </PlayerPanel>
    );
  }
  if (graphic === 'potm') {
    const p = playerOfTheMatch(state, 1)[0];
    return (
      <PlayerPanel theme={t} colour={p ? colours[p.team] : t.accent} kicker="PLAYER OF THE MATCH" title={p ? p.name.toUpperCase() : '—'}>
        {p ? <Text style={{ color: t.ink, fontWeight: '800', fontSize: 32 }}>{p.reason}</Text> : null}
      </PlayerPanel>
    );
  }
  if (graphic === 'over') {
    // The end-of-over card in the selected design's family (item 6): white
    // gradient body, glossy batting-colour header (navy for PSL/Arrow), the
    // over's story in one line and the situation on the footer strip.
    const d = endOfOverData(state);
    if (!d) return <PlayerPanel theme={t} colour={bat} kicker="END OF OVER" title={state.setup.teams[inn.batting].short.toUpperCase()} />;
    return (
      <GradientCard theme={t} width={1150}>
        <GradientHeader theme={t} colour={bat} style={{ paddingHorizontal: 30, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ ...font, color: t.headerInk(bat), fontWeight: '900', fontSize: 28, letterSpacing: 2 }}>END OF OVER {String(d.overNumber)}</Text>
          <Text style={{ ...font, color: t.headerInk(bat), fontWeight: '900', fontSize: 28 }}>
            {String(d.runs)} RUNS{d.wickets ? ` · ${String(d.wickets)} WKT${d.wickets > 1 ? 'S' : ''}` : ''}
          </Text>
        </GradientHeader>
        <View style={{ paddingHorizontal: 30, paddingVertical: 18, gap: 8 }}>
          {d.batsmen.map((b) => (
            <Text key={b} style={{ ...font, color: t.ink, fontWeight: '800', fontSize: 30 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
              {b}
            </Text>
          ))}
          <Text style={{ color: t.muted, fontWeight: '700', fontSize: 23 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {d.bowlerName} — this over {d.bowlerOver}
          </Text>
        </View>
        <GradientFooter theme={t} style={{ paddingHorizontal: 30, paddingVertical: 13 }}>
          <Text style={{ ...font, color: t.footerInk, fontWeight: '900', fontSize: 25, letterSpacing: 1 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {d.situation}
          </Text>
        </GradientFooter>
      </GradientCard>
    );
  }
  // Run rate: the strip's facts as big figures.
  const crr = inn.legalBalls ? ((inn.runs * bpo) / inn.legalBalls).toFixed(2) : '0.00';
  const projected = inn.legalBalls ? Math.round((inn.runs / inn.legalBalls) * state.setup.overs * bpo) : 0;
  return (
    <PlayerPanel theme={t} colour={bat} kicker={state.setup.teams[inn.batting].name.toUpperCase()} title={`${String(inn.runs)}/${String(inn.wickets)} · ${oversText(inn.legalBalls, bpo)} OV`}>
      <PlayerFigures theme={t}
        items={[
          ['RUN RATE', crr],
          ['PROJECTED', String(projected)],
          ['EXTRAS', String(inn.extras.wide + inn.extras.noball + inn.extras.bye + inn.extras.legbye)],
        ]}
      />
    </PlayerPanel>
  );
}
