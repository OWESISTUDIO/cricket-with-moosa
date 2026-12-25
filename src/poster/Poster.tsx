import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { View } from 'react-native';
import { readableOn } from '@/design/themes';
import { logoImageSource } from '@/team/defaultLogos';
import { RedBallMark } from '@/ui/BrandMark';
import { QrCode } from '@/ui/QrCode';
import { TournamentLogo } from '@/ui/kit';
import { Text } from '@/ui/Text';
import type { MonthlyFixturesPage, PlayerCardData, PointsTablePosterPage, PosterSide, ResultPosterData, TeamSheetData, TournamentPosterData, UpcomingPosterData } from './posterData';
import { splitTeamSheetColumns, teamSheetLayout } from './teamSheetLayout';

/**
 * The match posters, drawn at 360×640 and captured at three times that — a
 * 1080×1920 PNG, the WhatsApp status size. One dark, branded look for both: the
 * stadium under a deep navy wash, the teams' own colours as the only accents,
 * and the app's name at the top and in the made-with band at the bottom, so a
 * poster forwarded through a WhatsApp group still advertises where it came from.
 */
export const POSTER_W = 360;
export const POSTER_H = 640;

const GOLD = '#FFC93C';
const GOLD_DEEP = '#D9A400';
const NAVY = '#101B3A';

const STADIUM = require('../../assets/images/stadium-blue.jpg') as number;

/** A team's logo at poster size: the real image when there is one, else its short name on its colour. */
function PosterLogo({ side, size, ring }: { side: PosterSide; size: number; ring?: string }) {
  const src = logoImageSource(side.logoUrl);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: 'hidden',
        backgroundColor: side.colour,
        alignItems: 'center',
        justifyContent: 'center',
        ...(ring ? { borderWidth: size > 90 ? 4 : 3, borderColor: ring } : {}),
      }}
    >
      {src ? (
        <Image source={src} style={{ width: '100%', height: '100%' }} cachePolicy="memory-disk" contentFit="cover" />
      ) : (
        <Text style={{ color: readableOn(side.colour), fontWeight: '900', fontSize: size * 0.3 }}>{side.short}</Text>
      )}
    </View>
  );
}

/** The brand at the top of every poster: the ball mark, the wordmark, and what this poster is. */
function BrandHeader({ pill, gold, tournamentLogo, tournamentName }: { pill: string; gold?: boolean; tournamentLogo?: string | null; tournamentName?: string | null }) {
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <RedBallMark width={58} height={34} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 16, lineHeight: 18, letterSpacing: 0.4 }}>CRICKET</Text>
          <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14, lineHeight: 17 }}>
            with <Text style={{ color: GOLD, fontWeight: '800' }}>MOOSA</Text>
          </Text>
        </View>
        <View style={{ backgroundColor: gold ? GOLD : '#E5383B', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 }}>
          <Text style={{ color: gold ? NAVY : '#FFFFFF', fontWeight: '800', fontSize: 10.5, letterSpacing: 1.2 }}>{pill}</Text>
        </View>
      </View>
      {/* A tournament's own branding rides UNDER the brand row — its logo and name in gold,
          alongside the Cricket with Moosa brand, never instead of it. A second row, not a
          squeeze of the first: the wordmark and pill keep their full room. */}
      {tournamentLogo ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 }}>
          <TournamentLogo logoUrl={tournamentLogo} size={22} round={false} />
          {tournamentName ? (
            <Text style={{ color: GOLD, fontWeight: '800', fontSize: 11, letterSpacing: 1.6 }} numberOfLines={1}>
              {tournamentName.toUpperCase()}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** The two teams' colours as a hairline under the brand — every poster carries its match's colours. */
function ColourStrip({ teams }: { teams: [PosterSide, PosterSide] }) {
  return <LinearGradient colors={[teams[0].colour, teams[1].colour]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 3, borderRadius: 2, marginTop: 14 }} />;
}

/** The advertising band at the bottom: whose app made this poster. */
function BrandFooter() {
  return (
    <LinearGradient colors={['#F01E36', '#C60C24']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ marginHorizontal: -20, paddingHorizontal: 20, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <MaterialCommunityIcons name="cricket" size={22} color="#FFFFFF" />
      <View style={{ flex: 1 }}>
        <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13.5 }}>Made with Cricket with Moosa</Text>
        <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 10.5, marginTop: 1 }}>Ball-by-ball scoring · Live streaming · Free</Text>
      </View>
      <Ionicons name="phone-portrait-outline" size={20} color="rgba(255,255,255,0.9)" />
    </LinearGradient>
  );
}

