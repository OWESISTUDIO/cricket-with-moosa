import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { graphicSlotsFor } from '@/camera/graphicSlots';
import { ReplayBallPicker } from '@/camera/ReplayBallPicker';
import { stateOf, type StoredMatch } from '@/store/matches';
import { Text, TextInput } from '@/ui/Text';
import { Toggle } from '@/ui/SettingsKit';
import { useColors } from '@/ui/tokens';
import { markBack } from '@/ui/backClaim';
import type { useHelper } from './useHelper';
import type { CameraAdCatalog, CameraControl } from './protocol';
import { applied } from './displayState';
import { GraphicTile } from './BroadcastControls';

const tools = { Ads: 'megaphone-outline', Camera: 'camera-outline', Settings: 'settings-outline' } as const;
type Tool = keyof typeof tools;
const navy = '#0A1F44';
type Helper = ReturnType<typeof useHelper>;

function Action({ label, run, active, stop }: { label: string; run: () => void; active?: boolean; stop?: boolean }) {
  return <Pressable accessibilityRole="button" onPress={run} style={({pressed}) => ({
    flexGrow: 1, minHeight: 42, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 16,
    backgroundColor: stop ? '#FFE7EB' : active ? navy : '#EEF2F8', opacity: pressed ? .65 : 1,
  })}><Text style={{ textAlign:'center', color:stop?'#AB1026':active?'white':navy, fontSize:13,fontWeight:'800' }}>{label}</Text></Pressable>;
}

