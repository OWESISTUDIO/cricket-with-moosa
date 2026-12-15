import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef } from 'react';
import { Pressable, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { markBack } from '@/ui/backClaim';
import { Text } from '@/ui/Text';

/**
 * The phone camera reading a QR code; calls back once with what it read.
 * Default: a rounded box that sits in a card. `fill`: the camera takes the whole area and
 * wears the scanner face from FAISAL's design — dimmed edges, a white corner frame, a red
 * scan line and "Align the QR code within the frame" along the bottom.
 */
export function QrScanner({ onCode, onClose, fill }: { onCode: (text: string) => void; onClose: () => void; fill?: boolean }) {
  const [permission, ask] = useCameraPermissions();
  const done = useRef(false);
  const { width } = useWindowDimensions();

  if (!permission) return null;
  if (!permission.granted) {
    return (
      <View style={[{ padding: 20, gap: 12, alignItems: 'center' }, fill ? { flex: 1, justifyContent: 'center', backgroundColor: '#05070D' } : null]}>
        <Text style={{ textAlign: 'center', color: fill ? '#FFFFFF' : undefined }}>Camera permission is needed to scan.</Text>
        <Pressable onPress={() => void ask()} style={{ backgroundColor: '#D10F25', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 999 }}>
          <Text style={{ color: '#FFF', fontWeight: '800' }}>Allow</Text>
        </Pressable>
      </View>
    );
  }

  const camera = (
    <CameraView
      style={{ flex: 1 }}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={(r) => {
        if (done.current) return;
        done.current = true;
        onCode(r.data);
      }}
    />
  );

  if (!fill) {
    return (
      <View style={{ height: 320, borderRadius: 18, overflow: 'hidden', backgroundColor: '#000' }}>
        {camera}
        <Pressable onPress={() => { markBack(); onClose(); }} style={{ position: 'absolute', top: 10, right: 10, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 }}>
          <Text style={{ color: '#FFF', fontWeight: '700' }}>Close</Text>
        </Pressable>
      </View>
    );
  }

  const S = Math.min(width * 0.68, 280);
  const corner = (at: ViewStyle, edges: ViewStyle) => (
    <View style={[{ position: 'absolute', width: 36, height: 36, borderColor: '#FFFFFF' }, at, edges]} />
  );
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      {camera}
      {/* Dim everything outside the frame, in three bands around a clear square. */}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(3,6,14,0.45)' }} />
        <View style={{ flexDirection: 'row', height: S }}>
          <View style={{ flex: 1, backgroundColor: 'rgba(3,6,14,0.45)' }} />
          <View style={{ width: S, height: S }}>
            {corner({ top: 0, left: 0 }, { borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 16 })}
            {corner({ top: 0, right: 0 }, { borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 16 })}
            {corner({ bottom: 0, left: 0 }, { borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 16 })}
            {corner({ bottom: 0, right: 0 }, { borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 16 })}
            <View style={{ position: 'absolute', left: -6, right: -6, top: S / 2 - 1, height: 2.5, borderRadius: 2, backgroundColor: '#FF2038' }} />
          </View>
          <View style={{ flex: 1, backgroundColor: 'rgba(3,6,14,0.45)' }} />
        </View>
        <View style={{ flex: 1, backgroundColor: 'rgba(3,6,14,0.45)', justifyContent: 'flex-end' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 18, backgroundColor: 'rgba(3,6,14,0.55)' }}>
            <Ionicons name="scan-outline" size={26} color="#FFF" />
            <Text style={{ color: '#FFF', fontWeight: '600', fontSize: 15, lineHeight: 20 }}>
              Align the QR code{'\n'}within the frame
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
