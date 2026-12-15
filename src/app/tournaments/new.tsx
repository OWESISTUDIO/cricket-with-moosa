import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';
import { logoImageSource } from '@/team/defaultLogos';
import { pickTeamLogo } from '@/team/logoPicker';
import { createSeries, createTournament, setTournamentLogo } from '@/store/tournaments';
import { useTeams } from '@/team/teams';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Card, Field, Screen, Segmented, TeamDot } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * A tournament, made by hand: a name, overs, and its teams — picked from My Teams
 * with a tap, or typed one per line (or both; the two lists are merged and a name
 * given twice counts once). Fixtures are drawn round-robin and the new tournament
 * opens straight away.
 */
export default function NewTournament() {
  const c = useColors();
  const savedTeams = useTeams();
  const [name, setName] = useState('');
  const [logo, setLogo] = useState<string | null>(null);
  const [overs, setOvers] = useState('10');
  const [mode, setMode] = useState<'tournament' | 'series'>('tournament');
  const [format, setFormat] = useState<'league' | 'double' | 'groups'>('league');
  const [matchCount, setMatchCount] = useState('3');
  const [teams, setTeams] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of busy: a fast double tap created two tournaments.
  const busyRef = useRef(false);
  useBackLayer(() => busyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [pickingLogo, setPickingLogo] = useState(false);
  // Synchronous twin of pickingLogo, like the team logo picker (pass 23):
  // this surface kept the plain unguarded Button, so a fast double tap
  // launched two gallery pickers, and Create/Remove during a pick either
  // created without the logo being picked or had the late pick undo Remove.
  const pickingLogoRef = useRef(false);
  const pickLogo = async () => {
    if (pickingLogoRef.current || busyRef.current) return;
    pickingLogoRef.current = true;
    setPickingLogo(true);
    try {
      const res = await pickTeamLogo();
      if (res.ok) setLogo(res.uri);
      else if (res.reason === 'denied') Alert.alert('Gallery permission', 'Allow gallery access in the phone settings to choose a tournament logo.', [{ text: 'OK', onPress: () => markBack() }]); // 35C
      else if (res.reason === 'failed') Alert.alert('Could not pick a logo', 'Try again.', [{ text: 'OK', onPress: () => markBack() }]);
    } finally {
      pickingLogoRef.current = false;
      setPickingLogo(false);
    }
  };
  // Back/edits mid-create: the finishing router.replace hijacked
  // wherever Back had gone, and edits after the snapshot were lost.
  const goBack = () => { if (busyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/tournaments' as never); };

  const togglePicked = (teamName: string) =>
    setPicked((cur) => (cur.some((n) => n.toLowerCase() === teamName.toLowerCase()) ? cur.filter((n) => n.toLowerCase() !== teamName.toLowerCase()) : [...cur, teamName]));

  const create = async () => {
    if (busyRef.current || pickingLogoRef.current) return;
    busyRef.current = true;
    setError(null);
    setBusy(true);
    try {
      // Picked saved teams + typed lines, merged; a name appearing in both counts once.
      const seen = new Set<string>();
      const all: string[] = [];
      for (const n of [...picked, ...teams.split('\n')]) {
        const k = n.trim().toLowerCase();
        if(k&&seen.has(k))throw new Error('Duplicate team · '+n.trim()+'. Remove the repeated entry.');
        if (k && !seen.has(k)) {
          seen.add(k);
          all.push(n);
        }
      }
      if (mode === 'series' && all.length !== 2) throw new Error('A series is exactly two teams — pick or type two.');
      const t =
        mode === 'series'
          ? await createSeries(name, Number(overs), all[0] ?? '', all[1] ?? '', Number(matchCount))
          : await createTournament(name, Number(overs), all, format);
      if (logo) await setTournamentLogo(t.id,logo).catch(()=>Alert.alert('Tournament created','Logo could not be saved. Do not recreate the tournament.'));
      markBack(); // 35C: replace fallthrough to Back underneath
      router.replace(`/tournaments/${t.id}` as never);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the tournament.');
      // Released only on error: on success the screen is replaced, and
      // freeing busy first let a last tap create a second tournament.
      busyRef.current = false;
      setBusy(false);
    }
  };

  const card = { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, gap: space(1) } as const;

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={busy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>{mode === 'series' ? 'New series' : 'New tournament'}</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(5), marginLeft: 50 }}>{mode === 'series' ? 'Two teams, a run of matches, one winner' : 'Leagues and cups with fixtures and a points table'}</Text>
      <View style={{ gap: space(3) }}>
        <Segmented
          disabled={busy}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'tournament', label: 'Tournament' },
            { value: 'series', label: 'Series (2 teams)' },
          ]}
        />
        <Card style={card}>
          <Field editable={!busy} label={mode === 'series' ? 'Series name' : 'Tournament name'} placeholder={mode === 'series' ? 'e.g. Friendship Series' : 'e.g. Ramadan Cup'} value={name} onChangeText={(t) => setName(t)} />
        </Card>
        {mode === 'series' ? (
          <Card style={card}>
            <Field editable={!busy} label="Matches in the series" placeholder="3" keyboardType="number-pad" value={matchCount} onChangeText={(t) => setMatchCount(t.replace(/[^\d]/g, ''))} />
            <Text style={{ color: c.muted, fontSize: 12 }}>3 or 5 is usual — any number from 1 to 15. The two teams meet that many times; the series score is tracked on the series page.</Text>
          </Card>
        ) : (
          <Card style={card}>
            <Text style={{ color: c.muted, fontSize: 12.5, fontWeight: '700', letterSpacing: 0.4 }}>FORMAT</Text>
            <Segmented
              disabled={busy}
              value={format}
              onChange={setFormat}
              options={[
                { value: 'league', label: 'League' },
                { value: 'double', label: 'Home & away' },
                { value: 'groups', label: 'Groups' },
              ]}
            />
            <Text style={{ color: c.muted, fontSize: 12 }}>
              {format === 'double'
                ? 'Every pair meets twice — once at home, once away.'
                : format === 'groups'
                  ? 'Groups of about four; a league inside each group, then the top two of each group go to the semi-finals.'
                  : 'Every pair meets once; the top four go to the semi-finals.'}
            </Text>
          </Card>
        )}
        <Card style={card}>
          <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>Tournament logo (optional)</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(2) }}>
            {logo ? (
              <Image source={logoImageSource(logo)} style={{ width: 52, height: 52, borderRadius: 12 }} />
            ) : (
              <View style={{ width: 52, height: 52, borderRadius: 12, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="trophy-outline" size={24} color={c.muted} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.muted, fontSize: 12.5 }}>Shown on the posters of this tournament and on the stream graphics of its matches, next to the Cricket with Moosa brand.</Text>
            </View>
            <Button title={pickingLogo ? 'Picking…' : logo ? 'Change' : 'Pick'} tone="secondary" disabled={pickingLogo || busy} onPress={() => void pickLogo()} />
            {logo ? <Button title="Remove" tone="ghost" disabled={pickingLogo || busy} onPress={() => setLogo(null)} /> : null}
          </View>
        </Card>
        <Card style={card}>
          <Field editable={!busy} label="Overs per match" placeholder="10" keyboardType="number-pad" value={overs} onChangeText={(t) => setOvers(t.replace(/[^\d]/g, ''))} />
        </Card>
        {savedTeams.length ? (
          <Card style={card}>
            <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>Pick from My Teams</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space(2) }}>
              {savedTeams.map((t) => {
                const on = picked.some((n) => n.toLowerCase() === t.name.toLowerCase());
                return (
                  <Pressable
                    key={t.id}
                    accessibilityRole="checkbox"
                    accessibilityLabel={t.name}
                    accessibilityState={{ checked: on, disabled: busy }}
                    disabled={busy}
                    onPress={() => togglePicked(t.name)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                      paddingVertical: 5,
                      paddingLeft: 5,
                      paddingRight: 11,
                      borderRadius: radius.pill,
                      borderWidth: 1.5,
                      borderColor: on ? c.primary : c.line,
                      backgroundColor: on ? c.primarySoft : c.surface,
                      opacity: pressed ? 0.85 : 1,
                    })}
                  >
                    <TeamDot name={t.name} colour={t.colour} size={24} logoUrl={t.logoUrl} />
                    <Text style={{ fontSize: 13.5, fontWeight: on ? '800' : '600', color: on ? c.primary : c.text }}>{t.name}</Text>
                    {on ? <Ionicons name="checkmark-circle" size={16} color={c.primary} /> : null}
                  </Pressable>
                );
              })}
            </View>
            <Text style={{ color: c.muted, fontSize: 12, marginTop: space(2) }}>
              {picked.length ? `${String(picked.length)} picked — or type more below.` : 'Tap a team to add it, or type names below.'}
            </Text>
          </Card>
        ) : null}
        <Card style={card}>
          <Field editable={!busy} label="Teams — one name per line" placeholder={'Gurmani Lions\nCity Strikers\nYoung Stars'} multiline style={{ minHeight: 120, paddingTop: 12, textAlignVertical: 'top' }} value={teams} onChangeText={(t) => setTeams(t)} />
          <Text style={{ color: c.muted, fontSize: 12 }}>{mode === 'series' ? 'Exactly two teams for a series.' : 'At least two teams. Fixtures are drawn round-robin.'}</Text>
        </Card>
        {error ? (
          <Text style={{ color: c.danger, fontWeight: '600', textAlign: 'center' }}>{error}</Text>
        ) : null}
        <Button title={busy ? 'Creating…' : mode === 'series' ? 'Create series' : 'Create tournament'} onPress={() => void create()} disabled={busy || pickingLogo} />
      </View>
    </Screen>
  );
}
