import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import { deleteTeam, useTeam, type StoredTeam } from '@/team/teams';
import { teamRecord } from '@/engine/history';
import { stateOf, useMatches, type StoredMatch } from '@/store/matches';
import { useTournaments } from '@/store/tournaments';
import { publishTeamPage, teamCodeFor, teamPageData, unpublishTeamPage } from '@/live/teamPage';
import { dayText } from '@/engine/labels';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { useOpenClaim } from '@/ui/MatchCards';
import { Badge, Button, Empty, Screen, Section, TeamDot } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/** A saved team: its players (captain and keeper badged) and the matches it played. */
function TeamDetail() {
  const c = useColors();
  // Busy (deleting) still disables the rows; the claim stops the idle
  // double tap stacking Edit/player/live twice (34C).
  const claimOpen = useOpenClaim();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const team = useTeam(id);
  const matches = useMatches();
  // Delete claimed nothing: a fast double tap queued two confirm dialogs
  // (confirming both deleted twice and replaced twice), and Back/Edit/a
  // player row stayed live while the delete ran, so its finishing
  // router.replace hijacked wherever the user had gone.
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  useBackLayer(() => deletingRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [note, setNote] = useState<string | null>(null);
  const goBack = () => { if (deletingRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/teams' as never); };
  const header = (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={deleting} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }} numberOfLines={1}>
          {team?.name ?? 'Team'}
        </Text>
      </View>
    </>
  );
  if (!team) {
    return (
      <Screen nav="teams">
        {header}
        <Empty emoji="🔎" title="Team not found" text="It may have been deleted." action={<Button title="My Teams" onPress={() => { if (claimBack()) router.replace('/teams' as never); }} />} />
      </Screen>
    );
  }
  const played = matches
    .filter((m) => m.setup.teams.some((t) => t.name.trim().toLowerCase() === team.name.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const remove = () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setNote(null);
    const release = () => {
      deletingRef.current = false;
      setDeleting(false);
    };
    // Settled once: Android back dismissing the dialog left deleting
    // true forever (Back/Edit/rows all dead), and onDismiss after
    // Delete must not release the lock mid-delete either.
    let settled = false;
    const go = () => {
      if (settled) return;
      settled = true;
      markBack(); // 35C: alert-dismiss fallthrough
      // The retained follower page goes with the team, not on forever.
      unpublishTeamPage(team);
      void deleteTeam(team.id)
        .then(() => { markBack(); router.replace('/teams' as never); })
        .catch(() => {
          release();
          setNote('Could not delete this team. Try again.');
        });
    };
    const cancel = () => { if (!settled) { settled = true; markBack(); release(); } };
    const text = `Delete ${team.name}? Its players are removed from My Teams. Matches it played stay as they are.`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(text)) go();
      else cancel();
      return;
    }
    Alert.alert('Delete team?', text, [
      { text: 'Cancel', style: 'cancel', onPress: cancel },
      { text: 'Delete', style: 'destructive', onPress: go },
    ], { onDismiss: cancel });
  };
  return (
    <Screen nav="teams">
      {header}
      <View style={{ alignItems: 'center', gap: 8, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingVertical: space(5), paddingHorizontal: space(4) }}>
        <View style={{ borderRadius: 52, borderWidth: 3, borderColor: team.colour, padding: 3 }}>
          <TeamDot name={team.name} colour={team.colour} size={92} logoUrl={team.logoUrl} />
        </View>
        <Text style={{ fontWeight: '800', fontSize: 22, textAlign: 'center' }}>{team.name}</Text>
        <Text style={{ color: c.muted, fontSize: 13 }}>
          {`${String(team.players.length)} ${team.players.length === 1 ? 'player' : 'players'} · ${String(played.length)} ${played.length === 1 ? 'match' : 'matches'}`}
        </Text>
      </View>

      <TeamRecordSection teamName={team.name} matches={matches} />

      <TeamPageSection team={team} matches={matches} disabled={deleting} />

      <Section title="Players" action={<Button title="Edit team" tone="secondary" disabled={deleting} onPress={() => { if (claimOpen()) router.push(`/teams/new?id=${team.id}` as never); }} />} />
      {team.players.length ? (
        <View style={{ gap: space(2) }}>
          {team.players.map((p) => (
            <Pressable key={p} accessibilityRole="button" accessibilityLabel={`Player ${p}`} disabled={deleting} onPress={() => { if (claimOpen()) router.push(`/player/${encodeURIComponent(p)}` as never); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, paddingHorizontal: space(4), paddingVertical: 12 }}>
              <Ionicons name="person" size={18} color={c.muted} />
              <Text style={{ flex: 1, fontWeight: '700' }}>{p}</Text>
              {team.captain === p ? <Badge text="Captain" tone="gold" /> : null}
              {team.wicketKeeper === p ? <Badge text="WK" tone="dark" /> : null}
              <Ionicons name="chevron-forward" size={16} color={c.muted} />
            </Pressable>
          ))}
        </View>
      ) : (
        <Text style={{ color: c.muted, fontSize: 13 }}>No players added yet — edit the team to add some.</Text>
      )}

      <Section title="Matches" />
      {played.length ? (
        <View style={{ gap: space(2) }}>
          {played.map((m) => {
            const other = m.setup.teams[0]?.name.toLowerCase() === team.name.toLowerCase() ? m.setup.teams[1] : m.setup.teams[0];
            const scheduled=!m.events.length&&m.startedAt==null&&!stateOf(m).result;
            const live=!scheduled&&!stateOf(m).result;
            return (
              <Pressable key={m.setup.id} accessibilityRole="button" accessibilityLabel={`Match vs ${other?.name ?? ''}`} disabled={deleting} onPress={() => { if (claimOpen()) router.push(`/live/${m.liveCode}` as never); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.line, paddingHorizontal: space(4), paddingVertical: 12 }}>
                <Ionicons name={live ? 'radio' : 'baseball-outline'} size={18} color={live ? c.primary : c.muted} />
                <Text style={{ flex: 1, fontWeight: '600' }} numberOfLines={1}>
                  vs {other?.name ?? '—'}
                </Text>
                <Text style={{ color: live ? c.primary : c.muted, fontSize: 12, fontWeight: '700' }}>{scheduled?'Scheduled':live ? 'LIVE' : new Date(m.updatedAt).toLocaleDateString()}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Text style={{ color: c.muted, fontSize: 13 }}>No matches with this team yet.</Text>
      )}

      <View style={{ height: space(6) }} />
      {note ? <Text style={{ color: c.danger, fontWeight: '700', textAlign: 'center', marginBottom: space(3) }}>{note}</Text> : null}
      <Button title={deleting ? 'Deleting…' : 'Delete team'} tone="danger" disabled={deleting} onPress={remove} />
    </Screen>
  );
}

/** 'HH:MM' (24h, as the wizard stores it) as '5:30 PM' for the published page. */
const timeText = (hhmm: string): string => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const h24 = Number(m[1]);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12)}:${m[2]} ${suffix}`;
};

/**
 * The team's next scheduled match for its published page (item 88): the
 * earliest unstarted match planned for today or later that involves the
 * team, as an opponent line + when-text. Tournament fixtures carry no
 * dates, so this comes from the wizard's scheduled matches — the only
 * fixtures in the app that honestly have a day and a time.
 */
function nextScheduledFixture(team: StoredTeam, matches: readonly StoredMatch[]): { text: string; when?: string } | undefined {
  const key = (n: string) => n.trim().toLowerCase();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const next = matches
    .filter(
      (m) =>
        m.scheduledDay != null &&
        m.scheduledDay >= today.getTime() &&
        m.startedAt == null &&
        !stateOf(m).result &&
        m.setup.teams.some((t) => key(t.name) === key(team.name)),
    )
    .sort((a, b) => (a.scheduledDay ?? 0) - (b.scheduledDay ?? 0))[0];
  if (!next || next.scheduledDay == null) return undefined;
  const other = next.setup.teams.find((t) => key(t.name) !== key(team.name));
  if (!other) return undefined;
  return {
    text: `v ${other.name}`,
    when: `${dayText(next.scheduledDay)}${next.scheduledTime ? ` · ${timeText(next.scheduledTime)}` : ''}${next.venue ? ` · ${next.venue}` : ''}`,
  };
}

/**
 * The team's public page (phase 8): followers in the Just Watching role find
 * this team by its code (or its exact name) and see its record, results,
 * fixtures and squad — and their own stats. The page is a retained message
 * on the public brokers, published from here: once when this screen opens,
 * again whenever the page's contents change while the screen is open (a
 * match finished, the squad edited), and on demand with the button. The
 * code never changes for a team, so it can be shared once and typed months
 * later.
 */
function TeamPageSection({ team, matches, disabled }: { team: StoredTeam; matches: StoredMatch[]; disabled?: boolean }) {
  const c = useColors();
  const tournaments = useTournaments();
  const [note, setNote] = useState<string | null>(null);
  const lastSig = useRef<string | null>(null);
  const code = teamCodeFor(team);

  // Publishes to the brokers (an external system). Returns 'published',
  // 'unchanged' (the signature guard — the same contents are already up),
  // or 'too-large'. Never touches state, so the effect below can call it.
  const publishNow = (force = false): 'published' | 'unchanged' | 'too-large' => {
    const page = teamPageData(team, matches.map(stateOf), tournaments, nextScheduledFixture(team, matches));
    // updatedAt always differs; the signature is the page's real contents.
    const sig = JSON.stringify({ ...page, updatedAt: 0 });
    if (!force && sig === lastSig.current) return 'unchanged';
    if (!publishTeamPage(page)) return 'too-large';
    lastSig.current = sig;
    return 'published';
  };

  const publishByHand = () => {
    const r = publishNow(true);
    setNote(
      r === 'too-large'
        ? 'The page is too large to publish right now. It will go up when it fits.'
        : `Published ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} — anyone with the code can follow this team.`,
    );
  };

  // Publish-on-change: the page is rebuilt whenever the underlying data
  // moves; the effect republishes only when the contents actually changed.
  useEffect(() => {
    publishNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- publishNow reads the latest props; the signature guard stops repeats.
  }, [team, matches, tournaments]);

  return (
    <>
      <Section title="Team page for followers" />
      <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4), gap: space(3) }}>
        <Text style={{ fontSize: 13.5, color: c.muted }}>
          Players who follow this team in the app (Just Watching) see its record, results, fixtures and their own stats. Share the team code with them:
        </Text>
        <View style={{ alignSelf: 'flex-start', backgroundColor: c.surface2, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 }}>
          <Text style={{ fontWeight: '900', fontSize: 22, letterSpacing: 4 }}>{code}</Text>
        </View>
        {note ? <Text style={{ fontSize: 12.5, color: c.muted }}>{note}</Text> : null}
        <Button title="Publish team page" tone="secondary" disabled={disabled} onPress={publishByHand} />
      </View>
    </>
  );
}

/**
 * The team's full record from the matches stored on this phone (item 35):
 * played / won / lost / tied from finished matches, and the team's own top
 * run-scorer and wicket-taker. Nothing shows until a match has finished.
 */
function TeamRecordSection({ teamName, matches }: { teamName: string; matches: StoredMatch[] }) {
  const c = useColors();
  const record = teamRecord(teamName, matches.map(stateOf));
  if (!record.played) return null;
  const cells: [string, number][] = [
    ['Played', record.played],
    ['Won', record.won],
    ['Lost', record.lost],
    ['Tied', record.tied],
    ...(record.noResult ? [['No result', record.noResult] as [string, number]] : []),
  ];
  return (
    <>
      <Section title="Record" />
      <View style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, padding: space(4), gap: space(3) }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {cells.map(([label, n]) => (
            <View key={label} style={{ alignItems: 'center', minWidth: 52 }}>
              <Text style={{ fontWeight: '900', fontSize: 21 }}>{n}</Text>
              <Text style={{ color: c.muted, fontSize: 11.5, fontWeight: '700' }}>{label}</Text>
            </View>
          ))}
        </View>
        {record.topScorer ? (
          <Text style={{ fontSize: 13.5 }}>
            <Text style={{ color: c.muted, fontWeight: '700' }}>Most runs · </Text>
            <Text style={{ fontWeight: '800' }}>{record.topScorer.name}</Text>
            <Text style={{ color: c.muted }}> — {record.topScorer.runs} runs</Text>
          </Text>
        ) : null}
        {record.topBowler ? (
          <Text style={{ fontSize: 13.5 }}>
            <Text style={{ color: c.muted, fontWeight: '700' }}>Most wickets · </Text>
            <Text style={{ fontWeight: '800' }}>{record.topBowler.name}</Text>
            <Text style={{ color: c.muted }}> — {record.topBowler.wickets} wickets</Text>
          </Text>
        ) : null}
      </View>
    </>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function TeamDetailRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <TeamDetail key={params.id ?? ''} />;
}