/** The dark stadium every poster stands on. */
function Canvas({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ width: POSTER_W, height: POSTER_H, backgroundColor: '#080C1E', overflow: 'hidden' }}>
      <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} cachePolicy="memory-disk" contentFit="cover" />
      <LinearGradient colors={['rgba(8,12,30,0.87)', 'rgba(8,12,30,0.96)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      <View style={{ flex: 1, paddingHorizontal: 20, paddingTop: 18 }}>{children}</View>
    </View>
  );
}

/** One labelled row inside a white poster card. */
function InfoRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Ionicons name={icon} size={17} color={GOLD_DEEP} />
      <Text style={{ width: 56, fontSize: 13, fontWeight: '700', color: NAVY }}>{label}</Text>
      <Text style={{ fontSize: 13, color: '#8A8A90' }}>:</Text>
      <Text style={{ flex: 1, fontSize: 13.5, fontWeight: '600', color: '#141414' }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/** The pre-match poster: the face-off, when and where, and the code + QR to join from the poster itself. */
export function UpcomingPoster({ data }: { data: UpcomingPosterData }) {
  const teamBlock = (s: PosterSide) => (
    <View style={{ width: 112, alignItems: 'center', gap: 8 }}>
      <PosterLogo side={s} size={92} ring={s.colour} />
      <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13.5, textAlign: 'center', lineHeight: 17 }} numberOfLines={2}>
        {s.name}
      </Text>
    </View>
  );
  return (
    <Canvas>
      <BrandHeader pill="UPCOMING MATCH" tournamentLogo={data.tournamentLogo} tournamentName={data.tournamentName} />
      <ColourStrip teams={data.teams} />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 21, lineHeight: 27, textAlign: 'center', marginTop: 16 }} numberOfLines={2}>
        {data.title}
      </Text>

      <View style={{ marginTop: 14, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)', borderRadius: 22, paddingVertical: 18, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' }}>
        {teamBlock(data.teams[0])}
        <LinearGradient colors={['#F01E36', '#C60C24']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', marginTop: 23 }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 16 }}>VS</Text>
        </LinearGradient>
        {teamBlock(data.teams[1])}
      </View>

      <View style={{ marginTop: 14, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, gap: 10 }}>
        <InfoRow icon="trophy" label="Format" value={data.formatText} />
        <InfoRow icon="calendar" label="Date" value={data.dateText} />
        {data.timeText ? <InfoRow icon="time" label="Time" value={data.timeText} /> : null}
        {data.venue ? <InfoRow icon="location" label="Venue" value={data.venue} /> : null}
      </View>

      <View style={{ marginTop: 14, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#D10F25', fontWeight: '800', fontSize: 11, letterSpacing: 1.2 }}>WATCH IT LIVE</Text>
          <Text style={{ color: NAVY, fontWeight: '900', fontSize: 25, letterSpacing: 2.5, marginTop: 3 }}>{data.code}</Text>
          <Text style={{ color: '#5C5C58', fontSize: 11.5, lineHeight: 16, marginTop: 3 }}>Scan the QR, or type the code in the app to watch the live score.</Text>
        </View>
        <View style={{ borderWidth: 1, borderColor: '#ECEAE2', borderRadius: 16 }}>
          <QrCode value={data.link} size={92} />
        </View>
      </View>

      <View style={{ flex: 1 }} />
      <BrandFooter />
    </Canvas>
  );
}

/** The YouTube thumbnail's drawn size: captured at 2× it is exactly 1280×720 (16:9). */
export const THUMB_W = 640;
export const THUMB_H = 360;

/**
 * The match poster in YouTube thumbnail shape: the same stadium, brand and
 * face-off as the portrait poster, laid out landscape with type big enough
 * to read at thumbnail size. No QR/code — on YouTube the tap IS the link.
 * Drawn off-screen on the camera screen and captured once at go-live; it is
 * never shown in the app, so every size here is fixed by construction.
 */
export function MatchThumbnail({ data }: { data: UpcomingPosterData }) {
  const teamBlock = (s: PosterSide) => (
    <View style={{ flex: 1, alignItems: 'center', gap: 8 }}>
      <PosterLogo side={s} size={84} ring={s.colour} />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 19, lineHeight: 23, textAlign: 'center' }} numberOfLines={2}>
        {s.name}
      </Text>
    </View>
  );
  const detail = [data.formatText, data.venue, data.timeText ? `${data.dateText} · ${data.timeText}` : data.dateText].filter(Boolean).join('  ·  ');
  return (
    <View style={{ width: THUMB_W, height: THUMB_H, backgroundColor: '#080C1E', overflow: 'hidden' }}>
      <Image source={STADIUM} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} cachePolicy="memory-disk" contentFit="cover" />
      <LinearGradient colors={['rgba(8,12,30,0.82)', 'rgba(8,12,30,0.95)']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      <View style={{ flex: 1, paddingHorizontal: 30, paddingTop: 20, paddingBottom: 18 }}>
        <BrandHeader pill="LIVE" tournamentLogo={data.tournamentLogo} tournamentName={data.tournamentName} />
        <ColourStrip teams={data.teams} />
        <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 23, lineHeight: 28, textAlign: 'center', marginTop: 12 }} numberOfLines={1}>
          {data.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 14 }}>
          {teamBlock(data.teams[0])}
          <LinearGradient colors={['#F01E36', '#C60C24']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginTop: 16 }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 18 }}>VS</Text>
          </LinearGradient>
          {teamBlock(data.teams[1])}
        </View>
        <View style={{ flex: 1 }} />
        <Text style={{ color: GOLD, fontWeight: '800', fontSize: 14, textAlign: 'center', letterSpacing: 0.4 }} numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

