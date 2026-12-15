import { useState as useSearch } from 'react';
import { TextInput , Text } from '@/ui/Text';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { usePro } from '@/pro/license';
import { useOpenClaim } from '@/ui/MatchCards';
import { radius, space, useColors } from '@/ui/tokens';
import { DesignFrame, DesignPreview, useSampleState } from './DesignPreview';
import { DESIGNS, PALETTES, designParts, joinDesign } from './themes';

/**
 * Choosing how the score looks: the big live preview (with the moment animations), then the
 * 20 styles each drawn for real on a small video frame, then colour themes for any style.
 */
export function DesignPicker({ designId, onChange, names, shorts, colours }: { designId: string; onChange: (id: string) => void; names: [string, string]; shorts: [string, string]; colours: [string, string] }) {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: locked-design Pro double-push; free picks stay unclaimed
  const { style, theme } = designParts(designId);
  const sample = useSampleState(names, shorts);
  const pro = usePro();
  /** The first six styles are free; the rest come with Pro. */
  const [query,setQuery]=useSearch('');
  const FREE = 6;

  return (
    // The preview stays put at the top; the colours and styles scroll under it, so every choice
    // shows up there at once.
    <View style={{ flex: 1, gap: space(3) }}>
      <DesignPreview designId={designId} names={names} shorts={shorts} colours={colours} />
      <ScrollView style={{ flex: 1, marginHorizontal: -space(5) }} contentContainerStyle={{ paddingHorizontal: space(5), gap: space(4), paddingBottom: 120 }} showsVerticalScrollIndicator={false}>

      <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1.2 }}>COLOURS</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: 8 }}>
        {[{ id: null as string | null, name: 'Own' }, ...PALETTES.map((p) => ({ id: p.id as string | null, name: p.name }))].map((p) => {
          const on = theme === p.id;
          const pal = p.id ? PALETTES.find((x) => x.id === p.id)?.palette : DESIGNS.find((d) => d.id === style)?.palette;
          return (
            <Pressable key={p.id ?? 'own'} onPress={() => onChange(joinDesign(style, p.id))} style={{ alignItems: 'center', gap: 6, width: 64 }}>
              <View style={{ width: 48, height: 48, borderRadius: 24, overflow: 'hidden', borderWidth: on ? 3 : 1, borderColor: on ? c.primary : c.line, flexDirection: 'row' }}>
                <View style={{ flex: 1, backgroundColor: pal?.bg ?? '#000' }} />
                <View style={{ flex: 1, backgroundColor: pal?.accent ?? '#FFF' }} />
              </View>
              <Text style={{ fontSize: 11, fontWeight: on ? '800' : '500', color: on ? c.primary : c.text }} numberOfLines={1}>
                {p.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <TextInput placeholder="Find a style" accessibilityLabel="Find a style" placeholderTextColor={c.muted} style={{padding:12,backgroundColor:c.surface2,color:c.text}} value={query} onChangeText={setQuery}/>
      <Text style={{ color: c.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1.2 }}>STYLE · {DESIGNS.length}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
        {DESIGNS.map((d, i) => {
          if(!d.name.toLowerCase().includes(query.trim().toLowerCase()))return null;
          const on = d.id === style;
          const locked = !pro.active && i >= FREE;
          return (
            <Pressable key={d.id} onPress={() => (locked ? (claimOpen() && router.push('/pro' as never)) : onChange(joinDesign(d.id, theme)))} style={{ width: '48%', borderRadius: radius.lg, overflow: 'hidden', borderWidth: on ? 2.5 : 1, borderColor: on ? c.primary : c.line, backgroundColor: c.surface }}>
              <DesignFrame state={sample} designId={joinDesign(d.id, theme)} colours={colours} rounded={0} mini />
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 6 }}>
                <Text style={{ fontSize: 13, fontWeight: on ? '800' : '600', flex: 1 }} numberOfLines={1}>
                  {d.name}
                </Text>
                {on ? <Ionicons name="checkmark-circle" size={18} color={c.primary} /> : locked ? <Ionicons name="lock-closed" size={15} color="#D49A00" /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      </ScrollView>
    </View>
  );
}
