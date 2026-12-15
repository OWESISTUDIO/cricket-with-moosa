import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { View } from 'react-native';
import type { Tournament } from '@/engine/tournament';
import type { TournamentStatus } from '@/home/sections';
import { Squish } from '@/ui/Motion';
import { useOpenClaim } from '@/ui/MatchCards';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

const CHIP: Record<TournamentStatus, { label: string; bg: string; fg: string }> = {
  future: { label: 'UPCOMING', bg: '#E8EEF7', fg: '#1B2A5E' },
  happening: { label: 'HAPPENING', bg: '#E5383B', fg: '#FFF' },
  past: { label: 'FINISHED', bg: '#E8F6EE', fg: '#1E7A4C' },
};

/** One tournament in a list: name, size, how far through it is; a tap opens its page. */
export function TournamentRow({ t, status, played, total }: { t: Tournament; status: TournamentStatus; played: number; total: number }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: row double-push
  const chip = CHIP[status];
  return (
    <Squish accessibilityRole="button" accessibilityLabel={`${t.name}, ${chip.label.toLowerCase()}`} onPress={() => { if (claimOpen()) router.push(`/tournaments/${t.id}`); }} scaleTo={0.98} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: 18, paddingHorizontal: space(4), paddingVertical: 14, shadowColor: '#000', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFC93C', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="trophy" size={22} color="#3A2A00" />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontWeight: '800', fontSize: 15 }} numberOfLines={2}>
          {t.name}
        </Text>
        <Text style={{ color: c.muted, fontSize: 12, fontWeight: '600' }}>
          {t.teams.length} teams · {t.overs} overs · {played}/{total} played
        </Text>
      </View>
      <View style={{ backgroundColor: chip.bg, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 }}>
        <Text style={{ color: chip.fg, fontWeight: '800', fontSize: 10, letterSpacing: 0.5 }}>{chip.label}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={c.muted} />
    </Squish>
  );
}
