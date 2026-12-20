import type { ReactNode } from 'react';
import { StyleSheet, View, type TextStyle } from 'react-native';
import { Text } from '@/ui/Text';
import { readableOn, shadeHex } from '@/design/themes';
import { CONDENSED, TABULAR } from '@/design/type';
import { dismissalText, economy, yetToBat } from '@/engine/cardText';
import { inningsQuotaOvers, oversText } from '@/engine/replay';
import type { InningsState, MatchState, TeamSetup } from '@/engine/types';
import { radius, space, useColors } from '@/ui/tokens';
import { ChromePanel, NOT_OUT_RED, SILVER_INK, SilverBand, SilverCap, TeamLogoDisc } from './BroadcastPanel';
import { LinearGradient } from 'expo-linear-gradient';
import { graphicTheme, type GraphicTheme } from '@/camera/graphicTheme';
import { GradientFooter, graphicFont } from '@/camera/GradientSurface';

/** The plain app palette for the sections that live under the panel (chase strip, fall of wickets). */
const PLAIN = { ink: '#18243A', muted: '#66758B', line: '#E0E7F0', shade: '#F3F6FA' };

const cond: TextStyle = { fontFamily: CONDENSED };

/**
 * One innings as a TV broadcast graphic: a chrome-framed panel floating over the
 * picture, the team's own colour carried ONLY by the header band (FAISAL, 2026-12-07,
 * from the Australia/NZ summary: the colour must not drench the whole card) over a
 * white body — batters run down in white and pale grey rows with the not-out pair on
 * a solid red band; a silver footer carries EXTRAS · OVERS · TOTAL. The team badge
 * sits in a disc overlapping the panel's top-left corner. Fall of wickets and the
 * chase line stay under the panel. The arrangement and content are unchanged.
 */