/**
 * The team sheet as a shareable card: both sides' playing squads for the day,
 * each under its own colour. However many names the captains picked is how
 * many are printed — there is no XI rule on this card, ever, and no silent
 * cap either: the layout (columns, type size, row numbers) is computed from
 * the squads by `teamSheetLayout`, so both full squads always fit the one
 * poster. The two cards share the poster's remaining height equally; inside
 * a card the rows spread to fill it, so a short squad never leaves a gap at
 * the bottom and a long one never runs off it.
 */
export function TeamSheetPoster({ data }: { data: TeamSheetData }) {
  const layout = teamSheetLayout(data.sides);
  return (
    <Canvas>
      <BrandHeader pill="TEAM SHEET" />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 20, lineHeight: 25, textAlign: 'center', marginTop: 12 }} numberOfLines={2}>
        {data.title}
      </Text>
      <Text style={{ color: 'rgba(255,255,255,0.75)', fontWeight: '700', fontSize: 12.5, lineHeight: 16, textAlign: 'center', marginTop: 4 }}>{data.formatText}</Text>
      <View style={{ flex: 1, marginTop: 12 }}>
        {data.sides.map((s, si) => (
          <View key={s.short} style={{ flex: 1, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden', marginTop: si === 0 ? 0 : 12 }}>
            <View style={{ backgroundColor: s.colour, paddingHorizontal: 16, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 15, flex: 1 }} numberOfLines={1}>
                {s.name}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '800', fontSize: 11.5 }}>
                {s.picked ? `${String(s.players.length)} PLAYERS` : 'FULL SQUAD'}
              </Text>
            </View>
            <View style={{ flex: 1, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', gap: 10 }}>
              {splitTeamSheetColumns(s.players, layout.columns).map((column, ci) => (
                <View key={ci} style={{ flex: 1, justifyContent: 'space-between' }}>
                  {column.map((row) => (
                    <View key={`${row.name}-${String(row.number)}`} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: layout.rowPaddingV }}>
                      {layout.showNumbers ? (
                        <Text style={{ width: layout.numberWidth, color: '#8A8A90', fontWeight: '800', fontSize: layout.fontSize, lineHeight: layout.lineHeight }}>
                          {row.number}.
                        </Text>
                      ) : null}
                      <Text style={{ flex: 1, color: '#141414', fontWeight: '600', fontSize: layout.fontSize, lineHeight: layout.lineHeight }}>{row.name}</Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </View>
        ))}
      </View>
      <BrandFooter />
    </Canvas>
  );
}

/**
 * A player's career stats card (item 58): name, his teams, and the career
 * numbers from every match stored on this phone — photo-less by design.
 */
export function PlayerCard({ data }: { data: PlayerCardData }) {
  const cell = (label: string, value: string) => (
    <View style={{ flex: 1, alignItems: 'center', backgroundColor: '#F0EFEA', borderRadius: 12, paddingVertical: 12 }}>
      <Text style={{ color: NAVY, fontWeight: '900', fontSize: 21 }}>{value}</Text>
      <Text style={{ color: '#5C5C58', fontWeight: '800', fontSize: 9.5, letterSpacing: 0.8, marginTop: 2 }}>{label}</Text>
    </View>
  );
  return (
    <Canvas>
      <BrandHeader pill="PLAYER STATS" />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 26, textAlign: 'center', marginTop: 16 }} numberOfLines={2}>
        {data.name}
      </Text>
      <Text style={{ color: 'rgba(255,255,255,0.75)', fontWeight: '700', fontSize: 12.5, textAlign: 'center', marginTop: 4 }} numberOfLines={2}>
        {data.teams.join(' · ')}
      </Text>
      <View style={{ backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, marginTop: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {cell('MATCHES', String(data.matches))}
          {cell('RUNS', String(data.runs))}
          {cell('WICKETS', String(data.wickets))}
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {cell('HIGHEST', data.highest)}
          {cell('BEST BOWLING', data.bestBowling ?? '—')}
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {cell('FOURS', String(data.fours))}
          {cell('SIXES', String(data.sixes))}
        </View>
      </View>
      <Text style={{ color: 'rgba(255,255,255,0.6)', fontWeight: '600', fontSize: 11, textAlign: 'center', marginTop: 12 }}>
        {data.note ?? 'Career in this app — every match scored on this phone.'}
      </Text>
      <View style={{ flex: 1 }} />
      <BrandFooter />
    </Canvas>
  );
}

/**
 * One page of the month's fixtures (item 59): dated fixtures in date order,
 * 6 to a page — a dense month simply gets a second poster (the screen
 * switches pages), never smaller text.
 */
export function MonthlyFixturesPoster({ data }: { data: MonthlyFixturesPage }) {
  return (
    <Canvas>
      <BrandHeader pill="FIXTURES" />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 23, textAlign: 'center', marginTop: 14 }} numberOfLines={2}>
        {data.title}
      </Text>
      <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 13.5, textAlign: 'center', marginTop: 4, letterSpacing: 1.5 }}>
        {data.monthText.toUpperCase()}
      </Text>
      <View style={{ backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, marginTop: 14 }}>
        {data.lines.length ? (
          data.lines.map((l, i) => (
            <View key={i} style={{ paddingVertical: 7, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: '#ECEAE2', gap: 2 }}>
              <Text style={{ color: '#141414', fontWeight: '700', fontSize: 13.5 }} numberOfLines={1}>
                {l.teams}
              </Text>
              <Text style={{ color: '#5C5C58', fontWeight: '600', fontSize: 11.5 }}>
                {l.dateText} · {l.label}
              </Text>
            </View>
          ))
        ) : (
          <Text style={{ color: '#5C5C58', fontWeight: '600', fontSize: 13, textAlign: 'center', paddingVertical: 10 }}>
            No fixtures this month yet.
          </Text>
        )}
      </View>
      {data.undated ? (
        <Text style={{ color: 'rgba(255,255,255,0.6)', fontWeight: '600', fontSize: 11, textAlign: 'center', marginTop: 10 }}>
          {String(data.undated)} fixture{data.undated === 1 ? '' : 's'} not scheduled yet — not on this poster.
        </Text>
      ) : null}
      {data.pages > 1 ? (
        <Text style={{ color: 'rgba(255,255,255,0.6)', fontWeight: '700', fontSize: 11, textAlign: 'center', marginTop: 6 }}>
          Page {String(data.page)} of {String(data.pages)}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      <BrandFooter />
    </Canvas>
  );
}

/** The result poster: the winner lit up, the scores, and the match's own top performers. */
export function ResultPoster({ data }: { data: ResultPosterData }) {
  const winnerSide = data.winner !== null ? data.teams[data.winner] : null;
  const hasPerformers = !!(data.topScorer || data.bestBowling || data.playerOfTheMatch);
  const performerRow = (label: string, p: { name: string; team: 0 | 1; figures: string }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <View style={{ width: 96, backgroundColor: '#F0EFEA', borderRadius: 6, paddingVertical: 3, alignItems: 'center' }}>
        <Text style={{ color: '#5C5C58', fontWeight: '800', fontSize: 9.5, letterSpacing: 0.6 }}>{label}</Text>
      </View>
      <View style={{ width: 4, height: 18, borderRadius: 2, backgroundColor: data.teams[p.team].colour }} />
      <Text style={{ flex: 1, fontSize: 13.5, fontWeight: '700', color: '#141414' }} numberOfLines={1}>
        {p.name}
      </Text>
      <Text style={{ fontSize: 13.5, fontWeight: '800', color: NAVY }}>{p.figures}</Text>
    </View>
  );
  return (
    <Canvas>
      <BrandHeader pill="MATCH RESULT" gold tournamentLogo={data.tournamentLogo} tournamentName={data.tournamentName} />
      <ColourStrip teams={data.teams} />

      {winnerSide ? (
        <View style={{ alignItems: 'center', marginTop: 12 }}>
          <View>
            <PosterLogo side={winnerSide} size={84} ring={GOLD} />
            <View style={{ position: 'absolute', right: -4, bottom: -4, width: 30, height: 30, borderRadius: 15, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#0A0E22' }}>
              <Ionicons name="trophy" size={15} color={NAVY} />
            </View>
          </View>
          <Text style={{ color: GOLD, fontWeight: '800', fontSize: 11.5, letterSpacing: 3, marginTop: 8 }}>WINNERS</Text>
          <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 21, lineHeight: 26, textAlign: 'center', marginTop: 2 }} numberOfLines={2}>
            {winnerSide.name}
          </Text>
        </View>
      ) : (
        <View style={{ alignItems: 'center', marginTop: 20 }}>
          <View style={{ flexDirection: 'row', gap: 18 }}>
            <PosterLogo side={data.teams[0]} size={72} />
            <PosterLogo side={data.teams[1]} size={72} />
          </View>
          <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 25, marginTop: 14 }}>{data.outcome === 'tie' ? 'MATCH TIED' : 'NO RESULT'}</Text>
        </View>
      )}

      <View style={{ alignItems: 'center', marginTop: 10 }}>
        <LinearGradient colors={data.outcome === 'won' ? ['#F01E36', '#C60C24'] : ['#363C4E', '#232839']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ borderRadius: 999, paddingHorizontal: 17, paddingVertical: 8, maxWidth: 330 }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14, textAlign: 'center' }}>{data.resultText}</Text>
        </LinearGradient>
      </View>

      <View style={{ marginTop: 12, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 12, gap: 10 }}>
        {data.innings.map((line) => {
          const s = data.teams[line.side];
          const won = data.winner === line.side;
          return (
            <View key={line.side} style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              <PosterLogo side={s} size={38} />
              <Text style={{ flex: 1, fontWeight: won ? '800' : '600', fontSize: 14.5, color: won ? '#141414' : '#4A4A46' }} numberOfLines={1}>
                {s.name}
              </Text>
              {won ? <Ionicons name="trophy" size={15} color={GOLD_DEEP} /> : null}
              {line.scoreText ? (
                <Text style={{ fontWeight: '900', fontSize: 20, color: NAVY }}>
                  {line.scoreText}
                  <Text style={{ color: '#8A8A90', fontWeight: '600', fontSize: 11.5 }}> ({line.oversText})</Text>
                </Text>
              ) : (
                <Text style={{ color: '#8A8A90', fontSize: 12.5, fontWeight: '600' }}>Yet to bat</Text>
              )}
            </View>
          );
        })}
      </View>

      {hasPerformers ? (
        <View style={{ marginTop: 10, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 12, gap: 7 }}>
          <Text style={{ color: '#8A8A90', fontWeight: '700', fontSize: 10, letterSpacing: 1.2 }}>TOP PERFORMERS</Text>
          {data.topScorer ? performerRow('TOP SCORER', data.topScorer) : null}
          {data.bestBowling ? performerRow('BEST BOWLING', data.bestBowling) : null}
          {data.playerOfTheMatch ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFF3D6', borderRadius: 12, padding: 8, marginTop: 1 }}>
              <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="medal" size={17} color={NAVY} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#8A6400', fontWeight: '800', fontSize: 9.5, letterSpacing: 1 }}>PLAYER OF THE MATCH</Text>
                <Text style={{ fontWeight: '800', fontSize: 14, color: '#141414' }} numberOfLines={1}>
                  {data.playerOfTheMatch.name}
                </Text>
                <Text style={{ color: '#5C5C58', fontSize: 11.5 }} numberOfLines={1}>
                  {data.playerOfTheMatch.figures}
                </Text>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 9 }}>
        {[data.dateText, data.venue].filter(Boolean).join('  ·  ')}
      </Text>

      <View style={{ flex: 1 }} />
      <BrandFooter />
    </Canvas>
  );
}

