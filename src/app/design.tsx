import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { DesignPicker } from '@/design/DesignPicker';
import { FALLBACK_DESIGN_ID, loadDefaultDesign, saveDefaultDesign } from '@/design/defaultDesign';
import { TEAM_COLOURS } from '@/design/themes';
import { useTeams } from '@/team/teams';
import { claimBack } from '@/ui/backClaim';
import { Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { space, useColors } from '@/ui/tokens';

/**
 * Scoreboard design — the picker screen, restored. It used to be a step in the old
 * six-step match wizard; when the wizard became three steps the step went and no
 * screen offered the designs at all (every new match silently got the first one).
 * Now it is its own screen (from Settings → Scoreboard design): the big live
 * preview, the colour themes, and every style as a real drawn thumbnail, the
 * current choice ticked. The choice is the app's standing design — new matches
 * are created with it.
 */
export default function DesignScreen() {
  const c = useColors();
  const savedTeams = useTeams();
  const [designId, setDesignId] = useState<string | null>(null);

  // Load the standing choice once; the picker never renders with an empty id.
  useEffect(() => {
    void loadDefaultDesign().then((v) => setDesignId(v ?? FALLBACK_DESIGN_ID));
  }, []);

  const [status,setStatus]=useState('');
  const change = async (id: string) => {
    if(status==='Saving…')return;
    setStatus('Saving…');
    try{await saveDefaultDesign(id);setDesignId(id);setStatus('Saved');}catch{setStatus('Save failed · tap a style to retry');}
  };

  const goBack = () => { if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  // The preview plays a sample match: the first two saved teams when there are
  // any, so the designs are judged on his own teams, else two sample sides.
  const names: [string, string] = [savedTeams[0]?.name ?? 'Royal XI', savedTeams[1]?.name ?? 'Kings CC'];
  const shorts: [string, string] = [savedTeams[0]?.name ? shortOf(savedTeams[0].name) : 'RXI', savedTeams[1]?.name ? shortOf(savedTeams[1].name) : 'KCC'];
  const colours: [string, string] = [savedTeams[0]?.colour ?? TEAM_COLOURS[0] ?? '#D62828', savedTeams[1]?.colour ?? TEAM_COLOURS[4] ?? '#118AB2'];

  return (
    <Screen scroll={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(4) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Scoreboard design</Text>
          <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>New matches start with the design picked here.</Text>
        </View>
      </View>
      {status?<Text style={{color:c.text}}>{status}</Text>:null}
      {designId ? (
        <DesignPicker designId={designId} onChange={change} names={names} shorts={shorts} colours={colours} />
      ) : (
        <Text style={{color:c.muted}}>Loading designs…</Text>
      )}
    </Screen>
  );
}

/** "Lahore Qalandars" → "LQ"; one word → first three letters (the wizard's rule). */
function shortOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return words.slice(0, 3).map((w) => w[0]?.toUpperCase() ?? '').join('');
  return (words[0] ?? 'T').slice(0, 3).toUpperCase();
}
