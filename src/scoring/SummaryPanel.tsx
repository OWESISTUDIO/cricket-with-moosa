import { LinearGradient } from 'expo-linear-gradient';
import { View, type ViewStyle } from 'react-native';
import { readableOn, shadeHex } from '@/design/themes';
import { CONDENSED, TABULAR } from '@/design/type';
import { chase, oversText } from '@/engine/replay';
import { inningsTopBatters, inningsTopBowlers } from '@/engine/top';
import type { MatchState } from '@/engine/types';
import { Text } from '@/ui/Text';
import { ChromePanel, SILVER_INK, SilverBand, TeamLogoDisc } from './BroadcastPanel';
import { graphicTheme } from '@/camera/graphicTheme';
import { graphicFont } from '@/camera/GradientSurface';

/** The result the way the TV footer writes it: "ROYAL XI WON BY 6 WICKETS". */
export function resultHeadline(state: MatchState): string {
  const r = state.result;
  if (r) {
    return r.kind === 'tie'
      ? 'MATCH TIE'
      : r.kind === 'abandoned'
        ? 'MATCH ROKA GAYA'
        : `${state.setup.teams[r.winner].name.toUpperCase()} WON BY ${String(r.margin)} ${r.by === 'runs' ? (r.margin === 1 ? 'RUN' : 'RUNS') : r.margin === 1 ? 'WICKET' : 'WICKETS'}${r.superOver ? ' (SUPER OVER)' : ''}`;
  }
  const ch = chase(state);
  if (ch) return `${state.setup.teams[state.current.batting].name.toUpperCase()} NEED ${String(ch.runs)} FROM ${String(ch.balls)} BALLS`;
  if (state.target) return `TARGET ${String(state.target)}`;
  return 'MATCH IN PROGRESS';
}

/** "20 Overs" when the innings used whole overs, "19.3 Overs" when it did not. */
const oversLabel = (balls: number, bpo: number) => (balls % bpo === 0 ? `${String(balls / bpo)} Overs` : `${oversText(balls, bpo)} Overs`);

/**
 * The match summary as a TV graphic: a chrome-framed floating panel with a silver
 * "MATCH SUMMARY" header, one block per innings — the header band in that innings'
 * batting team's own colour, the rows white under it (FAISAL, 2026-12-07: white
 * dominant, colour as the band accent only, like the Australia/NZ graphic; top four
 * batters on the left, top four bowlers on the right) — and the result on a gold
 * strip, as the reference writes it. Shared by the match-end card and the summary
 * picture/graphic. The arrangement and content are unchanged.
 */
