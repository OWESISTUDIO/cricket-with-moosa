import { View } from 'react-native';
import type { Design } from './themes';
import { shadeHex } from './themes';

/**
 * A tiny drawing of a design over a "video" frame: its construction (bar, capsules, ticker,
 * corner box, slanted segments) in its own colours, so designs can be told apart at a glance.
 */
export function DesignThumb({ d, team }: { d: Design; team: string }) {
  const p = d.palette;
  const r = d.shape === 'pill' ? 999 : d.shape === 'soft' ? 4 : 1;
  let art: React.ReactNode;
  switch (d.layout) {
    case 'pills':
      art = (
        <View style={{ flexDirection: 'row', gap: 3, alignItems: 'center' }}>
          <View style={{ width: 34, height: 12, borderRadius: 6, backgroundColor: p.bg, flexDirection: 'row', alignItems: 'center', paddingLeft: 2 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: team }} />
          </View>
          <View style={{ width: 28, height: 12, borderRadius: 6, backgroundColor: p.panel }} />
          <View style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: p.bg, alignItems: 'flex-end', justifyContent: 'center', paddingRight: 3 }}>
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.accent }} />
          </View>
        </View>
      );
      break;
    case 'ticker':
      art = (
        <View style={{ marginHorizontal: -8 }}>
          <View style={{ height: 11, backgroundColor: p.bg, flexDirection: 'row' }}>
            <View style={{ width: 3, backgroundColor: team }} />
            <View style={{ width: 22, marginLeft: 18, backgroundColor: p.accent }} />
          </View>
          <View style={{ height: 1.5, backgroundColor: p.accent }} />
          <View style={{ height: 7, backgroundColor: p.panel }} />
        </View>
      );
      break;
    case 'angled':
      art = (
        <View>
          <View style={{ flexDirection: 'row', gap: 2, paddingHorizontal: 3 }}>
            <View style={{ width: 14, height: 13, backgroundColor: team, transform: [{ skewX: '-16deg' }] }} />
            <View style={{ width: 20, height: 13, backgroundColor: p.bg, transform: [{ skewX: '-16deg' }] }} />
            <View style={{ flex: 1, height: 13, backgroundColor: p.panel, transform: [{ skewX: '-16deg' }] }} />
          </View>
          <View style={{ height: 2, marginTop: 2, marginHorizontal: 5, backgroundColor: team, transform: [{ skewX: '-16deg' }] }} />
        </View>
      );
      break;
    case 'probug':
      art = (
        <View>
          <View style={{ flexDirection: 'row', alignItems: 'stretch', borderTopWidth: 1.5, borderTopColor: p.accent, width: '78%' }}>
            <View style={{ width: 22, height: 13, backgroundColor: team }} />
            <View style={{ width: 26, height: 13, backgroundColor: p.bg }} />
            <View style={{ width: 18, height: 13, backgroundColor: '#0B142E' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 2 }}>
            <View style={{ width: 12, height: 3, borderRadius: 1, backgroundColor: 'rgba(10,16,34,0.82)' }} />
            <View style={{ width: 12, height: 3, borderRadius: 1, backgroundColor: 'rgba(10,16,34,0.82)' }} />
          </View>
        </View>
      );
      break;
    case 'glassleague':
      art = (
        <View style={{ borderRadius: 6, backgroundColor: p.bg, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', padding: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: team, borderWidth: 1, borderColor: 'rgba(255,255,255,0.85)' }} />
            <View style={{ width: 18, height: 7, borderRadius: 1, backgroundColor: p.text, opacity: 0.9 }} />
            <View style={{ flex: 1 }} />
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: p.accent }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 3 }}>
            <View style={{ width: 14, height: 4, borderRadius: 2, backgroundColor: p.panel }} />
            <View style={{ width: 14, height: 4, borderRadius: 2, backgroundColor: p.panel }} />
          </View>
        </View>
      );
      break;
    case 'psl':
      art = (
        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: team, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' }} /></View>
            <View style={{ flex: 1, height: 10, backgroundColor: team, borderRadius: 2, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
              <View style={{ width: 10, height: 4, borderRadius: 1, backgroundColor: '#FFFFFF', opacity: 0.9 }} />
              <View style={{ width: 12, height: 5, borderRadius: 1, backgroundColor: '#FFFFFF', marginLeft: 'auto' }} />
            </View>
            <View style={{ width: 24, height: 10, backgroundColor: p.bg, borderRadius: 2, padding: 2, gap: 1.5 }}>
              <View style={{ height: 3, backgroundColor: p.panel }} />
              <View style={{ flexDirection: 'row', gap: 1.5 }}>
                <View style={{ width: 3.5, height: 3.5, borderRadius: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)' }} />
                <View style={{ width: 3.5, height: 3.5, borderRadius: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)' }} />
                <View style={{ width: 3.5, height: 3.5, borderRadius: 1, backgroundColor: p.wicket }} />
              </View>
            </View>
            <View style={{ width: 13, height: 13, borderRadius: 7, backgroundColor: p.bg, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' }} /></View>
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 1.5, marginHorizontal: 9 }}>
            <View style={{ flex: 1, height: 4.5, borderRadius: 2.5, backgroundColor: '#0A1230' }} />
            <View style={{ flex: 1, height: 4.5, borderRadius: 2.5, backgroundColor: '#0A1230' }} />
          </View>
        </View>
      );
      break;
    case 'proud':
      art = (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: team, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center', zIndex: 1 }}>
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: '#FFFFFF' }} />
          </View>
          <View style={{ flex: 1, height: 12, marginHorizontal: -3, backgroundColor: team, borderRadius: 2, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' }}>
            <View style={{ width: 22, height: 12, backgroundColor: '#FFFFFF' }} />
            <View style={{ flex: 1 }} />
            <View style={{ width: 14, height: 12, backgroundColor: p.bg }} />
            <View style={{ width: 18, height: 12, backgroundColor: p.panel }} />
          </View>
          <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: p.panel, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center', zIndex: 1 }}>
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: '#FFFFFF' }} />
          </View>
        </View>
      );
      break;
    case 'grand':
      art = (
        <View>
          <View style={{ height: 9, backgroundColor: p.bg, borderBottomWidth: 1.5, borderBottomColor: '#D10F25', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: team }} />
            <View style={{ width: 14, height: 4, borderRadius: 1, backgroundColor: p.text, opacity: 0.9 }} />
            <View style={{ flex: 1 }} />
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: p.accent }} />
          </View>
          <View style={{ height: 10, backgroundColor: p.panel, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
            <View style={{ width: 16, height: 6, borderRadius: 1, backgroundColor: p.text, opacity: 0.9 }} />
            <View style={{ flex: 1, height: 4, borderRadius: 1, backgroundColor: p.muted, opacity: 0.6 }} />
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.four }} />
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.wicket }} />
          </View>
        </View>
      );
      break;
    case 'depth3d':
      art = (
        <View>
          <View style={{ height: 15, borderRadius: 3, backgroundColor: p.bg, borderTopWidth: 2, borderTopColor: 'rgba(255,255,255,0.35)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
            <View style={{ width: 10, height: 8, borderRadius: 1.5, backgroundColor: p.panel, marginLeft: 9 }} />
            <View style={{ flex: 1, height: 5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.14)' }} />
            <View style={{ width: 12, height: 5, borderRadius: 1, backgroundColor: p.accent, marginRight: 9 }} />
          </View>
          <View style={{ position: 'absolute', left: 0, top: -2.5, width: 11, height: 11, borderRadius: 6, backgroundColor: team, borderWidth: 1, borderColor: 'rgba(255,255,255,0.8)' }} />
          <View style={{ position: 'absolute', right: 0, top: -2.5, width: 11, height: 11, borderRadius: 6, backgroundColor: p.accent, borderWidth: 1, borderColor: 'rgba(255,255,255,0.8)' }} />
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 2.5, marginLeft: 12 }}>
            <View style={{ width: 13, height: 4, borderRadius: 2, backgroundColor: '#0B1531' }} />
            <View style={{ width: 13, height: 4, borderRadius: 2, backgroundColor: '#0B1531' }} />
          </View>
        </View>
      );
      break;
    case 'glassstack':
      art = (
        <View>
          <View style={{ height: 4, marginHorizontal: 4, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: 'rgba(150,182,228,0.55)' }} />
          <View style={{ height: 13, borderRadius: 3, backgroundColor: p.bg, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', flexDirection: 'row', alignItems: 'center', paddingLeft: 15, paddingRight: 3, gap: 3 }}>
            <View style={{ flex: 1, height: 5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.30)' }} />
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: p.accent }} />
          </View>
          <View style={{ position: 'absolute', left: 0, top: 1, width: 13, height: 17, borderRadius: 3, backgroundColor: '#16233F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)', alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 6, height: 4, borderRadius: 1, backgroundColor: '#FFFFFF', opacity: 0.9 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 2 }}>
            <View style={{ width: 12, height: 3.5, borderRadius: 2, backgroundColor: p.panel }} />
            <View style={{ width: 12, height: 3.5, borderRadius: 2, backgroundColor: p.panel }} />
          </View>
        </View>
      );
      break;
    case 'metalshield':
      art = (
        <View>
          <View style={{ height: 14, borderRadius: 3, backgroundColor: p.bg, borderTopWidth: 2.5, borderTopColor: team, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
            <View style={{ width: 11, height: 8, borderRadius: 1.5, backgroundColor: p.panel, marginLeft: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' }} />
            <View style={{ flex: 1, height: 5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.25)' }} />
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.accent, marginRight: 8 }} />
          </View>
          <View style={{ position: 'absolute', left: 0, top: -2, width: 8, height: 16, borderRadius: 2, backgroundColor: team, borderWidth: 1.5, borderColor: '#98A1B3' }} />
          <View style={{ position: 'absolute', right: 0, top: -2, width: 8, height: 16, borderRadius: 2, backgroundColor: p.panel, borderWidth: 1.5, borderColor: '#98A1B3' }} />
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 2, marginLeft: 10 }}>
            <View style={{ width: 11, height: 3, borderRadius: 1, backgroundColor: 'rgba(10,14,24,0.85)' }} />
            <View style={{ width: 11, height: 3, borderRadius: 1, backgroundColor: 'rgba(10,14,24,0.85)' }} />
          </View>
        </View>
      );
      break;
    case 'neumorph':
      art = (
        <View>
          <View style={{ height: 15, borderRadius: 8, backgroundColor: p.bg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, borderTopWidth: 1, borderLeftWidth: 1, borderColor: 'rgba(255,255,255,0.95)' }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.bg, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: team }} />
            </View>
            <View style={{ flex: 1, height: 10, borderRadius: 5, marginLeft: 3, backgroundColor: p.panel, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 10, height: 4, borderRadius: 1, backgroundColor: team, opacity: 0.9 }} />
            </View>
            <View style={{ width: 8, height: 8, borderRadius: 4, marginLeft: 3, backgroundColor: p.bg, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 5.5, height: 5.5, borderRadius: 3, backgroundColor: shadeHex(team, -0.12) }} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 1.5, marginLeft: 6 }}>
            <View style={{ width: 13, height: 4.5, borderRadius: 3, backgroundColor: p.bg }} />
            <View style={{ width: 10, height: 4.5, borderRadius: 3, backgroundColor: p.bg }} />
          </View>
        </View>
      );
      break;
    case 'glassmorph':
      art = (
        <View>
          <View style={{ height: 15, borderRadius: 5, backgroundColor: 'rgba(70,100,150,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
            <View style={{ width: 16, height: 10, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.20)', alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 8, height: 3.5, borderRadius: 1, backgroundColor: '#FFFFFF', opacity: 0.95 }} />
            </View>
            <View style={{ flex: 1, height: 10, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.13)' }} />
            <View style={{ width: 12, height: 10, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.13)' }} />
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: team }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 1.5, marginLeft: 5 }}>
            <View style={{ width: 11, height: 3.5, borderRadius: 2, backgroundColor: 'rgba(70,100,150,0.55)' }} />
            <View style={{ width: 9, height: 3.5, borderRadius: 2, backgroundColor: 'rgba(70,100,150,0.55)' }} />
          </View>
        </View>
      );
      break;
    case 'skeuo':
      art = (
        <View>
          <View style={{ height: 15, borderRadius: 3, backgroundColor: p.bg, overflow: 'hidden' }}>
            <View style={{ height: 4, backgroundColor: '#9AA3B2', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2, gap: 2 }}>
              <View style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: '#6B7280' }} />
              <View style={{ width: 14, height: 1.5, backgroundColor: '#333A47', opacity: 0.7 }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, marginTop: 1.5, gap: 3 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#98A1B1', alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 5.5, height: 5.5, borderRadius: 3, backgroundColor: team }} />
              </View>
              <View style={{ width: 17, height: 7, borderRadius: 1.5, backgroundColor: p.accent, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 9, height: 3, borderRadius: 1, backgroundColor: '#2E1D14', opacity: 0.85 }} />
              </View>
              <View style={{ flex: 1 }} />
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#98A1B1', alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: shadeHex(team, -0.12) }} />
              </View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 2, marginTop: 1.5, marginLeft: 6 }}>
            <View style={{ width: 12, height: 4, borderRadius: 1, backgroundColor: p.panel }} />
            <View style={{ width: 10, height: 4, borderRadius: 1, backgroundColor: p.panel }} />
          </View>
        </View>
      );
      break;
    case 'brutal':
      art = (
        <View>
          <View style={{ flexDirection: 'row', gap: 2.5 }}>
            <View style={{ width: 11, height: 14, backgroundColor: team, borderWidth: 1.5, borderColor: '#0A0A0A' }} />
            <View style={{ width: 19, height: 14, backgroundColor: team, borderWidth: 1.5, borderColor: '#0A0A0A', alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 10, height: 4.5, backgroundColor: '#FFFFFF', opacity: 0.95 }} />
            </View>
            <View style={{ flex: 1, height: 14, backgroundColor: p.accent, borderWidth: 1.5, borderColor: '#0A0A0A' }} />
            <View style={{ width: 9, height: 14, backgroundColor: shadeHex(team, -0.12), borderWidth: 1.5, borderColor: '#0A0A0A' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 2.5, marginTop: 2.5 }}>
            <View style={{ flex: 1, height: 5, backgroundColor: '#FFFFFF', borderWidth: 1.2, borderColor: '#0A0A0A' }} />
            <View style={{ width: 16, height: 5, backgroundColor: '#0A0A0A', borderWidth: 1.2, borderColor: '#0A0A0A' }} />
          </View>
        </View>
      );
      break;
    case 'slim':
      art = (
        <View>
          <View style={{ height: 11, borderRadius: 6, backgroundColor: p.bg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, gap: 3 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, borderWidth: 1.2, borderColor: team }} />
            <View style={{ width: 13, height: 4, borderRadius: 1, backgroundColor: p.text, opacity: 0.9 }} />
            <View style={{ width: 1, height: 6, backgroundColor: 'rgba(22,24,29,0.15)' }} />
            <View style={{ width: 15, height: 3, borderRadius: 1, backgroundColor: p.muted, opacity: 0.75 }} />
            <View style={{ width: 1, height: 6, backgroundColor: 'rgba(22,24,29,0.15)' }} />
            <View style={{ width: 10, height: 3, borderRadius: 1, backgroundColor: p.muted, opacity: 0.75 }} />
            <View style={{ flex: 1 }} />
            <View style={{ width: 5, height: 5, borderRadius: 3, borderWidth: 1, borderColor: shadeHex(team, -0.12) }} />
          </View>
          <View style={{ marginTop: 2, marginLeft: 6, width: 20, height: 2, borderRadius: 1, backgroundColor: p.muted, opacity: 0.55 }} />
        </View>
      );
      break;
    case 'liquid':
      art = (
        <View style={{ backgroundColor: p.bg, borderRadius: 6, padding: 3, overflow: 'hidden', gap: 3 }}>
          <View pointerEvents="none" style={{ position: 'absolute', top: -8, left: 8, width: 20, height: 20, borderRadius: 10, backgroundColor: team, opacity: 0.35 }} />
          <View pointerEvents="none" style={{ position: 'absolute', bottom: -9, right: 12, width: 22, height: 22, borderRadius: 11, backgroundColor: '#FF71CE', opacity: 0.25 }} />
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.10)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.20)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.8)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.20)' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }} />
          </View>
        </View>
      );
      break;
    case 'organic':
      art = (
        <View style={{ backgroundColor: p.bg, borderRadius: 9, padding: 3, overflow: 'hidden', gap: 3 }}>
          <View pointerEvents="none" style={{ position: 'absolute', top: -9, left: 10, width: 22, height: 22, borderRadius: 11, backgroundColor: '#4A6B35', opacity: 0.5 }} />
          <View pointerEvents="none" style={{ position: 'absolute', bottom: -10, right: 14, width: 24, height: 24, borderRadius: 12, backgroundColor: '#E3B341', opacity: 0.14 }} />
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 6, backgroundColor: '#39512E', borderWidth: 1, borderColor: 'rgba(247,242,223,0.16)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 2, backgroundColor: '#F7F2DF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: '#39512E', borderWidth: 1, borderColor: 'rgba(247,242,223,0.14)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 2, backgroundColor: 'rgba(247,242,223,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 6, backgroundColor: '#39512E', borderWidth: 1, borderColor: 'rgba(247,242,223,0.14)' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 3, backgroundColor: '#39512E', borderWidth: 1, borderColor: 'rgba(247,242,223,0.12)' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: '#39512E', borderWidth: 1, borderColor: 'rgba(247,242,223,0.12)' }} />
          </View>
        </View>
      );
      break;
    case 'holographic':
      art = (
        <View style={{ backgroundColor: p.bg, borderRadius: 6, padding: 3, overflow: 'hidden', gap: 3 }}>
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, flexDirection: 'row' }}>
            {['#FF5C5C', '#FFB347', '#FFD21F', '#2EE6A8', '#4DE8FF', '#B76BFF', '#FF71CE'].map((c) => (
              <View key={c} style={{ flex: 1, backgroundColor: c }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 3, marginTop: 1 }}>
            <View style={{ width: 20, height: 12, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(125,249,255,0.6)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,113,206,0.55)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,210,31,0.5)' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(46,230,168,0.5)' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(183,107,255,0.55)' }} />
          </View>
        </View>
      );
      break;
    case 'metallic3d':
      art = (
        <View style={{ borderRadius: 5, padding: 3, gap: 3, overflow: 'hidden', backgroundColor: '#AEB7C4' }}>
          <View style={{ position: 'absolute', top: 2, left: 2, width: 4, height: 4, borderRadius: 2, backgroundColor: '#D9DFE8', borderWidth: 1, borderColor: '#565E69' }} />
          <View style={{ position: 'absolute', top: 2, right: 2, width: 4, height: 4, borderRadius: 2, backgroundColor: '#D9DFE8', borderWidth: 1, borderColor: '#565E69' }} />
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 3, backgroundColor: '#191D23', borderWidth: 1, borderColor: '#C9D2DE', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 3, backgroundColor: '#191D23', borderWidth: 1, borderColor: '#C9D2DE', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 3, backgroundColor: '#191D23', borderWidth: 1, borderColor: '#C9D2DE' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: '#191D23', borderWidth: 1, borderColor: '#C9D2DE' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: '#191D23', borderWidth: 1, borderColor: '#C9D2DE' }} />
          </View>
        </View>
      );
      break;
    case 'hud':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3, borderWidth: 1, borderColor: 'rgba(56,225,255,0.35)' }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, backgroundColor: 'rgba(11,33,54,0.9)', borderWidth: 1, borderColor: 'rgba(56,225,255,0.4)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#E8FBFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, backgroundColor: 'rgba(11,33,54,0.9)', borderWidth: 1, borderColor: 'rgba(56,225,255,0.4)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(232,251,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, backgroundColor: 'rgba(11,33,54,0.9)', borderWidth: 1, borderColor: 'rgba(56,225,255,0.4)' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 1.5, paddingHorizontal: 2 }}>
            {Array.from({ length: 12 }, (_, i) => (
              <View key={i} style={{ width: 3, height: 1.6, backgroundColor: i < 8 ? '#38E1FF' : 'rgba(56,225,255,0.25)' }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, backgroundColor: 'rgba(11,33,54,0.9)', borderWidth: 1, borderColor: 'rgba(56,225,255,0.3)' }} />
            <View style={{ flex: 1, height: 6, backgroundColor: 'rgba(11,33,54,0.9)', borderWidth: 1, borderColor: 'rgba(56,225,255,0.3)' }} />
          </View>
        </View>
      );
      break;
    case 'material':
      art = (
        <View style={{ backgroundColor: team, borderRadius: 6, padding: 3, gap: 3 }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 3, backgroundColor: '#FFFFFF', justifyContent: 'center', paddingHorizontal: 3, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: team }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 3, backgroundColor: '#FFFFFF', justifyContent: 'center', paddingHorizontal: 3, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(23,24,28,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 3, backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 }} />
          </View>
        </View>
      );
      break;
    case 'artdeco':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3, borderTopWidth: 2, borderBottomWidth: 2, borderColor: '#D4AF37' }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, backgroundColor: p.panel, borderWidth: 1, borderColor: '#D4AF37', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, backgroundColor: '#F5E9C8' }} />
            </View>
            <View style={{ flex: 1, height: 12, backgroundColor: p.panel, borderWidth: 1, borderColor: '#D4AF37', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, backgroundColor: 'rgba(245,233,200,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, backgroundColor: p.panel, borderWidth: 1, borderColor: '#D4AF37' }} />
          </View>
          <View style={{ alignItems: 'center' }}>
            <View style={{ width: 5, height: 5, backgroundColor: '#D4AF37', transform: [{ rotate: '45deg' }] }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, backgroundColor: p.panel, borderWidth: 1, borderColor: 'rgba(212,175,55,0.7)' }} />
            <View style={{ flex: 1, height: 6, backgroundColor: p.panel, borderWidth: 1, borderColor: 'rgba(212,175,55,0.7)' }} />
          </View>
        </View>
      );
      break;
    case 'vaporwave':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3 }}>
          <View style={{ flexDirection: 'row', height: 2 }}>
            <View style={{ flex: 1, backgroundColor: '#FF71CE' }} />
            <View style={{ flex: 1, backgroundColor: '#FFB86B' }} />
            <View style={{ flex: 1, backgroundColor: '#01CDFE' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 3, backgroundColor: 'rgba(43,16,85,0.9)', borderWidth: 1, borderColor: '#FF71CE', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 3, backgroundColor: 'rgba(43,16,85,0.9)', borderWidth: 1, borderColor: '#01CDFE', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 3, backgroundColor: 'rgba(43,16,85,0.9)', borderWidth: 1, borderColor: '#FF71CE' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: 'rgba(43,16,85,0.9)', borderWidth: 1, borderColor: 'rgba(255,113,206,0.7)' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: 'rgba(43,16,85,0.9)', borderWidth: 1, borderColor: 'rgba(1,205,254,0.7)' }} />
          </View>
        </View>
      );
      break;
    case 'synthwave':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3 }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 3, backgroundColor: 'rgba(27,11,56,0.92)', borderWidth: 1, borderColor: 'rgba(255,41,117,0.55)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 3, backgroundColor: 'rgba(27,11,56,0.92)', borderWidth: 1, borderColor: 'rgba(255,41,117,0.55)', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 3, backgroundColor: 'rgba(27,11,56,0.92)', borderWidth: 1, borderColor: 'rgba(255,41,117,0.55)' }} />
          </View>
          <View style={{ gap: 1.5, paddingHorizontal: 2 }}>
            <View style={{ height: 1, backgroundColor: 'rgba(255,41,117,0.5)' }} />
            <View style={{ height: 1, backgroundColor: 'rgba(255,41,117,0.35)' }} />
            <View style={{ height: 1, backgroundColor: 'rgba(255,41,117,0.2)' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: 'rgba(27,11,56,0.92)', borderWidth: 1, borderColor: 'rgba(255,41,117,0.4)' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: 'rgba(27,11,56,0.92)', borderWidth: 1, borderColor: 'rgba(255,41,117,0.4)' }} />
          </View>
        </View>
      );
      break;
    case 'neobrutal':
      art = (
        <View style={{ backgroundColor: p.bg, borderWidth: 2, borderColor: '#111111', padding: 4, gap: 4 }}>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <View style={{ width: 20, height: 12, backgroundColor: '#FFDC58', borderWidth: 1.5, borderColor: '#111111', justifyContent: 'center', paddingHorizontal: 3, shadowColor: '#111111', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 2, height: 2 }, elevation: 0 }}>
              <View style={{ width: 11, height: 4.5, backgroundColor: '#111111' }} />
            </View>
            <View style={{ flex: 1, height: 12, backgroundColor: '#7FDBFF', borderWidth: 1.5, borderColor: '#111111', justifyContent: 'center', paddingHorizontal: 3, shadowColor: '#111111', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 2, height: 2 }, elevation: 0 }}>
              <View style={{ width: 13, height: 4.5, backgroundColor: '#111111' }} />
            </View>
            <View style={{ width: 10, height: 12, backgroundColor: '#B1F1CC', borderWidth: 1.5, borderColor: '#111111', shadowColor: '#111111', shadowOpacity: 1, shadowRadius: 0, shadowOffset: { width: 2, height: 2 }, elevation: 0 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <View style={{ flex: 1.4, height: 6, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#111111' }} />
            <View style={{ flex: 1, height: 6, backgroundColor: '#FF90E8', borderWidth: 1.5, borderColor: '#111111' }} />
          </View>
        </View>
      );
      break;
    case 'glassneon':
      art = (
        <View style={{ backgroundColor: 'rgba(10,10,20,0.55)', padding: 3, gap: 3, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: '#00F5FF', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: '#FF00E5', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: '#FFD319' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(124,255,79,0.8)' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(191,0,255,0.8)' }} />
          </View>
        </View>
      );
      break;
    case 'editorial':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3, borderTopWidth: 2.5, borderBottomWidth: 2.5, borderColor: '#141310' }}>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#141310', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, backgroundColor: '#141310' }} />
            </View>
            <View style={{ flex: 1, height: 12, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#141310', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, backgroundColor: 'rgba(20,19,16,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#141310' }} />
          </View>
          <View style={{ height: 1, backgroundColor: '#141310' }} />
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: 'rgba(20,19,16,0.7)' }} />
            <View style={{ flex: 1, height: 6, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: 'rgba(20,19,16,0.7)' }} />
          </View>
        </View>
      );
      break;
    case 'retrobroadcast':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3 }}>
          <View>
            <View style={{ height: 2, backgroundColor: '#1447C8' }} />
            <View style={{ height: 2, backgroundColor: '#D7263D' }} />
            <View style={{ height: 2, backgroundColor: '#FFD23F' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 2, backgroundColor: '#1447C8', borderWidth: 1.5, borderColor: '#FFFFFF', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 2, backgroundColor: '#D7263D', borderWidth: 1.5, borderColor: '#FFFFFF', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 2, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#FFFFFF' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FFFFFF' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: '#FFD23F', borderWidth: 1, borderColor: '#FFFFFF' }} />
          </View>
        </View>
      );
      break;
    case 'modernbroadcast':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3 }}>
          <View style={{ flexDirection: 'row', height: 2 }}>
            <View style={{ flex: 1, backgroundColor: team }} />
            <View style={{ flex: 1, backgroundColor: '#FF4D2E' }} />
            <View style={{ flex: 1, backgroundColor: 'rgba(255,77,46,0.15)' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 2, backgroundColor: 'rgba(26,32,39,0.95)', borderBottomWidth: 2, borderBottomColor: team, justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 2, backgroundColor: 'rgba(26,32,39,0.95)', borderBottomWidth: 2, borderBottomColor: '#FF4D2E', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.85)' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 2, backgroundColor: 'rgba(26,32,39,0.95)', borderBottomWidth: 2, borderBottomColor: p.accent }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: 'rgba(26,32,39,0.95)', borderBottomWidth: 2, borderBottomColor: team }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: 'rgba(26,32,39,0.95)', borderBottomWidth: 2, borderBottomColor: p.accent }} />
          </View>
        </View>
      );
      break;
    case 'led':
      art = (
        <View style={{ backgroundColor: p.bg, padding: 3, gap: 3, borderWidth: 1, borderColor: '#22303A' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 }}>
            {Array.from({ length: 16 }, (_, i) => (
              <View key={i} style={{ width: 2, height: 2, borderRadius: 1, backgroundColor: i % 5 === 2 ? '#39FF6A' : 'rgba(255,255,255,0.18)' }} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ width: 20, height: 12, borderRadius: 2, backgroundColor: p.panel, borderWidth: 1, borderColor: '#22303A', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 11, height: 4.5, borderRadius: 1, backgroundColor: '#39FF6A' }} />
            </View>
            <View style={{ flex: 1, height: 12, borderRadius: 2, backgroundColor: p.panel, borderWidth: 1, borderColor: '#22303A', justifyContent: 'center', paddingHorizontal: 3 }}>
              <View style={{ width: 13, height: 4.5, borderRadius: 1, backgroundColor: '#FFB300' }} />
            </View>
            <View style={{ width: 10, height: 12, borderRadius: 2, backgroundColor: p.panel, borderWidth: 1, borderColor: '#22303A' }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2, backgroundColor: p.panel, borderWidth: 1, borderColor: '#22303A' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: p.panel, borderWidth: 1, borderColor: '#22303A' }} />
          </View>
        </View>
      );
      break;
    case 'arrow':
      art = (
        <View style={{ paddingVertical: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: 0, height: 0, borderTopWidth: 7, borderBottomWidth: 7, borderRightWidth: 6, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderRightColor: team }} />
            <View style={{ width: 13, height: 14, backgroundColor: team, justifyContent: 'center', alignItems: 'center' }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.9)' }} />
            </View>
            <View style={{ flex: 1, height: 14, backgroundColor: p.panel, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
              <View style={{ width: 12, height: 5, borderRadius: 1, backgroundColor: '#FFFFFF' }} />
              <View style={{ flex: 1, height: 4, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.55)' }} />
              <View style={{ width: 8, height: 4, borderRadius: 1, backgroundColor: '#E3B341' }} />
            </View>
            <View style={{ width: 13, height: 14, backgroundColor: p.accent, justifyContent: 'center', alignItems: 'center' }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.9)' }} />
            </View>
            <View style={{ width: 0, height: 0, borderTopWidth: 7, borderBottomWidth: 7, borderLeftWidth: 6, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderLeftColor: p.accent }} />
          </View>
          <View style={{ alignItems: 'center' }}>
            <View style={{ width: 34, height: 5, backgroundColor: '#0A0F16', borderWidth: 1, borderColor: '#E3B341', alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 16, height: 2, backgroundColor: '#E3B341' }} />
            </View>
          </View>
        </View>
      );
      break;
    case 'isometric':
      art = (
        <View style={{ paddingTop: 4, paddingRight: 5 }}>
          <View style={{ flexDirection: 'row', gap: 5 }}>
            {[{ c: team, w: 21 }, { c: '#4DE8C2', w: 15 }, { c: p.panel, w: 0 }].map((b, i) => (
              <View key={i} style={{ flex: b.w ? undefined : 1, width: b.w || undefined }}>
                <View style={{ height: 3.5, backgroundColor: shadeHex(b.c, 0.2), marginLeft: 3, marginRight: -2, transform: [{ skewX: '-45deg' }] }} />
                <View style={{ flexDirection: 'row' }}>
                  <View style={{ flex: 1, height: 10, backgroundColor: b.c }} />
                  <View style={{ width: 4, height: 10, backgroundColor: shadeHex(b.c, -0.22), transform: [{ skewY: '-45deg' }], marginTop: -2 }} />
                </View>
              </View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 5, marginTop: 7 }}>
            <View style={{ flex: 1.4, height: 6, backgroundColor: p.panel }} />
            <View style={{ flex: 1, height: 6, backgroundColor: p.panel }} />
          </View>
        </View>
      );
      break;
    case 'flat3d':
      art = (
        <View style={{ paddingRight: 4, paddingBottom: 4 }}>
          <View style={{ flexDirection: 'row', gap: 5 }}>
            <View>
              <View style={{ position: 'absolute', top: 3.5, left: 3.5, right: -3.5, bottom: -3.5, backgroundColor: shadeHex(team, -0.3), borderRadius: 4 }} />
              <View style={{ width: 21, height: 12, borderRadius: 4, backgroundColor: team, justifyContent: 'center', paddingHorizontal: 3 }}>
                <View style={{ width: 12, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.9)' }} />
              </View>
            </View>
            <View>
              <View style={{ position: 'absolute', top: 3.5, left: 3.5, right: -3.5, bottom: -3.5, backgroundColor: shadeHex('#FFD166', -0.3), borderRadius: 4 }} />
              <View style={{ width: 15, height: 12, borderRadius: 4, backgroundColor: '#FFD166', justifyContent: 'center', paddingHorizontal: 3 }}>
                <View style={{ width: 9, height: 4.5, borderRadius: 1, backgroundColor: 'rgba(36,26,0,0.85)' }} />
              </View>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ position: 'absolute', top: 3.5, left: 3.5, right: -3.5, bottom: -3.5, backgroundColor: shadeHex(p.panel, -0.3), borderRadius: 4 }} />
              <View style={{ height: 12, borderRadius: 4, backgroundColor: p.panel }} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 5, marginTop: 6 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 3, backgroundColor: p.panel }} />
            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: p.panel }} />
          </View>
        </View>
      );
      break;
    case 'memphis':
      art = (
        <View style={{ backgroundColor: p.bg, borderRadius: 5, padding: 3, overflow: 'hidden' }}>
          <View pointerEvents="none" style={{ position: 'absolute', top: 2, right: 8, width: 5, height: 5, borderRadius: 3, backgroundColor: '#2EC4B6' }} />
          <View pointerEvents="none" style={{ position: 'absolute', bottom: 2, left: 14, width: 4, height: 4, borderRadius: 2, backgroundColor: '#FFC53D' }} />
          <View style={{ flexDirection: 'row', gap: 3 }}>
            <View>
              <View style={{ position: 'absolute', top: 2, left: 2, right: -2, bottom: -2, backgroundColor: '#1D1D1B', borderRadius: 3.5 }} />
              <View style={{ width: 20, height: 12, borderRadius: 3.5, borderWidth: 1.5, borderColor: '#1D1D1B', backgroundColor: team }} />
            </View>
            <View>
              <View style={{ position: 'absolute', top: 2, left: 2, right: -2, bottom: -2, backgroundColor: '#1D1D1B', borderRadius: 3.5 }} />
              <View style={{ width: 15, height: 12, borderRadius: 3.5, borderWidth: 1.5, borderColor: '#1D1D1B', backgroundColor: '#FF5964' }} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ position: 'absolute', top: 2, left: 2, right: -2, bottom: -2, backgroundColor: '#1D1D1B', borderRadius: 3.5 }} />
              <View style={{ height: 12, borderRadius: 3.5, borderWidth: 1.5, borderColor: '#1D1D1B', backgroundColor: '#FFFFFF' }} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 3, marginTop: 4.5 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2.5, borderWidth: 1.2, borderColor: '#1D1D1B', backgroundColor: '#FFFFFF' }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2.5, borderWidth: 1.2, borderColor: '#1D1D1B', backgroundColor: '#FFFFFF' }} />
          </View>
        </View>
      );
      break;
    case 'bento':
      art = (
        <View style={{ backgroundColor: p.bg, borderRadius: 5, padding: 2.5, gap: 2.5 }}>
          <View style={{ flexDirection: 'row', gap: 2.5 }}>
            <View style={{ width: 9, height: 11, borderRadius: 3, backgroundColor: team }} />
            <View style={{ width: 17, height: 11, borderRadius: 3, backgroundColor: team }} />
            <View style={{ flex: 1, height: 11, borderRadius: 3, backgroundColor: p.panel }} />
            <View style={{ width: 8, height: 11, borderRadius: 3, backgroundColor: shadeHex(team, -0.12) }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 2.5 }}>
            <View style={{ flex: 1.4, height: 6, borderRadius: 2.5, backgroundColor: p.panel }} />
            <View style={{ flex: 1, height: 6, borderRadius: 2.5, backgroundColor: p.panel }} />
          </View>
        </View>
      );
      break;
    case 'y2k':
      art = (
        <View>
          <View style={{ height: 15, borderRadius: 4, backgroundColor: '#9AA7BD', padding: 1.5 }}>
            <View style={{ flex: 1, borderRadius: 3, backgroundColor: p.bg, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: team, borderWidth: 1, borderColor: '#E8EEF7' }} />
              <View style={{ width: 15, height: 8, borderRadius: 2, backgroundColor: p.panel }} />
              <View style={{ flex: 1, height: 4, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.3)' }} />
              <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.accent }} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', height: 1.8, borderRadius: 1, overflow: 'hidden', marginTop: 2 }}>
            {['#FF71CE', '#FFB86B', '#F9F871', '#6BF178', '#4DE8FF', '#B967FF'].map((c) => (
              <View key={c} style={{ flex: 1, backgroundColor: c }} />
            ))}
          </View>
        </View>
      );
      break;
    case 'maximal':
      art = (
        <View>
          <View style={{ flexDirection: 'row', height: 3, borderRadius: 1.5, overflow: 'hidden', marginBottom: 2 }}>
            {Array.from({ length: 12 }, (_, i) => (
              <View key={i} style={{ flex: 1, backgroundColor: i % 2 === 0 ? team : shadeHex(team, -0.3) }} />
            ))}
          </View>
          <View style={{ height: 13, borderRadius: 3, backgroundColor: p.panel, borderWidth: 1, borderColor: p.accent, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, gap: 3 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: team, borderWidth: 1, borderColor: p.accent }} />
            <View style={{ width: 15, height: 8, borderRadius: 2, backgroundColor: team }} />
            <View style={{ width: 12, height: 3, borderRadius: 1, backgroundColor: p.text, opacity: 0.85 }} />
            <View style={{ width: 8, height: 3, borderRadius: 1, backgroundColor: p.accent }} />
            <View style={{ flex: 1 }} />
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: shadeHex(team, -0.12) }} />
          </View>
          <View style={{ marginTop: 2, height: 4, borderRadius: 2, backgroundColor: '#1B0B30', borderWidth: 0.7, borderColor: p.accent }} />
        </View>
      );
      break;
    default:
      art = (
        <View style={{ height: 14, borderRadius: r, overflow: 'hidden', flexDirection: 'row', backgroundColor: p.bg }}>
          <View style={{ width: 14, backgroundColor: team }} />
          <View style={{ width: 16 }} />
          <View style={{ flex: 1, backgroundColor: p.panel }} />
          <View style={{ width: 18, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: p.accent }} />
          </View>
        </View>
      );
  }
  return (
    <View style={{ height: 56, backgroundColor: '#2F4A35', justifyContent: 'flex-end', padding: 8, paddingBottom: 7 }}>
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 26, backgroundColor: '#3E6B47' }} />
      {art}
    </View>
  );
}
