import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';
import { markBack } from './backClaim';
import { BottomSheet } from './Sheet';
import { Text } from './Text';
import { radius, space, useColors } from './tokens';

const EMBLEM = require('../../assets/images/intro-emblem.png') as number;

/**
 * The "What would you like to create?" sheet, openable from anywhere: the Home NEW card
 * and the + in the bottom bar both call openCreateSheet(). One host is mounted in the root
 * layout, so the sheet works from every tab.
 */
let open = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
export function openCreateSheet(): void {
  if (!open) {
    open = true;
    emit();
  }
}
function closeCreateSheet(): void {
  if (open) {
    open = false;
    emit();
  }
}
export function useCreateSheetOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => open,
  );
}

type Choice = 'match' | 'tournament';

function Option({ choice, selected, onPress }: { choice: Choice; selected: boolean; onPress: () => void }) {
  const c = useColors();
  const isMatch = choice === 'match';
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={isMatch ? 'New Match' : 'New Tournament'}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: space(4),
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: selected ? c.primary : c.line,
        backgroundColor: selected ? c.primarySoft : c.surface,
      }}
    >
      {isMatch ? (
        <Image source={EMBLEM} style={{ width: 40, height: 40 }} cachePolicy="memory-disk" contentFit="contain" />
      ) : (
        <View style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="trophy" size={30} color="#D9A400" />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '800', fontSize: 16 }}>{isMatch ? 'New Match' : 'New Tournament'}</Text>
        <Text style={{ color: c.muted, fontSize: 13 }}>{isMatch ? 'Start a new cricket match' : 'Create a new tournament'}</Text>
      </View>
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: selected ? c.primary : 'transparent',
          borderWidth: selected ? 0 : 1.5,
          borderColor: c.line,
        }}
      >
        {selected ? <Ionicons name="checkmark" size={16} color="#FFF" /> : null}
      </View>
    </Pressable>
  );
}

export function CreateSheet() {
  const c = useColors();
  const visible = useCreateSheetOpen();
  const [choice, setChoice] = useState<Choice>('match');
  // Continue claims once: the sheet closes on the first tap but stays
  // tappable through its closing animation, so a double tap pushed
  // the create screen twice. Reset when the sheet opens again.
  const wentRef = useRef(false);
  // Closing always resets the choice, so the sheet opens on New Match every time.
  const close = () => {
    // Close claims too: Close-then-Continue through the closing
    // sheet pushed a create screen the user had just cancelled.
    wentRef.current = true;
    markBack(); // 34C: X-close double tap fell through to Back underneath
    setChoice('match');
    closeCreateSheet();
  };
  useEffect(() => {
    if (visible) wentRef.current = false;
  }, [visible]);
  const go = () => {
    if (wentRef.current) return;
    wentRef.current = true;
    close();
    router.push(choice === 'match' ? '/new' : '/tournaments/new');
  };
  return (
    <BottomSheet visible={visible} onClose={close}>
      <View style={{ gap: space(4) }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, textAlign: 'center', fontWeight: '800', fontSize: 20 }}>What would you like to create?</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={10} style={{ position: 'absolute', right: 0 }}>
            <Ionicons name="close" size={24} color={c.text} />
          </Pressable>
        </View>
        <Option choice="match" selected={choice === 'match'} onPress={() => setChoice('match')} />
        <Option choice="tournament" selected={choice === 'tournament'} onPress={() => setChoice('tournament')} />
        <Pressable accessibilityRole="button" accessibilityLabel="Continue" onPress={go} style={{ borderRadius: radius.pill, overflow: 'hidden' }}>
          <LinearGradient colors={['#EC2A45', '#B00D23']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 15 }}>
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 17 }}>Continue</Text>
            <Ionicons name="chevron-forward" size={20} color="#FFF" />
          </LinearGradient>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
