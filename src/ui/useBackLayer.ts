import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { pushBackLayer, type BackLayer } from './backClaim';

/**
 * Register this screen's hardware-back layer (49C) while it is focused.
 *
 * Focus-gated on purpose: the stack keeps covered screens mounted, and
 * an underneath screen's stale busy ref / open layer must never eat a
 * press meant for the screen on top. The handler itself is read
 * through a ref, so registration order stays mount order (a sub-layer
 * registering after its screen peels first) while the closure always
 * sees the latest state. Android-only in effect: only the root
 * layout's hardware-back handler ever runs the layers.
 */
export function useBackLayer(layer: BackLayer): void {
  const ref = useRef(layer);
  useEffect(() => {
    ref.current = layer;
  });
  useFocusEffect(useCallback(() => pushBackLayer(() => ref.current()), []));
}
