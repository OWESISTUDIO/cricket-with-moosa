import { View } from 'react-native';
import { PollResults } from '@/live/PollControls';
import type { PollSnapshot } from '@/live/sync';
import { Text } from '@/ui/Text';
import { broadcastColour } from '@/design/themes';

export { pollOverlayVisible, POLL_OVERLAY_AFTER_MS } from '@/live/poll';

/**
 * The compact poll card for the stream picture, in the broadcast graphics' new
 * language (FAISAL, 2026-12-08: no dark graphics left): a white body under a
 * navy band with a gold kicker, navy ink, the results pinned to the light
 * palette so a dark-mode phone cannot wash them out. It is rendered by
 * OverlayCapture into the same PNG the native stream lays over the camera, so
 * phones streaming to YouTube/Facebook show exactly this — the native
 * ScorePainter fallback does not draw it (it only paints the score bar when
 * the PNG path fails).
 */
export function PollOverlayCard({ poll, colours }: { poll: PollSnapshot; colours?: [string, string] }) {
  return (
    <View style={{ width: 1150, backgroundColor: '#FFFFFF', borderRadius: 20, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}>
      <View style={{ backgroundColor: '#101B3A', paddingHorizontal: 30, paddingTop: 16, paddingBottom: 14 }}>
        <Text style={{ color: '#FFC93C', fontWeight: '800', fontSize: 20, letterSpacing: 2.5 }}>
          {poll.status === 'open' ? 'LIVE POLL' : 'POLL RESULT'}
        </Text>
      </View>
      <View style={{ paddingHorizontal: 30, paddingTop: 14, paddingBottom: 16 }}>
        <Text style={{ color: '#101B3A', fontWeight: '900', fontSize: 34, marginBottom: 14 }} numberOfLines={2}>
          {poll.question}
        </Text>
        <PollResults poll={poll} onLight big colours={colours ? [broadcastColour(colours[0]), broadcastColour(colours[1])] : undefined} />
      </View>
    </View>
  );
}
