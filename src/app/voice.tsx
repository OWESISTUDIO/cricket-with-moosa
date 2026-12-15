import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { useRef, useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import { CLIP_KINDS, type ClipKind } from '@/engine/voice';
import { playClip, RecordButton } from '@/scoring/RecordButton';
import { addLine, backupText, removeLine, restoreFrom, useClips } from '@/store/voiceClips';
import { claimBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { Button, Card, Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

/** What each kind is, and a line to say with energy — the commentator can say anything. */
const KINDS: Record<ClipKind, { title: string; say: string }> = {
  six: { title: 'Six', say: 'SIX!' },
  four: { title: 'Four', say: 'FOUR!' },
  bowled: { title: 'Bowled', say: 'BOWLED!' },
  caught: { title: 'Caught', say: 'CAUGHT!' },
  runout: { title: 'Run out', say: 'RUN OUT!' },
  lbw: { title: 'LBW', say: 'L B W!' },
  stumped: { title: 'Stumped', say: 'STUMPED! Keeper ne kamaal kar diya!' },
  out: { title: 'Out (other)', say: 'OUT!' },
  noball: { title: 'No-ball', say: 'No-ball! Agli gend free hit!' },
  fifty: { title: 'Fifty', say: 'FIFTY! Shandaar half century!' },
  hundred: { title: 'Hundred', say: 'HUNDRED!' },
  partnership: { title: 'Partnership', say: 'FIFTY PARTNERSHIP!' },
  innings: { title: 'Innings over', say: 'INNINGS OVER!' },
  result: { title: 'Result', say: 'MATCH OVER!' },
};

/**
 * The commentator's own voice: record lines for each kind of moment (several per kind play in
 * turn). Players record their names on the Players screen of a match; the app says the name first.
 */
export default function VoiceStudio() {
  const c = useColors();
  const clips = useClips();
  const backupBusyRef = useRef(false);
  useBackLayer(() => backupBusyRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  // 41C: instant-delete double tap — deleting a clip slides the next
  // clip's trash into the same spot, so the second tap deleted a
  // second clip the user never aimed at. One shared 400 ms stamp.
  const lastDeleteAt = useRef(0);
  const [backupBusy, setBackupBusy] = useState(false);
  const goBack = () => { if (backupBusyRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  const total = CLIP_KINDS.reduce((n, k) => n + (clips.lines[k]?.length ?? 0), 0);
  const [note, setNote] = useState<string | null>(null);

  // Share/Restore cross-tap guard: the Buttons' own guard is defeated
  // by the void wrapper, and they are separate Buttons anyway — two
  // pickers, or the same voice backup restored twice (duplicate clips).
  const doBackup = async () => {
    if (backupBusyRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    setNote(null);
    try {
      const text = await backupText();
      if (Platform.OS === 'web') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        setTimeout(() => URL.revokeObjectURL(a.href), 1000); // 51C: blob URL leaked per download
        a.download = 'cricket-voice-clips.json';
        a.click();
        setNote('Backup file downloaded.');
        return;
      }
      const FS = await import('expo-file-system/legacy');
      const uri = `${FS.cacheDirectory ?? ''}cricket-aawaz-clips.json`;
      await FS.writeAsStringAsync(uri, text);
      await Sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: 'Voice clips backup' });
    } catch {
      setNote('Could not make the backup. Try again.');
    } finally {
      backupBusyRef.current = false;
      setBackupBusy(false);
    }
  };

  const doRestore = async () => {
    if (backupBusyRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    setNote(null);
    try {
      const pick = await DocumentPicker.getDocumentAsync({ type: ['application/json', '*/*'], copyToCacheDirectory: true });
      const file = pick.canceled ? null : pick.assets[0];
      if (!file) return;
      const text = Platform.OS === 'web' ? await (await fetch(file.uri)).text() : await (await import('expo-file-system/legacy')).readAsStringAsync(file.uri);
      const n = await restoreFrom(text);
      setNote(n === null ? 'This is not a voice clips backup.' : `${String(n)} clips added.`);
    } catch {
      setNote('Could not open the backup.');
    } finally {
      backupBusyRef.current = false;
      setBackupBusy(false);
    }
  };
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={backupBusy} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Commentary clips</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(5), marginLeft: 50 }}>{`${String(total)} clips · several per moment play in turn`}</Text>
      <View style={{ gap: space(4) }}>
      <Card style={{ backgroundColor: c.accentSoft, borderColor: c.accentSoft, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0 }}>
        <Text style={{ color: c.accent, fontWeight: '700' }}>How:</Text>
        <Text style={{ color: c.text, fontSize: 13, marginTop: 4, lineHeight: 19 }}>
          Tap the mic, say it with energy, then tap Stop. Players record their own names (match → … → Players). Where there is no clip, the phone voice speaks.
        </Text>
      </Card>
      <View style={{ flexDirection: 'row', gap: space(3) }}>
        <View style={{ flex: 1 }}>
          <Button title="Share backup" tone="secondary" icon={<Ionicons name="share-outline" size={18} color={c.text} />} onPress={() => void doBackup()} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Restore backup" tone="secondary" icon={<Ionicons name="download-outline" size={18} color={c.text} />} onPress={() => void doRestore()} />
        </View>
      </View>
      {note ? <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text> : null}
      <View style={{ gap: space(3) }}>
        {CLIP_KINDS.map((k) => {
          const list = clips.lines[k] ?? [];
          return (
            <Card key={k} style={{ backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0, gap: space(2) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontWeight: '800', fontSize: 16, flex: 1 }}>{KINDS[k].title}</Text>
                <RecordButton small label={list.length ? 'More' : 'Record'} onDone={(uri) => addLine(k, uri)} />
              </View>
              <Text style={{ color: c.muted, fontSize: 13, fontStyle: 'italic' }}>&ldquo;{KINDS[k].say}&rdquo;</Text>
              {list.map((uri, i) => (
                <View key={uri} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface2, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Pressable accessibilityLabel={"Play "+KINDS[k].title+" clip "+(i+1)} onPress={() => void playClip(uri)} hitSlop={6}>
                    <Ionicons name="play-circle" size={26} color={c.primary} />
                  </Pressable>
                  <Text style={{ flex: 1, fontWeight: '600' }}>Clip {i + 1}</Text>
                  <Pressable accessibilityLabel={"Delete "+KINDS[k].title+" clip "+(i+1)} onPress={() => { if (Date.now() - lastDeleteAt.current < 400) return; lastDeleteAt.current = Date.now(); Alert.alert('Delete '+KINDS[k].title+' clip '+(i+1)+'?', 'This cannot be undone.', [{text:'Cancel'},{text:'Delete',style:'destructive',onPress:()=>removeLine(k,uri)}]); }} hitSlop={6}>
                    <Ionicons name="trash-outline" size={20} color={c.muted} />
                  </Pressable>
                </View>
              ))}
            </Card>
          );
        })}
      </View>
      </View>
    </Screen>
  );
}