export function MatchSummaryPanel({ state, colours, style, big = false, designId }: { state: MatchState; colours: [string, string]; style?: ViewStyle; big?: boolean; designId?: string }) {
  // Item 6: on the stream graphic the summary follows the selected design's
  // family; in the app (no designId) it keeps the chrome/silver card.
  const theme = designId ? graphicTheme(designId) : null;
  const font = theme ? graphicFont(theme) : { fontFamily: CONDENSED };
  const bpo = state.setup.rules.ballsPerOver;
  const played = state.innings.filter((i) => i.order.length > 0);
  return (
    <View style={[{ position: 'relative', marginTop: 12 }, style]}>
      <ChromePanel>
        {theme ? (
          <LinearGradient colors={theme.footerGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ alignItems: 'center', paddingHorizontal: big ? 24 : 14, paddingVertical: big ? 13 : 9 }}>
            <Text style={{ ...font, color: theme.footerInk, fontWeight: '900', fontSize: big ? 27 : 17, letterSpacing: 2.5 }}>MATCH SUMMARY</Text>
          </LinearGradient>
        ) : (
          <SilverBand center big={big}>
            <Text style={{ fontFamily: CONDENSED, color: SILVER_INK, fontWeight: '900', fontSize: big ? 27 : 17, letterSpacing: 2.5 }}>MATCH SUMMARY</Text>
          </SilverBand>
        )}
        {played.map((inn) => {
          const team = state.setup.teams[inn.batting];
          const colour = colours[inn.batting];
          const headBg = shadeHex(colour, -0.12);
          const headInk = theme ? theme.headerInk(colour) : readableOn(headBg);
          const bats = inningsTopBatters(state, inn, 4);
          const bowls = inningsTopBowlers(state, inn, 4);
          const rows = Math.max(bats.length, bowls.length);
          return (
            <View key={inn.batting}>
              <LinearGradient colors={theme ? theme.headerStops(colour) : [headBg, headBg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: big ? 14 : 9, paddingHorizontal: big ? 22 : 12, paddingVertical: big ? 11 : 8 }}>
                <TeamLogoDisc team={team} colour={colour} size={big ? 48 : 32} />
                <Text style={{ ...font, flex: 1, color: headInk, fontWeight: '900', fontSize: big ? 26 : 16.5, letterSpacing: 0.7 }} numberOfLines={1}>
                  {team.name.toUpperCase()}
                </Text>
                <Text style={{ ...font, ...TABULAR, color: headInk, opacity: 0.85, fontWeight: '700', fontSize: big ? 19 : 13 }}>
                  {oversLabel(inn.legalBalls, bpo)}
                  {'  |  '}
                </Text>
                <Text style={{ ...font, ...TABULAR, color: headInk, fontWeight: '900', fontSize: big ? 29 : 19 }}>
                  {inn.runs}-{inn.wickets}
                </Text>
              </LinearGradient>
              {Array.from({ length: rows }, (_, i) => {
                const bg = i % 2 === 0 ? '#FFFFFF' : (theme?.rowAlt ?? '#F1F4F8');
                const ink = theme?.ink ?? '#18243A';
                const bat = bats[i];
                const bowl = bowls[i];
                const nm = { ...font, color: ink, fontWeight: '700' as const, fontSize: big ? 18 : 12, letterSpacing: 0.2 };
                const vl = { ...font, ...TABULAR, color: ink, textAlign: 'right' as const };
                return (
                  <View key={i} style={{ flexDirection: 'row', backgroundColor: bg, paddingHorizontal: big ? 18 : 10, paddingVertical: big ? 7 : 5 }}>
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 6 }}>
                      {bat ? (
                        <>
                          <Text style={[nm, { flex: 1 }]} numberOfLines={1}>
                            {bat.name.toUpperCase()}
                          </Text>
                          <Text style={[vl, { width: big ? 44 : 25, fontWeight: '900', fontSize: big ? 20 : 13 }]}>{bat.runs}</Text>
                          <Text style={[vl, { width: big ? 38 : 23, fontWeight: '600', fontSize: big ? 16 : 11.5, opacity: 0.85 }]}>{bat.balls}</Text>
                        </>
                      ) : null}
                    </View>
                    <View style={{ width: 1, backgroundColor: '#18243A', opacity: 0.14 }} />
                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 6 }}>
                      {bowl ? (
                        <>
                          <Text style={[nm, { flex: 1 }]} numberOfLines={1}>
                            {bowl.name.toUpperCase()}
                          </Text>
                          <Text style={[vl, { width: big ? 62 : 37, fontWeight: '900', fontSize: big ? 20 : 13 }]}>
                            {bowl.wickets}-{bowl.runs}
                          </Text>
                          <Text style={[vl, { width: big ? 42 : 26, fontWeight: '600', fontSize: big ? 16 : 11.5, opacity: 0.85 }]}>{bowl.overs}</Text>
                        </>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          );
        })}
        <LinearGradient colors={theme ? theme.pinstripe : ['#F7C948', '#E8A90C']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingHorizontal: big ? 24 : 14, paddingVertical: big ? 13 : 9, alignItems: 'center' }}>
          <Text style={{ ...font, color: theme ? theme.headerInk(theme.accent) : '#2A1E00', fontWeight: '900', fontSize: big ? 25 : 15.5, letterSpacing: 1.2, textAlign: 'center' }} numberOfLines={2}>
            {resultHeadline(state)}
          </Text>
        </LinearGradient>
      </ChromePanel>
    </View>
  );
}
