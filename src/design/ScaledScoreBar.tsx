import { useState } from 'react';
import { View } from 'react-native';
import type { MatchState } from '@/engine/types';
import { ScoreBar } from './ScoreBar';
import { barContentWidth, scaledBarLayoutWidth, useScoreboardSize } from './scoreboardSize';

/**
 * The live page's scoreboard at the chosen size (item 85): the bar is laid
 * out at the inverse width and scaled about its bottom edge, so Bara grows
 * it up from the line it sits on and Chhota shrinks it in place — the same
 * treatment the stream overlay gets in OverlayCapture. (The stream's
 * native fallback painter receives the same factor as the `barScale`
 * prop.) At Normal the wrap is neutral.
 */
export function ScaledScoreBar({
  state,
  designId,
  teamColours,
  venue,
}: {
  state: MatchState;
  designId: string;
  teamColours: [string, string];
  venue?: string | null;
}) {
  const { factor } = useScoreboardSize();
  const [width, setWidth] = useState(0);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 ? (
        <View
          style={{
            // Safe side inset even at Bara: the bar never touches the
            // screen's edges, badges fully visible (FAISAL, 2026-12-11).
            width: scaledBarLayoutWidth(barContentWidth(width, 16), factor),
            alignSelf: 'center',
            ...(factor !== 1 ? { transform: [{ scale: factor }], transformOrigin: 'bottom' } : null),
          }}
        >
          <ScoreBar state={state} designId={designId} teamColours={teamColours} venue={venue ?? null} />
        </View>
      ) : null}
    </View>
  );
}