export function InningsCard({
  state,
  inn,
  colour,
  colours,
  part = 'all',
  big = false,
  designId,
}: {
  state: MatchState;
  inn: InningsState;
  colour?: string;
  colours?: [string, string];
  part?: 'all' | 'batting' | 'bowling';
  animate?: boolean;
  /**
   * The stream-graphic size (item 11): the card drawn at the Batsman Profile's
   * natural width with type and rows scaled to match, so the stream fit fills
   * the frame the way the profile does. The batting rows go one-line compact
   * (name and dismissal side by side) — eleven two-line rows cannot fit a 16:9
   * frame at this scale. App screens and the WhatsApp pictures keep the base
   * size and the two-line rows.
   */
  big?: boolean;
  /**
   * The selected scorecard design (item 6): when given — the stream graphic
   * passes it — the header band, sub-band, row tints and totals footer take
   * that design family's gradients/ink/font. App screens and the WhatsApp
   * pictures pass nothing and keep the classic chrome/silver card.
   */
  designId?: string;
}) {
  const c = useColors();
  const theme = designId ? graphicTheme(designId) : null;
  const ink = theme?.ink ?? PLAIN.ink;
  const muted = theme?.muted ?? PLAIN.muted;
  const rowAlt = theme?.rowAlt ?? '#F1F4F8';
  const names = new Map(state.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const name = (id: string | undefined) => names.get(id ?? '') ?? '?';
  const bpo = state.setup.rules.ballsPerOver;
  const batTeam = state.setup.teams[inn.batting];
  const bowlTeam = state.setup.teams[inn.batting === 0 ? 1 : 0];
  const batColour = colours ? colours[inn.batting] : (colour ?? c.primary);
  const bowlColour = colours ? colours[inn.batting === 0 ? 1 : 0] : (colour ?? c.primary);
  const waiting = yetToBat(inn, state.setup);
  const extras = inn.extras.wide + inn.extras.noball + inn.extras.bye + inn.extras.legbye;
  const chase = inn === state.current ? state.target : null;
  const title = `${state.setup.title.toUpperCase()}${inn.superOver ? ' · SUPER OVER' : ''}`;

  const head: TextStyle = { ...(theme ? graphicFont(theme) : cond), color: muted, fontSize: big ? 17 : 11, fontWeight: '800', letterSpacing: 1 };

  return (
    <View style={{ marginBottom: space(4) }}>
      {part !== 'bowling' ? (
        <TvPanel team={batTeam} colour={batColour} big={big} theme={theme}>
          <SubBand colour={batColour} title={title} big={big} theme={theme}>
            <Text style={[colHead(batColour, big ? 88 : 42, big)]}>RUNS</Text>
            <Text style={[colHead(batColour, big ? 88 : 42, big)]}>BALLS</Text>
          </SubBand>
          {inn.batters.map((b, idx) => {
            const notOut = !b.out;
            const bg = notOut ? NOT_OUT_RED : idx % 2 === 0 ? '#FFFFFF' : rowAlt;
            const ink = notOut ? '#FFFFFF' : (theme?.ink ?? PLAIN.ink);
            return (
              <View
                key={b.player}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: bg,
                  paddingHorizontal: big ? 22 : 12,
                  paddingVertical: big ? 6 : 6,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: notOut ? 'rgba(255,255,255,0.25)' : PLAIN.line,
                }}
              >
                {big ? (
                  // One line at stream size: name first (never cut), the dismissal
                  // after it on the same line — the only way eleven batters fit
                  // the frame at profile scale.
                  <View style={{ flex: 1, paddingRight: 10, flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
                    <Text style={[cond, { flexShrink: 1, minWidth: 0, color: ink, fontWeight: '900', fontSize: 21, letterSpacing: 0.4 }]} numberOfLines={1}>
                      {name(b.player).toUpperCase()}
                      {notOut && b.player === inn.striker ? ' *' : ''}
                    </Text>
                    <Text style={{ flex: 1, color: ink, opacity: notOut ? 1 : 0.66, fontSize: 16, fontWeight: notOut ? '800' : '500', letterSpacing: notOut ? 1.8 : 0 }} numberOfLines={1}>
                      {notOut ? 'NOT OUT' : dismissalText(b.out!, name)}
                    </Text>
                  </View>
                ) : (
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={[cond, { color: ink, fontWeight: '900', fontSize: 14.5, letterSpacing: 0.4 }]}>
                      {name(b.player).toUpperCase()}
                      {notOut && b.player === inn.striker ? ' *' : ''}
                    </Text>
                    <Text style={{ color: ink, opacity: notOut ? 1 : 0.72, fontSize: notOut ? 11.5 : 11, fontWeight: notOut ? '800' : '500', letterSpacing: notOut ? 1.8 : 0 }}>
                      {notOut ? 'NOT OUT' : dismissalText(b.out!, name)}
                    </Text>
                  </View>
                )}
                <Text style={[cond, TABULAR, { width: big ? 88 : 42, textAlign: 'right', color: ink, fontWeight: '900', fontSize: big ? 25 : 16.5 }]}>{b.runs}</Text>
                <Text style={[cond, TABULAR, { width: big ? 88 : 42, textAlign: 'right', color: ink, fontWeight: '700', fontSize: big ? 19 : 13.5, opacity: 0.9 }]}>{b.balls}</Text>
              </View>
            );
          })}
          {inn.order.length > 0 && waiting.length > 0 ? (
            big ? (
              // At stream size the waiting names run as one wrapped block under
              // their head — a row each would push the card past the frame.
              <View style={{ backgroundColor: theme?.rowAlt ?? '#E8EDF3', paddingHorizontal: 22, paddingTop: 10, paddingBottom: 12 }}>
                <Text style={[cond, { color: muted, fontWeight: '800', fontSize: 15, letterSpacing: 1.8, marginBottom: 5 }]}>YET TO BAT</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 26, rowGap: 3 }}>
                  {waiting.map((id) => (
                    <Text key={id} style={[cond, { color: ink, opacity: 0.85, fontWeight: '700', fontSize: 18, letterSpacing: 0.4 }]}>
                      {name(id).toUpperCase()}
                    </Text>
                  ))}
                </View>
              </View>
            ) : (
              [
                <View key="ytb-head" style={{ backgroundColor: theme?.rowAlt ?? '#E8EDF3', paddingHorizontal: 12, paddingTop: 7, paddingBottom: 1 }}>
                  <Text style={[cond, { color: muted, fontWeight: '800', fontSize: 10, letterSpacing: 1.8 }]}>YET TO BAT</Text>
                </View>,
                ...waiting.map((id, i) => (
                  <View key={id} style={{ backgroundColor: theme?.rowAlt ?? '#E8EDF3', paddingHorizontal: 12, paddingTop: 3.5, paddingBottom: i === waiting.length - 1 ? 8 : 3.5 }}>
                    <Text style={[cond, { color: ink, opacity: 0.85, fontWeight: '700', fontSize: 13.5, letterSpacing: 0.4 }]}>
                      {name(id).toUpperCase()}
                    </Text>
                  </View>
                )),
              ]
            )
          ) : null}
          <TotalsFooter inn={inn} extras={extras} bpo={bpo} big={big} theme={theme} />
        </TvPanel>
      ) : null}

      {chase !== null && part !== 'bowling' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: big ? 16 : 10, marginTop: space(3), paddingHorizontal: big ? 22 : 12, paddingVertical: big ? 12 : 8, backgroundColor: theme?.rowAlt ?? PLAIN.shade, borderRadius: radius.md }}>
          <Text style={[head, { color: ink }]}>TARGET {chase}</Text>
          {!state.result ? (
            <Text style={{ color: muted, flex: 1, fontSize: big ? 19 : 12 }}>
              {Math.max(0, chase - inn.runs)} needed from {Math.max(0, inningsQuotaOvers(state, inn) * bpo - inn.legalBalls)} balls
            </Text>
          ) : null}
        </View>
      ) : null}

      {part !== 'bowling' && inn.fallOfWickets.length ? (
        <View style={{ marginTop: space(3), paddingHorizontal: 4 }}>
          <Text style={[head, { marginBottom: big ? 8 : 6 }]}>FALL OF WICKETS</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: big ? 10 : 6 }}>
            {inn.fallOfWickets.map((f) => (
              <View key={f.wicket} style={{ backgroundColor: theme?.rowAlt ?? PLAIN.shade, borderWidth: 1, borderColor: theme?.chipBorder ?? PLAIN.line, borderRadius: big ? radius.md : radius.sm, paddingHorizontal: big ? 14 : 8, paddingVertical: big ? 7 : 4 }}>
                <Text style={[cond, TABULAR, { color: ink, fontSize: big ? 19 : 12, fontWeight: '900' }]}>
                  {f.wicket}-{f.runs}
                  <Text style={{ color: muted, fontWeight: '500' }}>
                    {' '}
                    {name(f.player)} ({oversText(f.balls, bpo)})
                  </Text>
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {part !== 'batting' && inn.bowlers.length ? (
        <TvPanel team={bowlTeam} colour={bowlColour} big={big} theme={theme}>
          <SubBand colour={bowlColour} title={title} big={big} theme={theme}>
            {(['O', 'M', 'R', 'W', 'ECON'] as const).map((h) => (
              <Text key={h} style={[colHead(bowlColour, h === 'ECON' ? (big ? 96 : 46) : big ? 68 : 32, big)]}>
                {h}
              </Text>
            ))}
          </SubBand>
          {inn.bowlers.map((b, idx) => {
            const bg = idx % 2 === 0 ? '#FFFFFF' : rowAlt;
            const ink = theme?.ink ?? PLAIN.ink;
            const num: TextStyle = { ...cond, ...TABULAR, textAlign: 'right', color: ink, fontWeight: '600', fontSize: big ? 20 : 13.5, opacity: 0.9 };
            return (
              <View
                key={b.player}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: bg,
                  paddingHorizontal: big ? 22 : 12,
                  paddingVertical: big ? 8 : 6,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: PLAIN.line,
                }}
              >
                <Text style={[cond, { flex: 1, minWidth: 0, paddingRight: 8, color: ink, fontWeight: '800', fontSize: big ? 22 : 14.5, letterSpacing: 0.4 }]} numberOfLines={big ? 1 : undefined}>
                  {name(b.player).toUpperCase()}
                </Text>
                <Text style={[num, { width: big ? 68 : 32 }]}>{oversText(b.balls, bpo)}</Text>
                <Text style={[num, { width: big ? 68 : 32 }]}>{b.maidens}</Text>
                <Text style={[num, { width: big ? 68 : 32 }]}>{b.runs}</Text>
                <Text style={[cond, TABULAR, { width: big ? 68 : 32, textAlign: 'right', color: ink, fontWeight: '900', fontSize: big ? 26 : 16.5 }]}>{b.wickets}</Text>
                <Text style={[num, { width: big ? 96 : 46 }]}>{economy(b.runs, b.balls, bpo)}</Text>
              </View>
            );
          })}
          <TotalsFooter inn={inn} extras={extras} bpo={bpo} big={big} theme={theme} />
        </TvPanel>
      ) : null}
    </View>
  );
}