/** The tournament poster: every team, then what comes next — the fixtures still to play, or the top of the table once there are none. */
export function TournamentPoster({ data }: { data: TournamentPosterData }) {
  const showFixtures = data.fixtures.length > 0;
  return (
    <Canvas>
      <BrandHeader pill="TOURNAMENT" gold tournamentLogo={data.logoUrl} tournamentName={data.name} />
      <View style={{ height: 3, borderRadius: 2, marginTop: 14, backgroundColor: GOLD }} />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 25, lineHeight: 31, textAlign: 'center', marginTop: 16 }} numberOfLines={2}>
        {data.name}
      </Text>
      <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 13, textAlign: 'center', marginTop: 4 }}>
        {data.formatText} · {data.progressText}
      </Text>

      {data.champion ? (
        <View style={{ alignItems: 'center', marginTop: 14 }}>
          <View style={{ backgroundColor: GOLD, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="trophy" size={17} color={NAVY} />
            <Text style={{ color: NAVY, fontWeight: '900', fontSize: 16 }} numberOfLines={1}>
              {data.champion}
            </Text>
          </View>
          <Text style={{ color: GOLD, fontWeight: '800', fontSize: 10.5, letterSpacing: 3, marginTop: 6 }}>{data.series ? 'SERIES WINNERS' : 'CHAMPIONS'}</Text>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 16 }}>
        {data.teams.slice(0, 8).map((s) => (
          <View key={s.name} style={{ width: 68, alignItems: 'center', gap: 5 }}>
            <PosterLogo side={s} size={52} />
            <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 10.5, textAlign: 'center', lineHeight: 13 }} numberOfLines={2}>
              {s.name}
            </Text>
          </View>
        ))}
      </View>

      <View style={{ marginTop: 16, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, gap: 10 }}>
        <Text style={{ color: '#D10F25', fontWeight: '800', fontSize: 11, letterSpacing: 1.2 }}>{showFixtures ? 'UP NEXT' : 'POINTS TABLE · TOP 4'}</Text>
        {showFixtures
          ? data.fixtures.map((f, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ backgroundColor: '#F0EFEA', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 }}>
                  <Text style={{ color: '#5C5C58', fontWeight: '800', fontSize: 9.5, letterSpacing: 0.6 }}>{f.label.toUpperCase()}</Text>
                </View>
                <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: '#141414' }} numberOfLines={1}>
                  {f.home} <Text style={{ color: '#8A8A90', fontWeight: '600' }}>vs</Text> {f.away}
                </Text>
              </View>
            ))
          : data.table.map((r, i) => (
              <View key={r.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                <Text style={{ width: 16, fontWeight: '900', fontSize: 14, color: i === 0 ? GOLD_DEEP : '#8A8A90' }}>{i + 1}</Text>
                <View style={{ width: 4, height: 18, borderRadius: 2, backgroundColor: r.colour }} />
                <Text style={{ flex: 1, fontSize: 14, fontWeight: i === 0 ? '800' : '600', color: '#141414' }} numberOfLines={1}>
                  {r.name}
                </Text>
                <Text style={{ color: '#8A8A90', fontSize: 12, fontWeight: '600' }}>{r.played} played</Text>
                <Text style={{ fontWeight: '900', fontSize: 16, color: NAVY }}>{r.points} pts</Text>
              </View>
            ))}
      </View>

      <View style={{ flex: 1 }} />
      <BrandFooter />
    </Canvas>
  );
}

