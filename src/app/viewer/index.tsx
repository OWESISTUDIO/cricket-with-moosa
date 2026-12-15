import { Stack, router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Text } from '@/ui/Text';
import { useDirectory } from '@/live/useDirectory';
import { Empty, LiveBadge, Screen } from '@/ui/kit';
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
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: live-card double-push
  const { cards, connected } = useDirectory(true);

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
          title={connected ? 'No live matches right now' : 'Connecting…'}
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
