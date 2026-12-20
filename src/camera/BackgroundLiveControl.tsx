import { requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';
import { AppState, Platform, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/ui/Text';

interface BackgroundControl {
  hasDetachedLive(): Promise<boolean>;
  openDetachedLive(): Promise<boolean>;
}

// Reopening from the launcher creates a new React tree. Let it find the
// running native broadcast instead of starting the camera a second time.
export function BackgroundLiveControl() {
  const [active, setActive] = useState(false);
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const studio = requireOptionalNativeModule<BackgroundControl>('LiveStudio');
    if (!studio?.hasDetachedLive) return;
    let mounted = true;
    let request = 0;
    const refresh = () => {
      const id = ++request;
      void studio.hasDetachedLive().then(running => {
        if (mounted && request === id) setActive(running);
      }).catch(() => {});
    };
    refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => { mounted = false; sub.remove(); };
  }, []);
  if (!active) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        const studio = requireOptionalNativeModule<BackgroundControl>('LiveStudio');
        void studio?.openDetachedLive().then(opened => {
          if (!opened) setActive(false);
        }).catch(() => {});
      }}
      style={{ position: 'absolute', top: top + 5, alignSelf: 'center', backgroundColor: '#B3112B', borderRadius: 26, paddingHorizontal: 16, paddingVertical: 12, elevation: 10, zIndex: 100 }}>
      <Text style={{ color: '#FFF', fontWeight: '800' }}>Background stream · View or stop</Text>
    </Pressable>
  );
}
