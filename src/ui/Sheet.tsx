import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { markBack } from './backClaim';
import { space, useColors } from './tokens';

/**
 * Open absorb (36C): a sheet/modal opening under a double tap ate the
 * second tap on its own options — Continue on the create sheet, a team
 * in the picker, Resume/End on the camera asks, Delete-this-ball in the
 * edit sheet. 35C gave this to the scoring sheet alone; every opening
 * surface eats taps for its slide/fade-in now. Mounting already open
 * (the edit sheet, a keyed grounds sheet) absorbs too.
 */
export function OpenAbsorb({ open }: { open: boolean }) {
  const [absorb, setAbsorb] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);
  // Reopen inside the absorb window (37C): absorb was already true, so
  // the effect never re-ran and the first opening's timer expired
  // mid-second-opening — the reopened sheet ate no tap at all. Each
  // opening bumps the count and restarts the 350 ms.
  const [opens, setOpens] = useState(open ? 1 : 0);
  if (prevOpen !== open) {
    setPrevOpen(open);
    setAbsorb(open);
    if (open) setOpens((n) => n + 1);
  }
  useEffect(() => {
    if (!absorb) return undefined;
    const t = setTimeout(() => setAbsorb(false), 350);
    return () => clearTimeout(t);
  }, [absorb, opens]);
  return absorb ? <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill} onPress={() => undefined} /> : null;
}

/**
 * A bottom sheet over a dimmed screen, in the app's card language. The frame avoids the
 * keyboard: a sheet with a text field (the team picker, say) rides up above the keys
 * instead of being covered by them, and stays fully usable while typing.
 */
export function BottomSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  const c = useColors();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={() => { markBack(); onClose(); }}>
      {/* pointerEvents off while closing: rows stayed tappable through the slide-out, so Close-then-a-row did what was just cancelled. */}
      <KeyboardAvoidingView pointerEvents={visible ? 'auto' : 'none'} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(10,10,12,0.55)' }}>
          {/* Stamp the Back claim: a backdrop double tap's second tap lands
              on the Back underneath and popped the screen (33C). */}
          <Pressable accessibilityLabel="Close" onPress={() => { markBack(); onClose(); }} style={StyleSheet.absoluteFill} />
          <View style={{ backgroundColor: c.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: space(5), paddingBottom: space(6), width: '100%', maxWidth: 520, alignSelf: 'center' }}>{children}</View>
          <OpenAbsorb open={visible} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