export function RemoteDesk({ helper, match, openSecond }: { helper: Helper; match: StoredMatch; openSecond?: () => void }) {
  const c = useColors();
  const { loadCameraCatalog, ownerHeard, controlCamera } = helper;
  const [sheet, show] = useState<Tool|null>(null);
  const [logo, setLogo] = useState(false);
  const [selection, select] = useState<string|null>(null);
  const [draft, edit] = useState<string|null>(null);
  const [report, setReport] = useState<CameraAdCatalog|null>(null);
  const [waiting, setWaiting] = useState(false);
  const [ballPickerOpen, setBallPickerOpen] = useState(false);
  const [note, notify] = useState('');
  const pending = useRef(new Map<string, {request:CameraControl; until:number}>());
  const refresh = useRef<() => void>(() => {});
  const generation = useRef(0);
  // One outstanding catalog request. Force another read if a tap landed mid-query.
  useEffect(() => {
    const epoch = ++generation.current;
    let busy = false, again = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (epoch !== generation.current) return;
      if (busy) { again = true; return; }
      clearTimeout(timer);
      busy = true;
      const snapshot = await loadCameraCatalog().catch(() => null);
      if (epoch !== generation.current) return;
      busy = false;
      setReport(snapshot);
      for (const [key,item] of pending.current) {
        if (snapshot && applied(snapshot,item.request)) pending.current.delete(key);
        else if (Date.now() >= item.until) {
          pending.current.delete(key);
          notify('Camera did not confirm. Check the preview and retry.');
        }
      }
      setWaiting(pending.current.size > 0);
      timer = setTimeout(read, again ? 100 : pending.current.size ? 900 : 4000);
      again = false;
    };
    refresh.current = () => void read();
    timer = setTimeout(read, 300);
    return () => { generation.current = epoch + 1; clearTimeout(timer); };
  }, [loadCameraCatalog]);
  useEffect(() => { if (ownerHeard) refresh.current(); }, [ownerHeard]);
  const cam = report;
  const send = async (request:CameraControl) => {
    if (request.graphic && (cam?.active || cam?.breakSlate || replay)) { notify('Stop the ad, break or replay first.'); return; }
    const key = request.replayAt || request.replayStopAt ? 'replay' : Object.keys(request)[0];
    const last = pending.current.get(key);
    if (last && JSON.stringify(last.request) === JSON.stringify(request)) return;
    if (request.replayAt && last?.request.replayAt) { notify('Replay pehle hi bheja ja raha hai — ek lamha ruken.'); return; }
    const epoch = generation.current;
    const item = {request, until:Date.now()+12000};
    pending.current.set(key,item);
    setWaiting(true);
    notify('');
    const problem = await controlCamera(request).catch(() => 'Control failed. Tap again.');
    if (epoch !== generation.current) return;
    if (problem && pending.current.get(key) === item) {
      pending.current.delete(key);
      setWaiting(pending.current.size > 0);
      notify(problem);
    }
    refresh.current();
  };
  // Fixed slots (FAISAL, 2026-12-18): same buttons, same places after
  // every ball/wicket/over on the joining scorer's phone and web —
  // unavailable graphics stay dimmed in place, never vanish.
  // Points table (issue 22): availability is the camera's catalog truth,
  // falling back to the match's tournament link for an older camera.
  const tableAvailable = cam?.pointsTable ?? !!match.tournament;
  const graphics = graphicSlotsFor(stateOf(match), { tableAvailable });
  const active = cam?.ads.find(a=>a.id===cam.active);
  const chosen = cam?.ads.find(a=>a.id===selection);
  const replay = cam?.replayFeedback==='playing'||cam?.replayFeedback==='preparing';
  const ticker = cam?.ticker ?? {on:false,text:'Welcome to the match',pos:'bottom' as const};
  const text = (draft ?? ticker.text).trim();
  const corner = cam?.sponsorBug?.corner ?? 'tr';
  const stopAd = () => void send({adPick:{id:null,at:Date.now()}});
  const row = {flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:6} as const;
  // Keep the top layer removable even on shorter screens, outside the tools sheet.
  const dismiss = replay ? 'Stop replay' : cam?.active ? 'Stop ad'
    : cam?.breakSlate ? 'End break' : cam?.graphic ? 'Hide graphic' : null;
  const hideCurrent = () => {
    if (replay) void send({ replayStopAt: Date.now() });
    else if (cam?.active) stopAd();
    else if (cam?.breakSlate) void send({ breakSlate: false });
    else if (cam?.graphic) void send({ graphic: null });
  };
  const status = <View style={{...row,minHeight:42}}>
    <Text accessibilityLiveRegion="polite" style={{flex:1,fontSize:12,fontWeight:'700',color:cam?'#16754B':'#955700'}}>
      {waiting ? 'Checking camera…' : cam ? 'Main camera linked' : 'Main camera unconfirmed'}{!waiting && cam?.replayFeedback ? '  ·  Replay '+cam.replayFeedback : ''}
    </Text>
    {dismiss && !sheet ? <Action stop label={dismiss} run={hideCurrent}/> : null}

    <Pressable accessibilityLabel="Refresh camera"  accessibilityRole="button" hitSlop={6} onPress={()=>refresh.current()}>
      <Ionicons name="refresh" size={20} color={navy}/>
    </Pressable>
  </View>;
  const message = note ? <Pressable onPress={()=>notify('')}><Text accessibilityLiveRegion="polite" style={{color:c.primary,fontWeight:'700',fontSize:12}}>{note}  ×</Text></Pressable> : null;
  const stop = <View style={row}>
    {cam?.sponsorBug?.id ? <Action stop label="Hide logo" run={()=>void send({sponsorBug:{id:null,corner}})}/> : null}
    {ticker.on ? <Action stop label="Hide ticker" run={()=>void send({ticker:{...ticker,on:false}})}/> : null}
  </View>;
  return <View style={{gap:6}}>
    <View style={{backgroundColor:'white',padding:8,borderRadius:18,gap:4}}>
      {status}
      <View style={{...row,alignItems:'stretch'}}>
        {graphics.map(g=><GraphicTile dense key={g.slot} disabled={!g.available} active={g.id===cam?.graphic} label={g.id==='card'?'Scorecard':g.label==='Batsman profile'?'Profile':g.label}
          onPress={()=>void send({graphic:g.id===cam?.graphic?null:g.id})}
          onLongPress={()=>void send({graphic:g.id,graphicSeconds: 10})}/>)}
        <GraphicTile dense label="Break" active={!!cam?.breakSlate} onPress={()=>void send({breakSlate:!cam?.breakSlate})}/>
        <GraphicTile dense label="Replay" active={replay} onPress={()=>void send({replayAt:Date.now()})}/>
        <GraphicTile dense label="Hide replay" active={false} onPress={()=>void send({replayStopAt:Date.now()})}/>
        <GraphicTile dense label="Replay ball" active={ballPickerOpen} onPress={()=>setBallPickerOpen((v)=>!v)}/>
      </View>
      <Text style={{color:c.muted,fontSize:11}}>Tap to show, tap again to hide. Hold a graphic to show it for 10 seconds. Replay ball se purani ball ka replay chunen.</Text>
      {ballPickerOpen ? (
        <ReplayBallPicker
          match={match}
          state={stateOf(match)}
          onPick={(eventIndex)=>{ setBallPickerOpen(false); void send({replayAt:Date.now(), replayBall:eventIndex}); }}
          onClose={()=>setBallPickerOpen(false)}
        />
      ) : null}
      {/* Message below the buttons: above them it pushed every button
          down when it appeared and let them jump up when cleared. */}
      {message}
    </View>
    <View style={row}>
      {(Object.keys(tools) as Tool[]).map(key=><Pressable key={key} accessibilityRole="button"
        onPress={()=>{show(key);select(null);setLogo(false);refresh.current();}}
        style={{flex:1,minHeight:55,alignItems:'center',justifyContent:'center',backgroundColor:'white',borderRadius:16}}>
        <Ionicons name={tools[key]} size={21} color={navy}/>
        <Text style={{color:navy,fontSize:12,fontWeight:'800'}}>{key==='Camera'&&openSecond?'Camera 2':key}</Text>
      </Pressable>)}
    </View>
    {stop}
    <Modal transparent visible={!!sheet} animationType="slide" onRequestClose={() => { markBack(); show(null); }}>
      <View style={{flex:1,justifyContent:'flex-end',backgroundColor:'#07162A66'}}>
        <Pressable accessibilityLabel="Close" style={{flex:1}} onPress={()=>show(null)}/>
        <View style={{maxHeight:'76%',backgroundColor:'white',borderTopLeftRadius:24,borderTopRightRadius:24,padding:16,gap:8}}>
          <View style={row}>
            <Text style={{flex:1,color:navy,fontSize:21,fontWeight:'800'}}>{sheet==='Ads'?'Sponsor ads':sheet}</Text>
            <Pressable accessibilityLabel="Close sheet" hitSlop={10} onPress={()=>show(null)}><Ionicons name="close" color={navy} size={26}/></Pressable>
          </View>
          {status}
          {message}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:10,paddingBottom:32}}>
            {sheet==='Ads'?<>
              {cam?.active?<Action stop label={'Stop '+(active?.name??'ad')} run={stopAd}/>:null}
              <View style={row}><Action label="Full-screen ads" active={!logo} run={()=>setLogo(false)}/><Action label="Corner logo" active={logo} run={()=>setLogo(true)}/></View>
              {logo?<View style={row}>
                {(['tl','tr'] as const).map(pos=><Action key={pos} label={pos==='tl'?'Top left':'Top right'} active={pos===corner}
                  run={()=>void send({sponsorBug:{id:cam?.sponsorBug?.id??null,corner:pos}})}/>)}
                <Action label="Hide logo" stop run={()=>void send({sponsorBug:{id:null,corner}})}/>
              </View>:null}
              {cam?.ads.filter(a=>!logo||a.kind==='image').map(ad=>
                <Action key={ad.id} active={logo?cam.sponsorBug?.id===ad.id:selection===ad.id}
                  label={ad.name+'  ·  '+ad.kind} run={()=>logo?void send({sponsorBug:{id:ad.id,corner}}):select(ad.id)}/>)}
              {!cam?.ads.some(a=>!logo||a.kind==='image')?<Text>{cam?'Add sponsor media on the main camera.':'Waiting for the main camera’s list…'}</Text>:null}

            </>:null}
            {sheet==='Settings'?<>
              {([['graphicSounds','Broadcast sounds'],['endOfOver','End-of-over graphic'],['breakHighlights','Break highlights'],['tickerScores','Tournament scores in ticker']] as const).map(([key,label])=>
                <View key={key} style={row}><Text style={{flex:1,color:navy,fontWeight:'700'}}>{label}</Text>
                <Toggle value={!!cam?.[key]} onChange={next=>void send({[key]:next})}/></View>)}
              <Text style={{fontWeight:'800',color:navy}}>Ticker</Text>
              <TextInput value={draft??ticker.text} onChangeText={edit} maxLength={300} multiline style={{padding:12,backgroundColor:'#EFF3F8',color:navy,borderRadius:12}}/>
              <View style={row}>{(['top','bottom'] as const).map(pos=><Action key={pos} label={'Show '+pos} active={ticker.on&&ticker.pos===pos}
                run={()=>text?void send({ticker:{text,on:true,pos}}):notify('Enter ticker text first.')}/>)}
                <Action stop label="Hide" run={()=>void send({ticker:{...ticker,on:false}})}/></View>
            </>:null}
            {sheet==='Camera'?<>
              {openSecond?<Action active label="Open this phone as Camera 2" run={()=>{show(null);openSecond();}}/>:null}
              {([1,2] as const).map(angle=><Action key={angle} label={'Use camera '+angle} active={cam?.angle===angle}
                run={()=>angle===2&&!cam?.secondConnected?notify('Connect Camera 2 on the same Wi-Fi first.'):void send({angle})}/>)}
            </>:null}
          </ScrollView>
          {sheet==='Ads'&&!logo&&chosen&&chosen.id!==cam?.active?<View style={{paddingBottom:14,gap:5}}>
            {active?<Text>This will replace {active.name}</Text>:null}
            <Action active label={'Show '+chosen.name} run={()=>void send({adPick:{id:chosen.id,at:Date.now()}})}/>
          </View>:null}
        </View>
      </View>
    </Modal>
  </View>;
}

