import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { startTrial, loadCachedTrial, TRIAL_MS } from '../src/pro/trial';

const fake = vi.hoisted(() => ({
  disk: new Map<string,string>(), retained:'', subscribed:true, save:true, writes:0,
}));
vi.mock('@react-native-async-storage/async-storage',()=>({
  default:{getItem:async (k:string)=>fake.disk.get(k)??null,setItem:async(k:string,v:string)=>{fake.disk.set(k,v);}},
}));
vi.mock('../src/live/mqtt',()=>({
  MqttClient:class {
    constructor(private options:{onMessage?:(topic:string,data:string)=>void}){}
    subscribe(topic:string){if(fake.retained)this.options.onMessage?.(topic,fake.retained);}
    isSubscribed(){return fake.subscribed;}
    publish(_topic:string,payload:string){fake.writes++;if(fake.save)fake.retained=payload;}
    closeAfterFlush(){}
    close(){}
  },
}));
let now = Date.UTC(2026,11,15);
beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async()=>new Response(null,{headers:{date:new Date(now).toUTCString()}}));
  fake.disk.clear(); fake.subscribed=true; fake.save=true; fake.retained=''; fake.writes=0;
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
async function start(){
  const p=startTrial('DEMO-TEST-01');
  await vi.advanceTimersByTimeAsync(15000);
  return p;
}
it('does not grant trial just because a socket connected',async()=>{
  fake.subscribed=false;
  expect(await start()).toContain('history');
  expect(fake.writes).toBe(0);
});
it('does not cache a grant after an unconfirmed write',async()=>{
  fake.save=false;
  expect(await start()).toContain('confirm');
  expect(await loadCachedTrial('DEMO-TEST-01')).toBeNull();
});
it('uses the retained original start after data removal, including at expiry',async()=>{
  expect(await start()).toBeNull();
  const first=await loadCachedTrial('DEMO-TEST-01');
  fake.disk.clear();
  now+=TRIAL_MS;
  expect(await start()).toContain('khatam');
  expect(await loadCachedTrial('DEMO-TEST-01')).toEqual(first);
});
