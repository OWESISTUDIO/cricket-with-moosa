import { describe, expect, it } from 'vitest';
import { applied } from '../src/team/displayState';
import { CommandGate, signCommand, lockCameraAds, openCameraAds, readCameraControl, mergeCameraControl, lockCam, openCam, teamKeys, type CameraAdCatalog } from '../src/team/protocol';

const keys = teamKeys('ABC123', '0123456789');
const camera: CameraAdCatalog = {
  ads: [{ id:'one', name:'Sponsor', kind:'image' }], active:'one',
  graphic:'profileNS', graphicSounds:false, angle:1, secondConnected:true,
  ticker:{ on:true, pos:'bottom', text:'Final' },
  sponsorBug:{ id:'one',corner:'tl' }, replayFeedback:'playing',
};

describe('Remote scorer display state',()=>{
  it('keeps the mirror flag through encryption and rejects stale confirmations', () => {
    const report = openCameraAds(keys, lockCameraAds(keys, { ...camera, mirroring: true }, new Uint8Array(24)));
    expect(report?.mirroring).toBe(true);
    expect(applied(report!, { graphic: 'profileNS' })).toBe(false);
    expect(applied(report!, { replayAt: 1 })).toBe(false);
  });
  it('routes signed show and hide through a simulated owner, returning only the camera state',()=>{
    const gate = new CommandGate(keys);
    let previous;
    for (const [index,graphic] of ['profileNS',null].entries()) {
      const at=100+index;
      const signed=signCommand(keys,{op:'camera-control',control:{graphic}},String(at),at);
      const command=gate.check(JSON.parse(JSON.stringify(signed)),at);
      expect(gate.check(signed,at)).toBeNull();
      if (command?.op!=='camera-control') throw new Error('wrong route');
      const sanitized=readCameraControl(command.control,at)!;
      previous=mergeCameraControl(previous,sanitized,at);
      const delivered=openCam(keys,lockCam(keys,{...previous,at},new Uint8Array(24).fill(at)));
      expect(delivered?.graphic).toBe(graphic);
      const feedback=lockCameraAds(keys,{ads:[],active:null,graphic:delivered?.graphic},new Uint8Array(24).fill(at+10));
      expect(applied(openCameraAds(keys,feedback)!,command.control)).toBe(true);
    }
  });
  it('round trips an encrypted camera report with mixed-case graphic and disabled sound',()=>{
    const report = openCameraAds(keys,lockCameraAds(keys,camera,new Uint8Array(24)));
    expect(report).toEqual(camera);
    expect(applied(report!,{graphic:'profileNS'})).toBe(true);
    expect(applied(report!,{graphic:null})).toBe(false);
    expect(applied(report!,{graphicSounds:false})).toBe(true);
    expect(applied(report!,{angle:2})).toBe(false);
  });
  it('does not treat missing fields from an older camera as a hide confirmation',()=>{
    const old = {ads:[],active:null};
    expect(applied(old,{graphic:null})).toBe(false);
    expect(applied(old,{replayStopAt:1})).toBe(false);
    expect(applied(old,{graphicSounds:false})).toBe(false);
  });
  it('keeps other layers when one control is cleared',()=>{
    expect(applied(camera,{adPick:{id:null,at:1}})).toBe(false);
    expect(applied({...camera,active:null},{adPick:{id:null,at:1}})).toBe(true);
    expect(applied(camera,{sponsorBug:{id:null,corner:'tl'}})).toBe(false);
    expect(applied(camera,{ticker:{on:false,text:'Final',pos:'bottom'}})).toBe(false);
    expect(applied(camera,{replayStopAt:2})).toBe(false);
    expect(applied({...camera,replayFeedback:'ended'},{replayStopAt:2})).toBe(true);
  });
  it('preserves the graphic stamp on unrelated updates, renewing it for an explicit repeat',()=>{
    const first = mergeCameraControl(undefined,{graphic:'card'},100);
    const refresh = mergeCameraControl(first,{graphicSounds:true},101);
    expect(refresh.graphicAt).toBe(100);
    const repeat = mergeCameraControl(refresh,{graphic:'card'},102);
    expect(repeat.graphicAt).toBe(102);
    const hide = mergeCameraControl(repeat,{graphic:null},102);
    expect(hide.graphicAt).toBe(103);
  });
  it('passes sound, show and hide through the relay without live start or stop',()=>{
    const first = mergeCameraControl(undefined,readCameraControl({graphic:'card'},1)!,1);
    const second = mergeCameraControl(first,readCameraControl({graphicSounds:false},2)!,2);
    const third = mergeCameraControl(second,readCameraControl({graphic:null},3)!,3);
    const order = openCam(keys,lockCam(keys,{...third,at:3},new Uint8Array(24).fill(1)));
    expect(order).toMatchObject({graphic:null,graphicSounds:false,controlOnly:true});
  });
});