/** The framed panel with its colour header band and the badge disc overlapping the corner. */
function TvPanel({ team, colour, children, big = false, theme = null }: { team: TeamSetup; colour: string; children: ReactNode; big?: boolean; theme?: GraphicTheme | null }) {
  const headBg = shadeHex(colour, -0.15);
  const headStyle = { paddingLeft: big ? 176 : 94, paddingRight: big ? 24 : 14, paddingVertical: big ? 14 : 10 };
  const headText = (
    <Text style={[{ ...(theme ? graphicFont(theme) : cond), color: theme ? theme.headerInk(colour) : readableOn(headBg), fontWeight: '900', fontSize: big ? 33 : 20, letterSpacing: 0.3 }]} numberOfLines={big ? 1 : undefined} adjustsFontSizeToFit={big} minimumFontScale={0.6}>
      {team.name.toUpperCase()}
    </Text>
  );
  return (
    <View style={{ position: 'relative', marginTop: big ? 30 : 18 }}>
      <ChromePanel>
        <SilverCap />
        {theme ? (
          <LinearGradient colors={theme.headerStops(colour)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={headStyle}>
            {headText}
          </LinearGradient>
        ) : (
          <View style={{ backgroundColor: headBg, ...headStyle }}>{headText}</View>
        )}
        {children}
      </ChromePanel>
      {/* The badge disc must sit ON the panel, overlapping its top-left corner.
          On Android, z-order between siblings is decided by elevation, not by
          document order: ChromePanel carries elevation 12, so a plain wrapper
          here leaves the disc painted UNDER the panel — only the 18 units
          above the panel's edge showed, a clipped sliver (FAISAL's phone
          screenshots, 2026-12-08). Web follows document order, which is why
          the isolated demos looked right. The wrapper therefore out-elevates
          the panel (and says so with zIndex for the platforms that read it). */}
      <View style={{ position: 'absolute', top: big ? -30 : -18, left: big ? 22 : 12, zIndex: 2, elevation: 16 }}>
        <TeamLogoDisc team={team} colour={colour} size={big ? 124 : 64} />
      </View>
    </View>
  );
}

/** The strip under the header: white like the body, the match title and the table's
 * column heads in dark ink, closed by a rule in the team's colour — the colour as an
 * accent line, not a fill. */
function SubBand({ colour, title, children, big = false, theme = null }: { colour: string; title: string; children: ReactNode; big?: boolean; theme?: GraphicTheme | null }) {
  const style = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: big ? 22 : 12,
    paddingVertical: big ? 9 : 5,
    borderBottomWidth: big ? 3.5 : 2.5,
    borderBottomColor: theme ? theme.stripeColour(colour) : colour,
  };
  const inner = (
    <>
      <Text style={[{ ...(theme ? graphicFont(theme) : cond), flex: 1, paddingRight: 8, color: theme?.muted ?? PLAIN.muted, fontWeight: '700', fontSize: big ? 18 : 11, letterSpacing: 1.2 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {title}
      </Text>
      {children}
    </>
  );
  return theme ? (
    <LinearGradient colors={theme.chipGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={style}>
      {inner}
    </LinearGradient>
  ) : (
    <View style={{ backgroundColor: '#FFFFFF', ...style }}>{inner}</View>
  );
}

const colHead = (_colour: string, width: number, big = false): TextStyle => ({
  ...cond,
  width,
  textAlign: 'right',
  color: PLAIN.muted,
  fontWeight: '800',
  fontSize: big ? 17 : 10.5,
  letterSpacing: 1,
});

/** The silver footer of the TV card: EXTRAS (with the breakdown) · OVERS · TOTAL, in three cells split by hairlines. */
function TotalsFooter({ inn, extras, bpo, big = false, theme = null }: { inn: InningsState; extras: number; bpo: number; big?: boolean; theme?: GraphicTheme | null }) {
  const footInk = theme ? theme.footerInk : SILVER_INK;
  const label: TextStyle = { ...(theme ? graphicFont(theme) : cond), color: footInk, opacity: 0.75, fontWeight: '800', fontSize: big ? 16 : 10.5, letterSpacing: 1.2 };
  const value: TextStyle = { ...(theme ? graphicFont(theme) : cond), ...TABULAR, color: theme ? '#FFFFFF' : SILVER_INK, fontWeight: '900', fontSize: big ? 26 : 16 };
  const rule = <View style={{ width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: footInk, opacity: 0.3, marginHorizontal: big ? 20 : 13 }} />;
  const cells = (
    <>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: big ? 10 : 7 }}>
          <Text style={label}>EXTRAS</Text>
          <Text style={value}>{extras}</Text>
        </View>
        <Text style={{ color: footInk, opacity: 0.7, fontSize: big ? 14 : 9.5 }}>
          wd{inn.extras.wide} nb{inn.extras.noball} b{inn.extras.bye} lb{inn.extras.legbye}
        </Text>
      </View>
      {rule}
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: big ? 10 : 7 }}>
        <Text style={label}>OVERS</Text>
        <Text style={value}>{oversText(inn.legalBalls, bpo)}</Text>
      </View>
      {rule}
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: big ? 10 : 7, justifyContent: 'flex-end' }}>
        <Text style={label}>TOTAL</Text>
        <Text style={[value, { fontSize: big ? 36 : 22 }]}>
          {inn.runs}/{inn.wickets}
        </Text>
      </View>
    </>
  );
  // On the stream graphic the totals ride the design's footer strip; in the
  // app they keep the silver band.
  return theme ? (
    <GradientFooter theme={theme} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: big ? 24 : 14, paddingVertical: big ? 13 : 9 }}>
      {cells}
    </GradientFooter>
  ) : (
    <SilverBand big={big}>{cells}</SilverBand>
  );
}
