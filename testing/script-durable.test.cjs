'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {RF,GF}=require('./helpers/load.cjs');
const {registerDurableScript}=require('../examples/durable-script.cjs');

test('RF durable actions own script progress, survive reload and deduplicate responses',async()=>{
  const store=new RF.MemorySnapshotStore();
  const make=()=>{
    const snapshots=new RF.SnapshotManager(),gold=new RF.NumberVariable('Gold',0),globals=new RF.GlobalVariableRegistry('durable');
    snapshots.createGroup('world').track('gold',gold);globals.register('Gold',gold);
    const forge=new GF.ScriptForge({globals,hostVersion:'durable-v1'});
    const persistence=new RF.SnapshotPersistence(snapshots,store),runner=new RF.PersistentActionRunner(persistence);
    return {snapshots,gold,forge,persistence,runner};
  };
  const first=make(),program=first.forge.compile('reward',`Gold=Gold+1;
    let answer=yield({player:"player",prompt:"Claim the reward?",choices:["yes","no"]});
    if(answer=="yes")Gold=Gold+5;return Gold;`);
  await program.prepare();registerDurableScript(RF,GF,first.runner,'reward',program);
  const begun=first.runner.begin('reward',{}, {id:'reward-1'});await begun.ticket.durable;assert.equal(first.gold.value,1);
  const rows=RF.SnapshotCodec.decode(await store.read());
  const second=make();registerDurableScript(RF,GF,second.runner,'reward',program,{forge:second.forge});
  second.runner.registerLoaded(rows);second.snapshots.restore(rows,{clean:true});
  assert.equal(second.gold.value,1);
  const decision=second.runner.get('reward-1').decision;
  const finished=second.runner.resume('reward-1',decision.id,'yes');await finished.ticket.durable;
  assert.equal(second.gold.value,6);assert.equal(RF.SnapshotCodec.decodeGraph(finished.record.outcome),6);
  const duplicate=second.runner.resume('reward-1',decision.id,'yes');assert.equal(duplicate.duplicate,true);assert.equal(second.gold.value,6);
  assert.throws(()=>second.runner.resume('reward-1',decision.id,'no'),/different choice/);
  await first.persistence.close();await second.persistence.close();
});
