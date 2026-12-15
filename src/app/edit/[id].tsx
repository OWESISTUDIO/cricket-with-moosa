import { replay } from '@/engine/replay';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, View } from 'react-native';
import { feed } from '@/engine/feed';
import type { DismissalKind, Extra, MatchEvent } from '@/engine/types';
import { editEvent, setOvers, useMatch } from '@/store/matches';
import { claimBack, markBack } from '@/ui/backClaim';
import { useBackLayer } from '@/ui/useBackLayer';
import { OpenAbsorb } from '@/ui/Sheet';
import { useOpenClaim } from '@/ui/MatchCards';
import { Button, Card, Choice, Empty, Label, Screen } from '@/ui/kit';
import { Text } from '@/ui/Text';
import { radius, space, useColors } from '@/ui/tokens';

type BallEvent = Extract<MatchEvent, { type: 'ball' }>;
type ExtraChoice = 'none' | Extra;
type OutChoice = 'none' | DismissalKind;

/**
 * Fix a match while it is on: overs, players' names, and any ball already scored (change it or
 * remove it). Every change is checked against the rest of the match before it is kept.
 */
export default function EditMatch() {
  const c = useColors();
  const claimOpen = useOpenClaim(); // 34C: Players row double-push
  const { id } = useLocalSearchParams<{ id: string }>();
  const match = useMatch(id);
  const [overs, setOversText] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ index: number; ev: BallEvent; over: string; batter?: string } | null>(null);
  // Overs save claim: Back/Players/ball rows stayed live while it
  // ran, so its finishing note landed on a screen already left.
  const savingOversRef = useRef(false);
  useBackLayer(() => savingOversRef.current); // 49C: hardware back honours the same busy lock as in-screen Back
  const [savingOvers, setSavingOvers] = useState(false);

  const balls = useMemo(() => (match ? feed(match.setup, match.events, 'en').filter((it) => it.kind === 'ball').reverse() : []), [match]);
  // 43C: this screen can be reused for another match id. The overs
  // draft, note and open ball editor belonged to the old match —
  // and a plain ball event ({type:'ball',runs:1}) is identical
  // across matches, so 42C's same-ball check could pass on the new
  // match and Save/Delete rewrote its ball. Reset all three.
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setOversText(null);
    setNote(null);
    setEditing(null);
  }
  // 43C: a remote ball inserts at the TOP of this newest-first list
  // (and the note bar inserts above it), shifting every row down —
  // a tap aimed at one ball opened the editor for its neighbour.
  // Row taps inside 400 ms of the shift are that bounce.
  const rowsShiftedAt = useRef(0);
  useEffect(() => { rowsShiftedAt.current = Date.now(); }, [match?.events.length, note]);

  const goBack = () => { if (savingOversRef.current) return; if (!claimBack()) return; if (router.canGoBack()) router.back(); else router.replace('/'); };
  const header = (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space(5), marginBottom: space(2) }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} disabled={savingOvers} onPress={goBack} style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={24} color={c.text} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.4 }}>Edit match</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 15, marginBottom: space(5), marginLeft: 50 }}>Each change is checked against the whole match</Text>
    </>
  );
  if (!match) {
    return (
      <Screen>
        {header}
        <Empty emoji="🔎" title="Match not found" text="It may have been deleted." />
      </Screen>
    );
  }
  const shownOvers = overs ?? match.setup.overs;
  const names = new Map(match.setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const card = { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.lg, shadowOpacity: 0, elevation: 0 } as const;

  return (
    <Screen>
      {header}
      <View style={{ gap: space(3) }}>

      <Card style={{ ...card, gap: space(3) }}>
        <Text style={{ fontWeight: '800', fontSize: 17 }}>Overs</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(4) }}>
          <Pressable accessibilityLabel="Fewer" onPress={() => setOversText(Math.max(1, shownOvers - 1))} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface2 }}>
            <Ionicons name="remove" size={24} color={c.text} />
          </Pressable>
          <Text style={{ fontSize: 30, fontWeight: '900', minWidth: 60, textAlign: 'center' }}>{shownOvers}</Text>
          <Pressable accessibilityLabel="More" onPress={() => setOversText(Math.min(100, shownOvers + 1))} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface2 }}>
            <Ionicons name="add" size={24} color={c.text} />
          </Pressable>
          <View style={{ flex: 1 }} />
          {shownOvers !== match.setup.overs ? (
            <Button
              title="Save"
              disabled={savingOvers}
              onPress={async () => {
                if (savingOversRef.current) return;
                savingOversRef.current = true;
                setSavingOvers(true);
                const saving = shownOvers;
                try {
                  const why = await setOvers(match.setup.id, saving);
                  setNote(why ?? `Overs are now ${String(saving)}.`);
                  // Tapping +/- while the save ran must not be wiped by
                  // the finishing save clearing the field.
                  if (!why) setOversText((cur) => (cur === saving ? null : cur));
                } finally {
                  savingOversRef.current = false;
                  setSavingOvers(false);
                }
              }}
            />
          ) : null}
        </View>
      </Card>

      <Card style={card}>
        <Pressable accessibilityRole="button" accessibilityLabel="Players" onPress={() => { if (claimOpen()) router.push({ pathname: '/players/[id]', params: { id: match.setup.id } }); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Ionicons name="people" size={22} color={c.primary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', fontSize: 17 }}>Players</Text>
            <Text style={{ color: c.muted, fontSize: 13 }}>Fix a name or add a player</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={c.muted} />
        </Pressable>
      </Card>

      {note ? (
        <View style={{ backgroundColor: c.primarySoft, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ color: c.primary, fontWeight: '600' }}>{note}</Text>
        </View>
      ) : null}

      <Text style={{ fontWeight: '800', fontSize: 17 }}>Balls (newest first): tap to change</Text>
      {balls.length === 0 ? <Text style={{ color: c.muted }}>No balls yet.</Text> : null}
      <View style={{ gap: 8 }}>
        {balls.map((b) => {
          const index = Number(b.id.split('-')[1]) - 1;
          const ev = match.events[index];
          if (!ev || ev.type !== 'ball') return null;
          return (
            <Pressable accessibilityRole="button" accessibilityLabel={`Edit ball ${b.over}`} key={b.id} onPress={() => { if (Date.now() - rowsShiftedAt.current < 400) return; setEditing({ index, ev, over: b.over, ...(b.mark.batter ? { batter: b.mark.batter } : {}) }); }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.md, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, opacity: pressed ? 0.7 : 1 })}>
              <Text style={{ fontWeight: '800', width: 44, color: c.muted }}>{b.over}</Text>
              <View style={{ minWidth: 40, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: b.mark.kind === 'wicket' ? c.danger : b.mark.kind === 'six' || b.mark.kind === 'four' ? c.primary : c.surface2, alignItems: 'center' }}>
                <Text style={{ fontWeight: '800', color: b.mark.kind === 'wicket' || b.mark.kind === 'six' || b.mark.kind === 'four' ? '#FFF' : c.text }}>{b.mark.label}</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 13 }} numberOfLines={1}>
                {names.get(b.mark.batter ?? '') ?? ''} · {b.score}
              </Text>
              <Ionicons name="create-outline" size={20} color={c.muted} />
            </Pressable>
          );
        })}
      </View>
      </View>

      {editing ? (
        <BallEditor
          key={`${match.setup.id}-${editing.index}`}
          over={editing.over}
          ends={(() => {
            const at = replay(match.setup,match.events.slice(0,editing.index)).current;
            return [at.striker,at.nonStriker].filter((id):id is string=>!!id).map(id=>({value:id,label:names.get(id)??id}));
          })()}
          ev={editing.ev}
          onClose={() => setEditing(null)}
          onSave={async (next) => {
            // 42C: the editor holds an index, not the ball. A remote
            // undo/edit while it sat open slid a different ball into
            // that index, and Save/Delete then rewrote THAT ball with
            // this sheet's choices. Refuse visibly, choices kept, when
            // the ball at the index is no longer the one opened.
            // 43C: the batter is derived from earlier balls, so an
            // earlier-ball edit can change who faced this one while
            // its own event stays identical — a wicket save then
            // put the old batter out.
            const nowBatter = balls.find((b) => Number(b.id.split('-')[1]) - 1 === editing.index)?.mark.batter;
            if (JSON.stringify(match.events[editing.index]) !== JSON.stringify(editing.ev) || nowBatter !== editing.batter) {
              return 'This ball changed on another phone — close and open it again.';
            }
            const fixed = next && next.wicket && !next.wicket.out ? { ...next, wicket: { ...next.wicket, out: editing.batter ?? '' } } : next;
            const why = await editEvent(match.setup.id, editing.index, fixed);
            if (why) return why;
            setNote(next ? `Ball ${editing.over} changed.` : `Ball ${editing.over} deleted.`);
            setEditing(null);
            return null;
          }}
        />
      ) : null}
    </Screen>
  );
}

