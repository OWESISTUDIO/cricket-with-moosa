import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, View } from 'react-native';
import { playClip, RecordButton } from '@/scoring/RecordButton';
import { nameKey, removeName, setName, useClips } from '@/store/voiceClips';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Text, TextInput } from '@/ui/Text';
import { backfillPlayers, updatePlayers, useMatch } from '@/store/matches';
import { Button, Card, Empty, Screen, Segmented } from '@/ui/kit';
import { radius, space, useColors } from '@/ui/tokens';

/** Sharp light-blue stadium photo behind the player list, like Home and My Teams. */

/** Fix spellings or add a late arrival without disturbing a single recorded ball. */
function Players() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useColors();
  const match = useMatch(id);
  const [team, setTeam] = useState<0 | 1>(0);
  const [rows, setRows] = useState<{ id: string | null; name: string }[] | null>(null);
  // 45C: the roster the draft was taken from. The draft froze the
  // roster at the first keystroke, so the backfill landing a moment
  // later (or a rename/add on another phone) was overwritten by Save
  // — or Save stuck on "A player cannot be removed" for a player
  // added remotely, with the typed draft unrecoverable. Roster moves
  // now merge into the draft: unedited rows take the new name, edited
  // rows keep the typing, new players appear, local additions stay.
  const [base, setBase] = useState<{ id: string; name: string }[] | null>(null);
  const roster = match?.setup.teams[team].players;
  const rosterKey = roster ? JSON.stringify(roster.map((x) => [x.id, x.name])) : '';
  // Render-time adjustment (the prevOpen pattern): merge as soon as
  // the roster move renders, before any tap can Save the stale draft.
  if (rows && base && roster && rosterKey !== JSON.stringify(base.map((x) => [x.id, x.name]))) {
    const baseById = new Map(base.map((x) => [x.id, x.name]));
    const used = new Set<object>();
    const merged = roster.map((player, i) => {
      const row = rows.find((r) => r.id === player.id);
      if (row) {
        used.add(row);
        return { id: player.id as string | null, name: row.name === baseById.get(player.id) ? player.name : row.name };
      }
      // Backfill with no balls swaps placeholder ids for the saved
      // team's: an edited row at this spot keeps its typing on the
      // new id instead of duplicating as an extra player.
      const posRow = rows[i];
      const posBase = base[i];
      if (posRow?.id && posBase && posRow.name !== posBase.name && !roster.some((x) => x.id === posRow.id)) {
        used.add(posRow);
        return { id: player.id as string | null, name: posRow.name };
      }
      return { id: player.id as string | null, name: player.name };
    });
    for (const row of rows) if (!used.has(row) && row.id === null) merged.push(row);
    setBase(roster.map((x) => ({ id: x.id, name: x.name })));
    setRows(merged);
  }
  const [message, setMessage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const clips = useClips();
  const savingRef = useRef(false);
  useBackLayer(() => savingRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [saving, setSaving] = useState(false);
  const matchId = match?.setup.id;
  useEffect(() => {
    if (!matchId) return;
    let live = true;
    void (async () => {
      // A side still showing only the generated "Player 1..N" placeholders (a
      // match made from a tournament fixture before rosters were inherited)
      // takes its saved team's players when this screen opens. The store
      // decides per side and never overwrites a name anyone typed.
      const a = await backfillPlayers(matchId, 0);
      const b = await backfillPlayers(matchId, 1);
      if (live && (a || b)) setNote('Players filled in from My Teams.');
    })();
    return () => {
      live = false;
    };
  }, [matchId]);
  // Back mid-save popped this screen, then the finishing save's
  // router.back() popped the screen underneath too; edits typed
  // mid-save were likewise lost when it popped. Lock the screen.
  const goBack = () => { if (savingRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  if (!match) return <Screen nav="matches"><Stack.Screen options={{ headerShown: false }} /><Empty emoji="🔎" title="Match not found" text="It may have been deleted." /></Screen>;

  const current = rows ?? match.setup.teams[team].players.map((p) => ({ id: p.id as string | null, name: p.name }));
  const switchTeam = (t: 0 | 1) => {
    if(t===team)return;
    if(rows){setMessage('Save your player changes before switching teams.');return;}
    if (savingRef.current) return;
    setTeam(t);
    setRows(null);
    setBase(null);
    setMessage(null);
  };

  return (
    <Screen nav="matches">
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={saving} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Players</Text>
      </View>
      {/* Crisp stadium behind the player list, fading into the page near the bottom only. */}
      <View style={{ position: 'relative', marginHorizontal: -space(5), paddingHorizontal: space(5), paddingTop: space(1), paddingBottom: space(4) }}>
        <View style={{ gap: space(4) }}>
      <Segmented
        disabled={saving}
        value={String(team)}
        onChange={(v) => switchTeam(v === '1' ? 1 : 0)}
        options={[
          { value: '0', label: match.setup.teams[0].name },
          { value: '1', label: match.setup.teams[1].name },
        ]}
      />
      {note ? <Text style={{ color: c.muted, fontWeight: '600' }}>{note}</Text> : null}
      <Card style={{ backgroundColor: c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3, gap: space(2) }}>
        {current.map((p, i) => (
          <View key={p.id ?? `new-${String(i)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ width: 22, color: c.muted, fontWeight: '700' }}>{i + 1}</Text>
            {p.name.trim() ? (
              clips.names[nameKey(p.name)] ? (
                <Pressable accessibilityLabel={"Play name "+p.name} disabled={saving} onPress={() => void playClip(clips.names[nameKey(p.name)] ?? '')} onLongPress={() => removeName(p.name)} hitSlop={6}>
                  <Ionicons name="volume-high" size={22} color={c.primary} />
                </Pressable>
              ) : (
                <RecordButton small label="Name" disabled={saving} onDone={(uri) => setName(p.name, uri)} />
              )
            ) : null}
            <TextInput accessibilityLabel={"Player "+(i+1)+" name"}
              editable={!saving}
              value={p.name}
              onChangeText={(t) => { if (!rows) setBase(match.setup.teams[team].players.map((x) => ({ id: x.id, name: x.name }))); setRows(current.map((x, k) => (k === i ? { ...x, name: t } : x))); }}
              placeholder="Name"
              placeholderTextColor={c.muted}
              style={{ flex: 1, minWidth: 0, minHeight: 46, borderWidth: 1, borderColor: c.line, borderRadius: radius.md, paddingHorizontal: 12, color: c.text, backgroundColor: c.surface }}
            />
          </View>
        ))}
        <Button title="+ Player" tone="ghost" disabled={saving} onPress={() => { if (!rows) setBase(match.setup.teams[team].players.map((x) => ({ id: x.id, name: x.name }))); setRows([...current, { id: null, name: '' }]); }} />
      </Card>
      {message ? <Text style={{ color: c.danger, fontWeight: '600' }}>{message}</Text> : null}
      <Button
        title="Save"
        disabled={saving}
        onPress={async () => {
          if (savingRef.current) return;
          savingRef.current = true;
          setSaving(true);
          try {
            const problem = await updatePlayers(match.setup.id, team, current);
            if (problem) return setMessage(problem);
            markBack();
            if (router.canGoBack()) router.back(); else router.replace('/'); // 51C: no-stack save stayed put
          } finally {
            savingRef.current = false;
            setSaving(false);
          }
        }}
      />
        </View>
      </View>
    </Screen>
  );
}

/**
 * 44C: identity keying. A param swap reuses this route's component, so
 * the previous identity's open sheets, drafts, busy claims and armed
 * picks carried into the new one (43C keyed the panels inside the
 * match/remote screens; the screens themselves were still unkeyed).
 * Keying by the route param remounts clean on a swap and only then.
 */
export default function PlayersRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  return <Players key={params.id ?? ''} />;
}
