import { useState } from 'react';
import { Button , Empty, LiveBadge, Screen } from '@/ui/kit';
import { TextInput , Text } from '@/ui/Text';
import { Stack, router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useDirectory } from '@/live/useDirectory';
import { useOpenClaim } from '@/ui/MatchCards';
import { radius, space, useColors } from '@/ui/tokens';

/**
 * Viewer mode — Watch (phase 8): the public live directory, read-only.
 * This list is THE way in for a viewer (FAISAL's ruling): watching needs
 * no code, so there is no code button here — a card tap opens the live
 * page directly. No creation UI anywhere in viewer mode either — that
 * is the point of the role.
 */
export default function ViewerWatch() {
  const [query,setQuery]=useState('');
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: live-card double-push
  const [retry,setRetry]=useState(0);
  const { cards:all, connected } = useDirectory(true,retry);
  const cards=all.filter(x=>[x.title,x.code,...x.teams.map(t=>t.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <Screen nav="watch">
      <Stack.Screen options={{ headerShown: false }} />
      {/* A tab root now (the Live tab), so no back arrow — the bottom bar is the way around. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Watch</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(4) }}>
        {connected ? 'Live matches happening now' : 'Connecting…'}
      </Text>
      <TextInput value={query} onChangeText={setQuery} placeholder="Match, team or code" accessibilityLabel="Match, team or code" placeholderTextColor={c.muted} style={{padding:12,color:c.text,backgroundColor:c.surface2,borderRadius:12,marginBottom:12}}/>
      {cards.length ? (
        <View style={{ gap: space(2) }}>
          {cards.map((card) => (
            <Pressable
              key={card.code}
              accessibilityRole="button"
              accessibilityLabel={card.title}
              onPress={() => { if (claimOpen()) router.push(`/live/${card.code}` as never); }}
              style={{ backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: 12, gap: 3 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, color: c.text, fontWeight: '800', fontSize: 15 }} numberOfLines={1}>
                  {card.title}
                </Text>
                <LiveBadge />
              </View>
              <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>
                {card.teams[0]?.name ?? ''} v {card.teams[1]?.name ?? ''}
              </Text>
              <Text style={{ color: c.text, fontWeight: '700', fontSize: 13.5 }}>{card.score}</Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <Empty
          emoji="📺"
          action={<Button title={query?'Clear search':'Retry'} onPress={()=>query?setQuery(''):setRetry(v=>v+1)}/>} title={query?'No matching games':connected ? 'No live matches right now' : 'Connecting…'}
          text={
            connected
              ? 'When a match goes live it appears here — just tap it to watch. No code needed.'
              : 'Finding the live matches…'
          }
        />
      )}
    </Screen>
  );
}