function BallEditor({ ends, over, ev, onClose, onSave }: { ends:{value:string;label:string}[]; over: string; ev: BallEvent; onClose: () => void; onSave: (next: BallEvent | null) => Promise<string | null> }) {
  const c = useColors();
  const [dismissed,setDismissed]=useState(ev.wicket?.out ?? ends[0]?.value ?? '');
  const [from,setFrom]=useState<NonNullable<BallEvent['noBallRunsFrom']>>(ev.noBallRunsFrom??'bat');
  const [boundaryChoice,setBoundaryChoice]=useState<boolean|null>(null);
  const [runs, setRuns] = useState(ev.runs);
  const [extra, setExtra] = useState<ExtraChoice>(ev.extra ?? 'none');
  const [out, setOut] = useState<OutChoice>((ev.wicket?.kind as OutChoice | undefined) ?? 'none');
  const [why, setWhy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Save and Delete are separate Buttons, each guarding only itself:
  // Save-then-Delete fast deleted the just-saved ball, Delete-then-Save
  // edited whatever ball slid into this index. Cancel mid-save closed
  // the editor, and the finishing save then closed the NEXT ball's
  // editor via setEditing(null). One shared claim for all three.
  const savingRef = useRef(false);
  const run = async (next: BallEvent | null) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if(!next){
        const accepted=await new Promise<boolean>(resolve=>Alert.alert('Delete ball '+over+'?', 'This will recalculate the score.',[
          {text:'Cancel',style:'cancel',onPress:()=>resolve(false)},
          {text:'Delete',style:'destructive',onPress:()=>resolve(true)}
        ],{cancelable:true,onDismiss:()=>resolve(false)}));
        if(!accepted)return;
      }
      setWhy(await onSave(next));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const build = (): BallEvent => {
    const next: BallEvent = { type: 'ball', runs };
    if (extra !== 'none') next.extra = extra;
    if (extra === 'noball' && (from !== 'bat' || ev.noBallRunsFrom)) next.noBallRunsFrom = from;
    // 45C: rebuilding the ball from the three choices dropped what
    // they do not show. The measured speed vanished on ANY edit, and
    // boundary was forced on every 4/6: a 6 byes (or 6 off a no-ball
    // bye) reopened and Saved unchanged was refused by the engine as
    // an impossible boundary, and an all-run four silently became a
    // boundary four in the stats. Same runs/extra as recorded keeps
    // the recorded boundary flag; a changed score marks a boundary
    // only in the combinations the engine accepts (the pad's rule).
    const sameScore = runs === ev.runs && extra === (ev.extra ?? 'none');
    const boundary = sameScore
      ? !!ev.boundary
      : extra !== 'wide' && (runs === 4 || (runs === 6 && (extra === 'none' || (extra === 'noball' && from === 'bat'))));
    if ((boundaryChoice ?? boundary) && extra!=='wide' && (runs===4 || (runs===6 && (extra==='none'||(extra==='noball'&&from==='bat'))))) next.boundary=true;
    if (ev.speedKmh != null) next.speedKmh = ev.speedKmh;
    // 46C: a kind change must not carry the recorded end into a
    // striker-only dismissal — a non-striker run out re-picked as
    // bowled kept the non-striker out and the engine refused every
    // Save ('Only the striker can be out this way'), with no end
    // picker to fix it. '' lets the host fill the striker; an
    // either-end kind (run out / obstructing / retired) keeps the
    // recorded end, as does the unchanged kind.
    const eitherEnd = out === 'runout' || out === 'obstructing' || out === 'retired';
    const keepOut = ev.wicket && (ev.wicket.kind === out || eitherEnd) ? ev.wicket.out : '';
    if (out !== 'none') next.wicket = { kind: out, out: eitherEnd ? dismissed : keepOut, ...(ev.wicket?.fielder && ev.wicket.kind === out ? { fielder: ev.wicket.fielder } : {}) };
    return next;
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!savingRef.current) { markBack(); onClose(); } }}>
      <View style={{ flex: 1, backgroundColor: 'rgba(10,10,12,0.5)', justifyContent: 'flex-end' }}>
        <Pressable style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} onPress={() => { if (!savingRef.current) { markBack(); onClose(); } }} accessibilityLabel="Close" />
        <View style={{ backgroundColor: c.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '88%' }}>
          <ScrollView contentContainerStyle={{ padding: space(5), gap: space(3), paddingBottom: space(10) }}>
            <Text style={{ fontWeight: '800', fontSize: 20 }}>Change ball {over}</Text>
            <Label>Runs</Label>
            <Choice disabled={saving} value={runs} onChange={setRuns} options={[...new Set([0, 1, 2, 3, 4, 5, 6, ev.runs])].sort((a, b) => a - b).map((n) => ({ value: n, label: String(n) }))} />
            <Label>Extra</Label>
            <Choice<ExtraChoice>
              disabled={saving}
              value={extra}
              onChange={setExtra}
              options={[
                { value: 'none', label: 'None' },
                { value: 'wide', label: 'Wide' },
                { value: 'noball', label: 'No-ball' },
                { value: 'bye', label: 'Bye' },
                { value: 'legbye', label: 'Leg-bye' },
              ]}
            />
            <Label>Out</Label>
            <Choice<OutChoice>
              disabled={saving}
              value={out}
              onChange={setOut}
              options={[
                { value: 'none', label: 'Not out' },
                { value: 'bowled', label: 'Bowled' },
                { value: 'caught', label: 'Catch' },
                { value: 'lbw', label: 'LBW' },
                { value: 'runout', label: 'Run out' },
                { value: 'stumped', label: 'Stumped' },
                { value: 'hitwicket', label: 'Hit wicket' },
                { value: 'retired', label: 'Retired out' },
                // 46C: 45C added hit-wicket/retired; obstructing /
                // handled (imported or remote-scored balls) still had
                // no option showing their dismissal selected.
                { value: 'obstructing', label: 'Obstructing' },
                { value: 'handled', label: 'Handled ball' },
              ]}
            />
            {why ? <Text style={{ color: c.danger, fontWeight: '600' }}>{why}</Text> : null}
            {extra==='noball'? <Choice value={from} onChange={setFrom} options={[{value:'bat',label:'Bat'},{value:'bye',label:'Bye'},{value:'legbye',label:'Leg bye'}]}/> : null}
            {extra!=='wide'&&(runs===4||(runs===6&&(extra==='none'||(extra==='noball'&&from==='bat'))))?<Choice value={build().boundary?1:0} onChange={v=>setBoundaryChoice(v===1)} options={[{value:1,label:'Boundary'},{value:0,label:'All run'}]}/> : null}
            {['runout','retired','obstructing'].includes(out)?<><Label>Player out</Label><Choice value={dismissed} onChange={setDismissed} options={ends}/></>:null}
            <Button title="Save" disabled={saving} onPress={() => run(build())} />
            <Button title="Delete this ball" tone="secondary" disabled={saving} onPress={() => run(null)} />
            <Button title="Cancel" tone="secondary" disabled={saving} onPress={() => { markBack(); onClose(); }} />
          </ScrollView>
        </View>
        {/* Mounts already open (36C): the ball row's double tap must not land on Delete this ball. */}
        <OpenAbsorb open />
      </View>
    </Modal>
  );
}
