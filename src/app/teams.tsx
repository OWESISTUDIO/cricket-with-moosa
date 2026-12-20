import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import { deleteTeam, filterTeams, useTeams, type StoredTeam } from '@/team/teams';
import { unpublishTeamPage } from '@/live/teamPage';
import { claimBack, markBack } from '@/ui/backClaim';
import { Button, Empty, Screen, TeamDot } from '@/ui/kit';
import { useOpenClaim } from '@/ui/MatchCards';
import { Text, TextInput } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

function confirmDelete(team: StoredTeam, go: () => void, cancel: () => void): void {
  const text = `Delete ${team.name}? Its players are removed from My Teams. Matches it played stay as they are.`;
  // Settled once: onDismiss fires after Delete too, and must not
  // release the row's claim mid-delete; Android back dismissing the
  // dialog must release it, or the row stays dead.
  let settled = false;
  const goOnce = () => { if (!settled) { settled = true; markBack(); go(); } }; // 35C: alert-dismiss fallthrough
  const cancelOnce = () => { if (!settled) { settled = true; markBack(); cancel(); } };
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(text)) goOnce();
    else cancelOnce();
    return;
  }
  Alert.alert('Delete team?', text, [
    { text: 'Cancel', style: 'cancel', onPress: cancelOnce },
    { text: 'Delete', style: 'destructive', onPress: goOnce },
  ], { onDismiss: cancelOnce });
}

/** One team row, like the Gemini image: logo, name, "N Players", eye / edit / delete. */
function TeamRow({ team }: { team: StoredTeam }) {
  const c = useColors();
  // One claim for the row and its nested View/Edit/Delete, like the match
  // cards: on web a nested click bubbles to the row, so Edit pushed the
  // editor AND the team page, and Delete opened the team being deleted.
  const claimOpen = useOpenClaim();
  // The 1 s open claim expired while the dialog/delete ran: the team
  // being deleted could be opened/edited, or a second dialog queued.
  const deletingRef = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const remove = () => {
    if (deletingRef.current || !claimOpen()) return;
    deletingRef.current = true;
    setDeleting(true);
    const release = () => { deletingRef.current = false; setDeleting(false); };
    confirmDelete(team, () => {
      void deleteTeam(team.id).then(()=>unpublishTeamPage(team),()=>Alert.alert('Delete failed','Team retained. Check storage and retry.')).finally(release);
    }, release);
  };
  const action = (label: string, icon: keyof typeof Ionicons.glyphMap, colour: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label} ${team.name}`} disabled={deleting} onPress={onPress} style={({ pressed }) => ({ width: 40, height: 44, borderRadius: 10, borderWidth: 1, borderColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface, alignItems: 'center', justifyContent: 'center' })}>
      <Ionicons name={icon} size={18} color={colour} />
    </Pressable>
  );
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${team.name}, ${String(team.players.length)} players`} disabled={deleting} onPress={() => { if (!deletingRef.current && claimOpen()) router.push(`/teams/${team.id}` as never); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surface, borderRadius: radius.xl, borderWidth: 1, borderColor: c.line, padding: space(3), opacity: pressed ? 0.85 : 1, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 })}>
      <TeamDot name={team.name} colour={team.colour} size={46} logoUrl={team.logoUrl} />
      {/* Issue 53: on a small phone the logo + 3 action buttons left the
          name ~70dp and it truncated. Smaller logo/buttons/padding and
          the name may wrap to two lines instead of cutting. */}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontWeight: '800', fontSize: 16 }} numberOfLines={2} maxFontSizeMultiplier={1.3}>
          {team.name}
        </Text>
        {/* Like the image: just the player count here. Captain/keeper show on the detail screen. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 }}>
          <Ionicons name="people" size={14} color={c.muted} />
          <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>
            {`${String(team.players.length)} ${team.players.length === 1 ? 'Player' : 'Players'}`}
          </Text>
        </View>
      </View>
      {action('View', 'eye-outline', c.text, () => { if (claimOpen()) router.push(`/teams/${team.id}` as never); })}
      {action('Edit', 'pencil-outline', c.text, () => { if (claimOpen()) router.push(`/teams/new?id=${team.id}` as never); })}
      {/* eslint-disable-next-line react-hooks/refs -- remove reads deletingRef only inside the press handler, never during render */}
      {action('Delete', 'trash-outline', c.danger, () => remove())}
    </Pressable>
  );
}

/**
 * My Teams, like the Gemini image: navy header, back + "My Teams", a search bar
 * (FAISAL's addition — the image has none), a red Create Team button, and one row
 * per saved team. Only real teams, never demo ones.
 */
export default function Teams() {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: Create/rankings double-push (rows claim in TeamRow)
  const teams = useTeams();
  const [q, setQ] = useState('');
  const shown = filterTeams(teams, q);
  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  return (
    <Screen nav="teams">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>My Teams</Text>
      </View>

      <View style={{ gap: space(3) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: c.line, backgroundColor: c.surface, borderRadius: radius.pill, paddingHorizontal: 14 }}>
            <Ionicons name="search" size={18} color={c.muted} />
            <TextInput placeholder="Search teams" placeholderTextColor={c.muted} value={q} onChangeText={setQ} style={{ flex: 1, paddingVertical: 12, color: c.text, fontSize: 15 }} />
            {q ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setQ('')}>
                <Ionicons name="close-circle" size={18} color={c.muted} />
              </Pressable>
            ) : null}
          </View>

          <Button title="Create Team" icon={<Ionicons name="add" size={20} color="#FFF" />} onPress={() => { if (claimOpen()) router.push('/teams/new' as never); }} />

          {/* Player rankings live here now (moved from My Matches, FAISAL's call): the
              Teams tab is where the players are, so their leaderboards sit with them. */}
          <Pressable accessibilityRole="button" accessibilityLabel="Player rankings" onPress={() => { if (claimOpen()) router.push('/stats' as never); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: space(4), borderRadius: radius.xl, borderWidth: 1, borderColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 })}>
            <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="podium" size={26} color={c.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', fontSize: 16 }}>Player rankings</Text>
              <Text style={{ color: c.muted, fontSize: 13, marginTop: 3 }}>Top run scorers and wicket takers</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={c.muted} />
          </Pressable>

          {shown.length ? (
            shown.map((t) => <TeamRow key={t.id} team={t} />)
          ) : teams.length ? (
            <Empty emoji="🔎" title="No teams match" text={`Nothing named "${q.trim()}" in My Teams.`} />
          ) : (
            <Empty
              emoji="🏏"
              title="No teams yet"
              text="Create a team with its players, or create a match — its teams are saved here too."
              action={<Button title="Create Team" onPress={() => { if (claimOpen()) router.push('/teams/new' as never); }} />}
            />
          )}
      </View>
    </Screen>
  );
}
