import { Card } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { useColors } from '@/ui/tokens';

/** Videos are cut on the phone that recorded the matches. */
export function PlayerVideos(_props: { name: string; matchId?: string; onBusyChange?: (busy: boolean) => void }) {
  const c = useColors();
  return (
    <Card style={{ gap: 6 }}>
      <Text style={{ fontWeight: '800', fontSize: 18 }}>Videos</Text>
      <Text style={{ color: c.muted }}>Batting and bowling videos are made in the phone app that recorded the matches.</Text>
    </Card>
  );
}
