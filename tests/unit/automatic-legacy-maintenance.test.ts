import { test, expect, vi } from 'vitest';
import { Store } from '../../src/core/store/Store';
import { sceneTableStore, resetAllStores } from '../../src/stores/gameStores';
import { createMapAsset } from '../../src/domain/tabletop/factories';
import { LegacyImageMaintenanceService } from '../../src/services/LegacyImageMaintenanceService';
import type { StoredWorldSummary, WorldArchiveDocument } from '../../src/core/persistence/gameDocumentStore';
import type { P2PSessionState } from '../../src/services/P2PSessionService';
import type { LegacyImageMaintenanceResult } from '../../src/domain/game/legacyImageMaintenance';
vi.mock('../../src/services/p2p/P2PSessionPersistence',()=>({shouldResumeActiveSession:()=>false}));
test('background legacy pass waits for offline quiet state, defers on edits/multiple tabs, and does not loop on corrupt files',async()=>{
  vi.useFakeTimers();
  resetAllStores();
  let tabs=2, editing=false, idle=true;
  const doc=new EventTarget() as EventTarget & {hidden:boolean;activeElement:{closest:()=>unknown}};
  doc.hidden=false;doc.activeElement={closest:()=>editing?{}:null};
  vi.stubGlobal('document',doc);
  vi.stubGlobal('window',{setTimeout,clearTimeout,localStorage:{}});
  vi.stubGlobal('navigator',{locks:{request:async(_n:string, f:()=>unknown)=>f(),query:async()=>({held:Array.from({length:tabs},()=>({name:'daggerheart-play:open-workspace'})),pending:[]})}});
  const asset=createMapAsset({id:'qa',name:'qa.png',mimeType:'image/png',storage:'indexeddb',byteSize:100});
  sceneTableStore.update(state=>({...state,assets:{qa:asset}}));
  const worldStore=new Store<StoredWorldSummary[]>([{id:'world',name:'World',updatedAt:null,gameCount:1,active:true,games:[]}]);
  const state={role:'gm',connected:true,status:'connected'} as P2PSessionState;
  const room=new Store<P2PSessionState>(state);
  const source=()=>({world:{id:'world',shared:{assets:sceneTableStore.get().assets}}} as unknown as WorldArchiveDocument);
  const backup=vi.fn(async()=>true);
  const optimize=vi.fn(async(_source:WorldArchiveDocument,current:()=>boolean):Promise<LegacyImageMaintenanceResult>=>{
    expect(current()).toBe(true);
    // A user event during staging invalidates the operation before commit.
    doc.dispatchEvent(new Event('keydown'));expect(current()).toBe(false);
    throw new Error('cancelled');
  });
  const service=new LegacyImageMaintenanceService({isPlayerWorkspace:false,storedWorlds$:worldStore.toStream(),
    get idleForAssetMaintenance(){return idle;},readCommittedWorld:async()=>source(),waitForAssetMaintenance:async()=>{}},
    {optimizeLegacyWorldImages:optimize},{session$:room.toStream(),isRoomStarting:false},{beforeAssetMaintenance:backup});
  try{
    service.start();
    await vi.advanceTimersByTimeAsync(100_000);expect(optimize).not.toHaveBeenCalled();
    room.set({...state,status:'disconnected',connected:false});
    await vi.advanceTimersByTimeAsync(3000);expect(optimize).not.toHaveBeenCalled(); // another tab
    tabs=1;idle=false;
    await vi.advanceTimersByTimeAsync(30000);expect(optimize).not.toHaveBeenCalled(); // unfinished autosave
    idle=true;editing=true;doc.dispatchEvent(new Event('focusin'));
    await vi.advanceTimersByTimeAsync(30000);expect(optimize).not.toHaveBeenCalled(); // editing form
    editing=false;doc.dispatchEvent(new Event('focusout'));
    doc.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(30000);expect(optimize).not.toHaveBeenCalled(); // held drag
    doc.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(3000);expect(optimize).toHaveBeenCalledTimes(1);
    optimize.mockImplementationOnce(async()=>{throw Error('corrupt');});
    await vi.advanceTimersByTimeAsync(3000);expect(optimize).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300000);doc.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(3000);expect(optimize).toHaveBeenCalledTimes(2);
    expect(backup).toHaveBeenCalledTimes(2);
    const qa2=createMapAsset({...asset,id:'qa2'});
    const qa3=createMapAsset({...asset,id:'qa3'});
    optimize.mockImplementationOnce(async()=>{
      // A legacy import arrives after commit while GC is still finishing.
      sceneTableStore.update(state=>({...state,assets:{qa3}}));
      return {accepted:2,replaced:0,skipped:[],beforeBytes:200,afterBytes:200};
    }).mockImplementationOnce(async()=>({accepted:0,replaced:0,skipped:['qa3'],beforeBytes:100,afterBytes:100}));
    sceneTableStore.update(state=>({...state,assets:{qa:asset,qa2}}));
    await vi.advanceTimersByTimeAsync(3000);expect(optimize).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(3000);expect(optimize).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(30000);expect(optimize).toHaveBeenCalledTimes(4);
  }finally{service.stop();vi.unstubAllGlobals();vi.useRealTimers();resetAllStores();}
});
