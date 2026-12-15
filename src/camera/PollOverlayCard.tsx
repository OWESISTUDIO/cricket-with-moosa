import { View } from 'react-native';
import { PollResults } from '@/live/PollControls';
import type { PollSnapshot } from '@/live/sync';
import { Text } from '@/ui/Text';
import { broadcastColour } from '@/design/themes';
import { graphicTheme } from './graphicTheme';
import { GradientCard, GradientHeader, graphicFont } from './GradientSurface';

export { pollOverlayVisible, POLL_OVERLAY_AFTER_MS } from '@/live/poll';

/**
 * The compact poll card for the stream picture, in the broadcast graphics'
 * language (FAISAL, 2026-12-08: no dark graphics left; item 6: it follows
 * the selected scorecard design's family): a white gradient body under a
 * glossy accent header strip, navy ink, the results pinned to the light
 * palette so a dark-mode phone cannot wash them out. It is rendered by
 * OverlayCapture into the same PNG the native stream lays over the camera, so
 * phones streaming to YouTube/Facebook show exactly this — the native
 * ScorePainter fallback does not draw it (it only paints the score bar when
 * the PNG path fails).
 */
export function PollOverlayCard({ poll, colours, designId, width = 1150 }: { poll: PollSnapshot; colours?: [string, string]; designId?: string; width?: number }) {
  const t = graphicTheme(designId);
  return (
    <GradientCard theme={t} width={width}>
      <GradientHeader theme={t} colour={t.accent} style={{ paddingHorizontal: 30, paddingTop: 16, paddingBottom: 14 }}>
        <Text style={{ ...graphicFont(t), color: t.headerInk(t.accent), fontWeight: '800', fontSize: 20, letterSpacing: 2.5 }}>
          {poll.status === 'open' ? 'LIVE POLL' : 'POLL RESULT'}
        </Text>
      </GradientHeader>
      <View style={{ paddingHorizontal: 30, paddingTop: 14, paddingBottom: 16 }}>
        <Text style={{ ...graphicFont(t), color: t.ink, fontWeight: '900', fontSize: 34, marginBottom: 14 }} numberOfLines={2}>
          {poll.question}
        </Text>
        <PollResults poll={poll} onLight big colours={colours ? [broadcastColour(colours[0]), broadcastColour(colours[1])] : undefined} />
      </View>
    </GradientCard>
  );
}