/**
 * The full points table as a WhatsApp picture (2026-12-21): every team, full
 * names wrapping instead of cutting, the whole P/W/L/T-NR/PTS/NRR line. The
 * navy header and gold leader row match the app's table; NRR is green when
 * positive, red when negative, quiet at zero. Ten rows a page at most —
 * a bigger league gets another page (posterData), never cut names.
 */
export function PointsTablePoster({ data }: { data: PointsTablePosterPage }) {
  const cols: { label: string; width: number }[] = [
    { label: 'P', width: 17 },
    { label: 'W', width: 17 },
    { label: 'L', width: 17 },
    { label: 'T/NR', width: 31 },
    { label: 'PTS', width: 27 },
    { label: 'NRR', width: 45 },
  ];
  const dense = data.rows.length > 6;
  const nrrText = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`;
  const nrrColour = (n: number) => (n > 0 ? '#1E7A4C' : n < 0 ? '#D10F25' : '#8A8A90');
  return (
    <Canvas>
      <BrandHeader pill="POINTS TABLE" gold tournamentLogo={data.logoUrl} tournamentName={data.title} />
      <View style={{ height: 3, borderRadius: 2, marginTop: 14, backgroundColor: GOLD }} />
      <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 24, lineHeight: 30, textAlign: 'center', marginTop: 14 }} numberOfLines={2}>
        {data.title}
      </Text>
      <Text style={{ color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 12.5, textAlign: 'center', marginTop: 4 }}>
        {data.formatText} · {data.progressText}
        {data.sectionTitle ? ` · ${data.sectionTitle}` : ''}
      </Text>

      <View style={{ marginTop: 14, backgroundColor: '#FFFFFF', borderRadius: 18, overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: NAVY, paddingHorizontal: 12, paddingVertical: 10 }}>
          <Text style={{ flex: 1, color: '#FFFFFF', fontWeight: '800', fontSize: 11, letterSpacing: 1 }}>TEAM</Text>
          {cols.map((col) => (
            <Text key={col.label} style={{ width: col.width, textAlign: 'right', color: 'rgba(255,255,255,0.85)', fontWeight: '800', fontSize: 10 }}>
              {col.label}
            </Text>
          ))}
        </View>
        {data.rows.map((r, i) => {
          const rank = data.startRank + i;
          const leader = rank === 1 && r.points > 0;
          const values = [r.played, r.won, r.lost, r.tiedNoResult];
          return (
            <View
              key={`${r.name}-${String(rank)}`}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: 10,
                paddingVertical: dense ? 8 : 12,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: '#ECEAE2',
                backgroundColor: leader ? '#FFF3D6' : 'transparent',
              }}
            >
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: leader ? GOLD : '#F0EFEA', alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: NAVY, fontWeight: '900', fontSize: 11.5 }}>{rank}</Text>
                </View>
                <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: r.colour }} />
                <Text style={{ flex: 1, color: '#141414', fontWeight: leader ? '800' : '600', fontSize: dense ? 11.5 : 12, lineHeight: dense ? 14 : 15 }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {r.name}
                </Text>
              </View>
              {values.map((v, k) => (
                <Text key={k} style={{ width: cols[k]?.width, textAlign: 'right', color: '#5C5C58', fontWeight: '600', fontSize: dense ? 13 : 14 }}>
                  {v}
                </Text>
              ))}
              <Text style={{ width: 27, textAlign: 'right', color: NAVY, fontWeight: '900', fontSize: dense ? 14.5 : 16 }}>{r.points}</Text>
              <Text style={{ width: 45, textAlign: 'right', color: nrrColour(r.nrr), fontWeight: '700', fontSize: dense ? 12.5 : 13.5 }}>{nrrText(r.nrr)}</Text>
            </View>
          );
        })}
      </View>

      {data.pages > 1 ? (
        <Text style={{ color: 'rgba(255,255,255,0.6)', fontWeight: '700', fontSize: 11, textAlign: 'center', marginTop: 10 }}>
          Page {String(data.page)} of {String(data.pages)}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      <BrandFooter />
    </Canvas>
  );
}
