import { Component, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@/ui/Text';

/**
 * A JS crash while opening the camera (the Camera 2 tap exit, FAISAL
 * 2026-12-15) must land here — a clear message with Try again / Back —
 * never take the whole app out. Native throws are guarded at their
 * call sites; this catches the render/effect side.
 */
export class CameraBoundary extends Component<
  { children: ReactNode; onBack: () => void },
  { failed: boolean; attempt: number }
> {
  state = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    // Swallowed on purpose: the fallback below is the report.
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return <View key={this.state.attempt} style={{ flex: 1 }}>{this.props.children}</View>;
    }
    return (
      <View style={{ flex: 1, backgroundColor: '#F7F5EF', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 }}>
        <Text style={{ color: '#0A1F44', fontSize: 20, fontWeight: '900', textAlign: 'center' }}>Camera could not open</Text>
        <Text style={{ color: '#5B6B82', fontSize: 14, fontWeight: '600', textAlign: 'center' }}>
          Camera open nahi ho saka is phone par. Dobara try karen — scoring safe hai.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }))}
          style={({ pressed }) => ({ backgroundColor: '#D10F25', borderRadius: 999, paddingHorizontal: 28, paddingVertical: 13, opacity: pressed ? 0.85 : 1 })}
        >
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '800' }}>Try again</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={this.props.onBack}
          style={({ pressed }) => ({ backgroundColor: '#0A1F44', borderRadius: 999, paddingHorizontal: 28, paddingVertical: 13, opacity: pressed ? 0.85 : 1 })}
        >
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '800' }}>Back to scoring</Text>
        </Pressable>
      </View>
    );
  }
}
