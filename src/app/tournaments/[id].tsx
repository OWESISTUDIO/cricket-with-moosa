import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { useOpenClaim } from '@/ui/MatchCards';
import { Text } from '@/ui/Text';
import { DESIGNS, TEAM_COLOURS, readableOn } from '@/design/themes';
import {
  champion,
  finalFixture,
  groupTables,
  isFinalFixture,
  isLeagueFixture,
  isSemiFixture,
  playoffFixtures,
  pointsTable,
  seriesScore,
  tournamentAwards,
  type Fixture,
  type TableRow,
  type Tournament,
} from '@/engine/tournament';
import { DEFAULT_RULES, type MatchSetup, type MatchState } from '@/engine/types';
import { isScoringFresh, useMinuteNow } from '@/live/staleness';
import { createMatch, lastScoringAtOf, stateOf, useMatches } from '@/store/matches';
import { addFixtures, linkFixture, setTournamentPublic, useTournament } from '@/store/tournaments';
import { publishTournamentPage, tournamentCodeFor, tournamentPageData, unpublishTournamentPage } from '@/live/tournamentPage';
import { Button, Card, Empty, Screen, Segmented, TournamentLogo } from '@/ui/kit';
import { Toggle } from '@/ui/SettingsKit';
import { newUid } from '@/live/random';
import { radius, space, useColors } from '@/ui/tokens';

const uid = newUid;

/** Each team keeps one colour across the whole tournament. */
const colourOf = (t: Tournament, tid: string) => TEAM_COLOURS[(Math.max(0, t.teams.findIndex((x) => x.id === tid)) * 5) % TEAM_COLOURS.length] ?? '#D62828';

type Tab = 'matches' | 'table' | 'stats';

/**
 * A tournament's own world: its banner, then its matches round by round (each opens its match,
 * with everything a match has), the points table, and its top players.
 */
function TournamentPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: poster/player-row double-push
  const t = useTournament(id);
  const matches = useMatches();
  const [tab, setTab] = useState<Tab>('matches');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: a fast double tap scheduled every fixture
  // twice / added duplicate semi-finals or finals.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const byId = useMemo(() => new Map(matches.map((m) => [m.setup.id, m])), [matches]);
  const now = useMinuteNow();
  // Back/posters/player rows stayed live while a create ran: opening a
  // fixture pushes after its await, so backing out (or opening a poster)
  // mid-create was hijacked by that finishing push.
  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/tournaments' as never); };
  const header = (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Tournament</Text>
      </View>
    </>
  );
  if (!t) {
    return (
      <Screen nav="tournaments">
        {header}
        <Empty emoji="🔎" title="Tournament not found" text="It may have been deleted." />
      </Screen>
    );
  }

  const stateFor = (mid: string) => {
    const m = byId.get(mid);
    return m ? stateOf(m) : undefined;
  };
  const table = pointsTable(t, stateFor);
  // Groups format (item 70): one table per group instead of one big table.
  const groups = t.format === 'groups' ? groupTables(t, stateFor) : null;
  // Points table (FAISAL, 2026-12-21: "table Sahi nhn hai, UI ke hisab se"
  // — names were cutting to "Al M…", "Leg…"). Compact stat columns give the
  // name its room back; the name wraps to two lines and shrinks before it
  // ever ellipsises. Navy header, gold leader, NRR green/red/quiet instead
  // of red for everything (the old c.primary is red, so +0.00 read as bad).
  const tableCols = [
    { label: 'P', width: 18 },
    { label: 'W', width: 18 },
    { label: 'L', width: 18 },
    { label: 'T/NR', width: 30 },
    { label: 'PTS', width: 28 },
    { label: 'NRR', width: 46 },
  ];
  const nrrColour = (n: number) => (n > 0 ? '#1E7A4C' : n < 0 ? c.danger : c.muted);
  const tableCard = (rows: TableRow[], title?: string) => (
    <Card style={{ padding: 0, overflow: 'hidden', marginTop: space(4), backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0 }}>
      {title ? (
        <View style={{ paddingHorizontal: space(3), paddingTop: space(3), paddingBottom: space(1) }}>
          <Text style={{ color: c.text, fontWeight: '900', fontSize: 14, letterSpacing: 0.6 }}>{title}</Text>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(3), paddingVertical: 10, backgroundColor: '#101B3A' }}>
        <Text style={{ flex: 1, color: '#FFFFFF', fontWeight: '800', fontSize: 11, letterSpacing: 1 }}>TEAM</Text>
        {tableCols.map((col) => (
          <Text key={col.label} style={{ width: col.width, textAlign: 'right', color: 'rgba(255,255,255,0.85)', fontWeight: '800', fontSize: 11 }}>
            {col.label}
          </Text>
        ))}
      </View>
      {rows.map((r, i) => {
        const leader = i === 0 && r.points > 0;
        return (
          <View key={r.team.id} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(3), paddingVertical: 10, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: c.line, backgroundColor: leader ? '#FFF3D6' : 'transparent' }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: leader ? '#FFC93C' : c.surface2, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: '#101B3A', fontWeight: '900', fontSize: 11.5 }}>{i + 1}</Text>
              </View>
              <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: colourOf(t, r.team.id) }} />
              <Text style={{ flex: 1, color: c.text, fontWeight: leader ? '800' : '600', fontSize: 13, lineHeight: 16 }} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
                {r.team.name}
              </Text>
            </View>
            {[r.played, r.won, r.lost].map((v, k) => (
              <Text key={k} style={{ width: 18, textAlign: 'right', color: c.muted, fontWeight: '600', fontSize: 13.5 }}>
                {v}
              </Text>
            ))}
            <Text style={{ width: 30, textAlign: 'right', color: c.muted, fontWeight: '600', fontSize: 13.5 }}>{r.tied + r.noResult}</Text>
            <Text style={{ width: 28, textAlign: 'right', color: '#101B3A', fontWeight: '900', fontSize: 15 }}>{r.points}</Text>
            <Text style={{ width: 46, textAlign: 'right', color: nrrColour(r.nrr), fontWeight: '700', fontSize: 13 }}>
              {r.nrr > 0 ? '+' : ''}
              {r.nrr.toFixed(2)}
            </Text>
          </View>
        );
      })}
    </Card>
  );
  const awards = tournamentAwards(t, stateFor);
  const leagueFixtures = t.fixtures.filter(isLeagueFixture);
  const rounds = [...new Set(leagueFixtures.map((f) => f.round))];
  const semis = t.fixtures.filter(isSemiFixture);
  const final = t.fixtures.find(isFinalFixture);
  const champ = champion(t, stateFor);
  // A series wears the same screen differently: the score between the two
  // teams instead of a table, no playoffs, and a SERIES WINNERS banner.
  const isSeries = t.kind === 'series';
  const sScore = isSeries ? seriesScore(t, stateFor) : null;
  const semisToAdd = playoffFixtures(t, stateFor, uid);
  const finalToAdd = finalFixture(t, stateFor, uid);
  const unlinked = t.fixtures.filter((f) => !f.matchId);
  const team = (tid: string) => t.teams.find((x) => x.id === tid);
  const seriesChamp = sScore?.winner ? (team(sScore.winner) ?? null) : null;
  const played = t.fixtures.filter((f) => (f.matchId ? stateFor(f.matchId)?.result : false)).length;
  const top = table[0];

  /** Creates a scheduled match for every fixture that has none yet, and links each to its fixture. */
  const scheduleAll = async () => {
    if (busyRef.current || unlinked.length === 0) return;
    busyRef.current = true;
    setBusy(true);
    setNote(null);
    let completed=0;
    try {
      for (const f of unlinked) {
        const m = await createMatch(setupForFixture(t, f), {
          designId: DESIGNS[0]?.id ?? 'broadcast',
          teamColours: [colourOf(t, f.home), colourOf(t, f.away)],
          tournament: { id: t.id, name: t.name },
        });
        await linkFixture(t.id, f.id, m.setup.id);
        completed++;
      }
      setNote(`${String(unlinked.length)} fixture match${unlinked.length === 1 ? '' : 'es'} created — find them in Future Events, ready to start.`);
    } catch {
      setNote('Check unlinked fixtures before retrying · '+unlinked.slice(completed).map(f=>team(f.home)?.name+' vs '+team(f.away)?.name).join(', '));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const startPlayoffs = async () => {
    if (busyRef.current || semisToAdd.length === 0) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await addFixtures(t.id, semisToAdd);
      setNote('Semi-finals created from the top 4 of the table.');
    } catch {
      // Without this, a failed write left busy stuck on and every
      // tournament action dead until the screen remounted.
      setNote('Could not create the semi-finals. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const createFinal = async () => {
    if (busyRef.current || !finalToAdd) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await addFixtures(t.id, [finalToAdd]);
      setNote('The final is set.');
    } catch {
      setNote('Could not create the final. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Opening an unlinked fixture CREATES its match: unguarded, a fast
  // double tap (or fixture + "Create matches for all") created two
  // matches for one fixture, linkFixture keeping only the second and
  // orphaning the first. It shares busyRef with scheduleAll / playoffs /
  // final, so every create path excludes the others. A failed create
  // also used to reject unhandled with no note on screen.
  const openFixtureClaimed = async (f: Fixture, matchId: string | undefined) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await openFixture(t, f, matchId);
    } catch {
      setNote('Could not open this fixture. Try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  /** One fixture as a card: its two teams, and where its match stands. */
  const fixtureCard = (f: Fixture) => {
    const m = f.matchId ? byId.get(f.matchId) : undefined;
    const st = m ? stateOf(m) : undefined;
    const r = st?.result;
    // The staleness rule on this page too: a linked match with no result is
    // LIVE only while scoring is actually happening — an hour without a ball
    // (the scorer walked away) reads as paused, never as live.
    const stale = !!m && !r && !isScoringFresh(lastScoringAtOf(m), now);
    const pill = !m
      ? { text: 'Start', bg: c.primary, fg: c.onPrimary }
      : r
        ? { text: r.kind === 'won' ? `${st.setup.teams[r.winner].short} won` : r.kind === 'tie' ? 'Tied' : 'No result', bg: c.surface2, fg: c.text }
        : stale
          ? { text: '● PAUSED', bg: c.surface2, fg: c.muted }
          : { text: '● LIVE', bg: '#E5383B', fg: '#FFF' };
    const side = (tid: string) => (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
        <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colourOf(t, tid), alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: readableOn(colourOf(t, tid)), fontWeight: '800', fontSize: 10 }}>{team(tid)?.short ?? '?'}</Text>
        </View>
        <Text style={{ fontWeight: '700', flex: 1, fontSize: 13.5, lineHeight: 17, color: c.text }} numberOfLines={2}>
          {team(tid)?.name ?? '?'}
        </Text>
      </View>
    );
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`${team(f.home)?.name ?? ''} vs ${team(f.away)?.name ?? ''}`} key={f.id} disabled={busy} onPress={() => void openFixtureClaimed(f, m?.setup.id)} style={({ pressed }) => ({ backgroundColor: pressed ? c.surface2 : c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(3), gap: 8 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {side(f.home)}
          <Text style={{ color: c.muted, fontWeight: '700', fontSize: 12 }}>vs</Text>
          {side(f.away)}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, color: c.muted, fontSize: 12 }}>{!m ? 'Not started' : r ? 'Scorecard, players and clips inside' : stale ? 'Scoring stopped — the match is still open' : 'In progress'}</Text>
          <View style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: pill.bg }}>
            <Text style={{ color: pill.fg, fontWeight: '800', fontSize: 12 }}>{pill.text}</Text>
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <Screen nav="tournaments">
      {header}
      <View style={{ backgroundColor: '#101B3A', borderRadius: 22, padding: space(5), gap: space(3), marginBottom: space(4), overflow: 'hidden' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TournamentLogo logoUrl={t.logoUrl} size={46} round={false} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 18, lineHeight: 23 }} numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.8}>
              {t.name}
            </Text>
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, fontWeight: '600' }}>
              {t.teams.length} teams · {t.overs} overs · {played}/{t.fixtures.length} played
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tournament poster"
            hitSlop={8}
            disabled={busy}
            onPress={() => { if (claimOpen()) router.push(`/tournament-poster/${t.id}` as never); }}
            style={({ pressed }) => ({ width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
          >
            <Ionicons name="image" size={19} color="#FFFFFF" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Monthly fixtures poster"
            hitSlop={8}
            disabled={busy}
            onPress={() => { if (claimOpen()) router.push(`/fixtures-poster/${t.id}` as never); }}
            style={({ pressed }) => ({ width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
          >
            <Ionicons name="calendar" size={19} color="#FFFFFF" />
          </Pressable>
        </View>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' }}>
          <View style={{ width: `${String(t.fixtures.length ? Math.round((played / t.fixtures.length) * 100) : 0)}%`, height: 6, backgroundColor: '#FFC93C' }} />
        </View>
        {isSeries && sScore ? (
          <Text style={{ color: 'rgba(255,255,255,0.75)', fontWeight: '700' }}>
            Series: <Text style={{ color: '#FFC93C' }}>{t.teams[0]?.name} {sScore.wins[0]} – {sScore.wins[1]} {t.teams[1]?.name}</Text>
            {sScore.complete ? '' : ` · ${String(sScore.remaining)} to play`}
          </Text>
        ) : top && top.played > 0 ? (
          <Text style={{ color: 'rgba(255,255,255,0.75)', fontWeight: '700' }}>
            Top of the table: <Text style={{ color: '#FFC93C' }}>{top.team.name}</Text> · {top.points} pts
          </Text>
        ) : null}
      </View>

      <TournamentPublicSection t={t} disabled={busy} stateFor={stateFor} liveCodeFor={(mid) => byId.get(mid)?.liveCode} scoringFor={(mid) => { const m = byId.get(mid); return m ? lastScoringAtOf(m) : undefined; }} />

      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'matches', label: 'Matches' },
          { value: 'table', label: isSeries ? 'Series' : 'Table' },
          { value: 'stats', label: 'Stats' },
        ]}
      />

      {tab === 'matches' ? (
        <View>
          {champ || seriesChamp ? (
            <View style={{ marginTop: space(4), backgroundColor: '#FFC93C', borderRadius: radius.lg, padding: space(4), flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Ionicons name="trophy" size={24} color="#3A2A00" />
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#3A2A00', fontWeight: '700', fontSize: 12, letterSpacing: 1 }}>{seriesChamp ? 'SERIES WINNERS' : 'CHAMPIONS'}</Text>
                <Text style={{ color: '#3A2A00', fontWeight: '900', fontSize: 19 }} numberOfLines={1}>{(seriesChamp ?? champ)?.name}</Text>
              </View>
            </View>
          ) : null}
          {note ? (
            <Text style={{ color: c.text, fontWeight: '600', marginTop: space(4) }}>{note}</Text>
          ) : null}
          <View style={{ gap: space(2), marginTop: space(4) }}>
            {unlinked.length > 0 ? (
              <Button
                title={busy ? 'Creating…' : `Create matches for all ${String(unlinked.length)} fixtures`}
                disabled={busy}
                onPress={() => void scheduleAll()}
              />
            ) : null}
            {semisToAdd.length > 0 ? (
              <Button
                title={busy ? 'Creating…' : 'Start playoffs — semi-finals (1st v 4th, 2nd v 3rd)'}
                tone="secondary"
                disabled={busy}
                onPress={() => void startPlayoffs()}
              />
            ) : null}
            {finalToAdd ? (
              <Button title={busy ? 'Creating…' : 'Create the final'} tone="secondary" disabled={busy} onPress={() => void createFinal()} />
            ) : null}
          </View>
          {rounds.map((round) => (
            <View key={round} style={{ marginTop: space(4) }}>
              <Text style={{ color: c.muted, fontWeight: '800', fontSize: 12, letterSpacing: 1, marginBottom: space(2) }}>{isSeries ? `MATCH ${round}` : `ROUND ${round}`}</Text>
              <View style={{ gap: space(2) }}>{leagueFixtures.filter((f) => f.round === round).map(fixtureCard)}</View>
            </View>
          ))}
          {semis.length > 0 ? (
            <View style={{ marginTop: space(5) }}>
              <Text style={{ color: c.muted, fontWeight: '800', fontSize: 12, letterSpacing: 1, marginBottom: space(2) }}>SEMI-FINALS</Text>
              <View style={{ gap: space(2) }}>{semis.map(fixtureCard)}</View>
            </View>
          ) : null}
          {final ? (
            <View style={{ marginTop: space(5) }}>
              <Text style={{ color: c.muted, fontWeight: '800', fontSize: 12, letterSpacing: 1, marginBottom: space(2) }}>FINAL</Text>
              <View style={{ gap: space(2) }}>{fixtureCard(final)}</View>
            </View>
          ) : null}
        </View>
      ) : null}

      {tab === 'table' && isSeries && sScore ? (
        <Card style={{ marginTop: space(4), backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, padding: space(5), gap: space(3) }}>
          <Text style={{ color: c.muted, fontWeight: '800', fontSize: 12, letterSpacing: 1 }}>SERIES SCORE</Text>
          {([0, 1] as const).map((i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: colourOf(t, t.teams[i]?.id ?? '') }} />
              <Text style={{ flex: 1, color: c.text, fontWeight: '800', fontSize: 17 }} numberOfLines={1}>{t.teams[i]?.name}</Text>
              <Text style={{ color: c.text, fontWeight: '900', fontSize: 24 }}>{sScore.wins[i]}</Text>
            </View>
          ))}
          <Text style={{ color: c.muted, fontSize: 13 }}>
            {sScore.played} played{sScore.tied ? ` · ${String(sScore.tied)} tied` : ''}{sScore.noResult ? ` · ${String(sScore.noResult)} no result` : ''}
            {sScore.complete ? (seriesChamp ? ` · ${seriesChamp.name} take the series` : ' · the series ends level') : ` · ${String(sScore.remaining)} to play${sScore.leader ? ` · ${team(sScore.leader)?.name ?? ''} ahead` : ''}`}
          </Text>
        </Card>
      ) : null}

      {tab === 'table' && !isSeries ? (
        <View>
          {/* The table as a WhatsApp picture (FAISAL, 2026-12-21): full
              names, whole table, Download/Share on the poster screen. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share points table picture"
            disabled={busy}
            onPress={() => { if (claimOpen()) router.push(`/table-poster/${t.id}` as never); }}
            style={({ pressed }) => ({ marginTop: space(4), flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 999, backgroundColor: '#1E7A4C', opacity: pressed ? 0.85 : 1 })}
          >
            <Ionicons name="logo-whatsapp" size={19} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14.5 }}>Share table picture</Text>
          </Pressable>
          {groups ? groups.map((g) => <View key={g.group}>{tableCard(g.rows, `GROUP ${g.group}`)}</View>) : tableCard(table)}
        </View>
      ) : null}

      {tab === 'stats' ? (
        awards.batters.length || awards.bowlers.length ? (
          <View style={{ gap: space(3), marginTop: space(4) }}>
            {awards.playerOfTheTournament ? (
              <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4), flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#FFC93C', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="star" size={20} color="#3A2A00" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.muted, fontWeight: '700', fontSize: 12 }}>PLAYER OF THE TOURNAMENT</Text>
                  <Text style={{ color: c.text, fontWeight: '900', fontSize: 18 }} numberOfLines={1}>{awards.playerOfTheTournament.name}</Text>
                  <Text style={{ color: c.muted, fontSize: 12 }} numberOfLines={1}>
                    {awards.playerOfTheTournament.team} · {awards.playerOfTheTournament.points} pts — runs + 20 × wickets
                  </Text>
                </View>
              </View>
            ) : null}
            {(
              [
                ['MOST RUNS', awards.batters.map((b) => ({ name: b.name, team: b.team, big: `${String(b.runs)}`, small: `(${String(b.balls)} balls)` }))],
                ['MOST WICKETS', awards.bowlers.map((b) => ({ name: b.name, team: b.team, big: `${String(b.wickets)}`, small: `(${String(b.runsConceded)} runs)` }))],
              ] as const
            ).map(([title, rows]) => (
              <Card key={title} style={{ padding: 0, overflow: 'hidden', backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0 }}>
                <Text style={{ color: c.muted, fontWeight: '800', fontSize: 12, letterSpacing: 1, paddingHorizontal: space(4), paddingVertical: space(3), backgroundColor: c.surface2 }}>{title}</Text>
                {rows.map((row, i) => (
                  <Pressable accessibilityRole="button" accessibilityLabel={row.name} key={`${row.name}-${row.team}`} disabled={busy} onPress={() => { if (claimOpen()) router.push(`/player/${encodeURIComponent(row.name)}` as never); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(4), paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.line, backgroundColor: pressed ? c.surface2 : 'transparent' })}>
                    <Text style={{ width: 22, color: i === 0 ? c.accent : c.muted, fontWeight: '900' }}>{i + 1}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '700' }} numberOfLines={1}>
                        {row.name}
                      </Text>
                      {row.team ? (
                        <Text style={{ color: c.muted, fontSize: 11.5 }} numberOfLines={1}>
                          {row.team}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={{ fontWeight: '900', fontSize: 16 }}>{row.big}</Text>
                    <Text style={{ color: c.muted, fontSize: 12, marginLeft: 6 }}>{row.small}</Text>
                  </Pressable>
                ))}
              </Card>
            ))}
          </View>
        ) : (
          <Empty emoji="📊" title="No stats yet" text="Runs and wickets show here once matches are played." />
        )
      ) : null}
      <View style={{ height: space(10) }} />
    </Screen>
  );
}

/**
 * The tournament's public directory page (item 82): while the tournament is
 * public (the default), its page — teams, table, fixtures, results, live
 * match codes — is published to the public directory from here: once when
 * this screen opens, again whenever the page's contents change while it is
 * open, and on demand with the button. The switch is the off switch:
 * turning it off takes the retained page down and nothing publishes while
 * it stays off.
 */
function TournamentPublicSection({
  t,
  disabled,
  stateFor,
  liveCodeFor,
  scoringFor,
}: {
  t: Tournament;
  disabled?: boolean;
  stateFor: (matchId: string) => MatchState | undefined;
  liveCodeFor: (matchId: string) => string | undefined;
  scoringFor: (matchId: string) => number | undefined;
}) {
  const c = useColors();
  const [note, setNote] = useState<string | null>(null);
  const lastSig = useRef<string | null>(null);
  const isPublic = t.isPublic !== false;
  const code = tournamentCodeFor(t);

  // Publishes to the brokers (an external system). Returns 'published',
  // 'unchanged' (the signature guard) or 'too-large'. Never touches state,
  // so the effect below can call it.
  const publishNow = (force = false): 'published' | 'unchanged' | 'too-large' => {
    const page = tournamentPageData(t, stateFor, liveCodeFor, scoringFor);
    const sig = JSON.stringify({ ...page, updatedAt: 0 });
    if (!force && sig === lastSig.current) return 'unchanged';
    if (!publishTournamentPage(page)) return 'too-large';
    lastSig.current = sig;
    return 'published';
  };

  const publishByHand = () => {
    const r = publishNow(true);
    setNote(
      r === 'too-large'
        ? 'The page is too large to publish right now. It will go up when it fits.'
        : `In the public directory · updated ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`,
    );
  };

  // Publish-on-change, the team pages' pattern: republish only when the
  // page's real contents moved (a result landed, a match went live).
  useEffect(() => {
    if (isPublic) publishNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- publishNow reads the latest props; the signature guard stops repeats.
  }, [t, stateFor, liveCodeFor, isPublic]);

  const [updating,setUpdating]=useState(false);
  const flip = async (on: boolean) => {
    if(updating)return;
    setUpdating(true);
    try {await setTournamentPublic(t.id,on);}
    catch{setNote('Could not save directory setting. Retry.');return;}
    finally{setUpdating(false);}
    if (!on) {
      unpublishTournamentPage(code);
      lastSig.current = null;
      setNote('Saved as private · directory removal requested.');
    }
  };

  return (
    <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4), gap: space(2), marginBottom: space(4) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontWeight: '800', fontSize: 15 }}>Public directory page</Text>
          <Text style={{ color: c.muted, fontSize: 12.5 }}>
            {isPublic ? 'Anyone can find it — table + live matches' : 'Off the public directory'}
          </Text>
        </View>
        <Toggle value={isPublic} disabled={disabled || updating} onChange={flip} />
      </View>
      {isPublic ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ backgroundColor: c.surface2, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 }}>
              <Text style={{ fontWeight: '900', fontSize: 16, letterSpacing: 3 }}>{code}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Button title="Publish now" tone="secondary" disabled={disabled} onPress={publishByHand} />
            </View>
          </View>
          {note ? <Text style={{ fontSize: 12.5, color: c.muted }}>{note}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

/** The match setup a fixture plays with: the tournament's teams and overs, a stage in the title for knockouts. */
export function setupForFixture(t: Tournament, f: Fixture): MatchSetup {
  const team = (tid: string) => {
    const x = t.teams.find((y) => y.id === tid);
    return {
      name: x?.name ?? 'Team',
      short: x?.short ?? 'T',
      players: Array.from({ length: 11 }, (_, i) => ({ id: uid(), name: `Player ${String(i + 1)}` })),
    };
  };
  const stage = f.stage === 'semi' ? 'Semi-final · ' : f.stage === 'final' ? 'Final · ' : '';
  return {
    id: uid(),
    title: `${stage}${team(f.home).name} vs ${team(f.away).name}`,
    teams: [team(f.home), team(f.away)],
    overs: t.overs,
    battingFirst: 0,
    rules: DEFAULT_RULES,
  };
}

/** Opens the fixture's match, or creates it from the tournament's teams and settings. */
async function openFixture(t: Tournament, f: Fixture, matchId: string | undefined): Promise<void> {
  if (matchId) {
    router.push(`/match/${matchId}`);
    return;
  }
  const m = await createMatch(setupForFixture(t, f), {
    designId: DESIGNS[0]?.id ?? 'broadcast',
    teamColours: [colourOf(t, f.home), colourOf(t, f.away)],
    tournament: { id: t.id, name: t.name },
  });
  await linkFixture(t.id, f.id, m.setup.id);
  router.push({ pathname: '/players/[id]', params: { id: m.setup.id } });
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function TournamentPageRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TournamentPage key={params.id ?? ''} />;
}
