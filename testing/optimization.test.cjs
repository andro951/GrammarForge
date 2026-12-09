'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {RF, GF} = require('./helpers/load.cjs');
const forge = options => new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('optimization'), ...options});
const prepared = async (host, source, options={}) => {const program=host.compile('ownership',source,options);await program.prepare();return program;};

test('public yielded, output and finished values cannot mutate an owned continuation', async () => {
  const host=forge(), program=await prepared(host,'let items=[1,2,3];print(items);print(items);yield(items);return items;');
  const run=program.start(), before=run.save();
  const output=run.output;assert.equal(output[0],output[1],'one output read preserves aliases');
  run.yielded[0]=90;output[0][1]=80;
  assert.equal(run.save(),before);run.resume();assert.deepEqual(run.result,[1,2,3]);
  const finished=run.save();run.result[0]=70;assert.equal(run.save(),finished);
});

test('host callback mutations are visible during the segment, then detached from retained state', async () => {
  let borrowed;
  const host=forge({functions:{capture:value=>{borrowed=value;value.push(2);return value;}}});
  const program=await prepared(host,'let items=[1];let alias=capture(items);yield("save");return items[0]+alias[1];');
  const run=program.start(), before=run.save();borrowed[0]=90;
  assert.equal(run.save(),before);run.resume();assert.equal(run.result,3);
});

test('native and action results are detached when a portable segment commits', async () => {
  const value={nested:[3]}, host=forge({functions:{hostValue:()=>value}});
  host.defineAction('Value',{execute:()=>value,returnsValue:true});
  const program=await prepared(host,'let first=hostValue();let second=@Value();yield("save");return first.nested[0]+second.nested[0];');
  const run=program.start(), before=run.save();value.nested[0]=20;
  assert.equal(run.save(),before);run.resume();assert.equal(run.result,6);
});

test('initial and resume inputs preserve aliases and cycles without retaining caller ownership', async () => {
  const host=forge({functions:{same:(a,b)=>a===b}}), input={items:[1]};input.self=input;
  const program=await prepared(host,'let answer=yield(data);yield(answer);return same(data,data.self) && answer.items[0]==2;',{parameters:['data']});
  const run=program.start({data:input});input.items[0]=9;assert.equal(run.yielded.items[0],1);
  const answer={items:[2]};run.resume(answer);answer.items[0]=99;assert.equal(run.yielded.items[0],2);run.resume();assert.equal(run.result,true);
});

test('returned closures and nested output graphs never expose live lexical environments', async () => {
  const program=await prepared(forge(),'function outer(){let values=[1];function get(){return values[0];}return get;}let get=outer();yield([get]);return get();');
  const run=program.start(),before=run.save(),value=run.yielded;
  const visit=(item,seen=new Set())=>{if(!item||typeof item!=="object"||seen.has(item))return;seen.add(item);for(const key of Object.keys(item)){if(Array.isArray(item[key])&&item[key][0]===1)item[key][0]=8;else visit(item[key],seen);}};
  visit(value);assert.equal(run.save(),before);run.resume();assert.equal(run.result,1);
});

test('authored IR owns portable literals and identities include executable semantics', async () => {
  const host=forge(),value={items:[1]},literal={kind:'literal',value};
  const first=host.compileIR('same',{kind:'return',value:literal},{identity:'shared-contract'});
  value.items[0]=9;assert.deepEqual(first.start().result,{items:[1]});
  const second=host.compileIR('same',{kind:'return',value:{kind:'literal',value:2}},{identity:'shared-contract'});
  await first.prepare();await second.prepare();assert.notEqual(first.id,second.id);
  assert.throws(()=>second.restore(first.start().checkpoint()),/same compiled script/);
  const exposed=first.functions[0].code.find(instruction=>instruction.op===0)?.value;
  if(exposed&&typeof exposed==='object')assert.throws(()=>{exposed.items[0]=90;},TypeError);
  assert.deepEqual(first.start().result,{items:[1]});
  const third=host.compileIR('same',{kind:'return',value:{kind:'literal',value:{items:[2]}}},{identity:'shared-contract'});
  await third.prepare();assert.notEqual(first.id,third.id);assert.throws(()=>third.restore(first.start().checkpoint()),/same compiled script/);
});

test('compiled identities preserve exact values, cycles, aliases and tagged token semantics', async () => {
  const host=forge(),id=async value=>{
    const program=host.compileIR('identity',{kind:'return',value:{kind:'literal',value}},{identity:'same'});
    await program.prepare();return program.id;
  };
  assert.notEqual(await id(undefined),await id(null));
  assert.notEqual(await id(-0),await id(0));
  assert.notEqual(await id(1n),await id(1));
  assert.notEqual(await id(RF.Expressions.literal('0.1','fraction')),await id(RF.Expressions.literal('0.1','number')));
  assert.notEqual(await id(RF.Expressions.literal('0.1','bigNumber')),await id(RF.Expressions.literal('0.1','number')));
  const shared={value:1},cycle={value:1};cycle.self=cycle;
  assert.notEqual(await id([shared,shared]),await id([{value:1},{value:1}]));
  const other={value:1};other.self=other;
  assert.equal(await id(cycle),await id(other),'equivalent graph structure produces a stable identity');
  const grammar=new GF.Grammar('program : RETURN expr {return}\nexpr {exp} : VALUE\nRETURN : /return/\nVALUE : /x/',{functions:[new GF.RuleFunctionDefinition('expr','VALUE',node=>node.exec())]});
  const tagged=forge({grammar});grammar.setParseTokenFunction('VALUE',()=>1);const first=tagged.compile('tagged','return x');
  grammar.setParseTokenFunction('VALUE',()=>2);const second=tagged.compile('tagged','return x');
  await first.prepare();await second.prepare();assert.notEqual(first.id,second.id);assert.equal(first.run(),1);assert.equal(second.run(),2);
});

test('checkpoint corruption collection views write through index and length mutations', async () => {
  const program=await prepared(forge(),'let items=[1];yield(items);return items;'),checkpoint=program.start().checkpoint();
  const corrupt=mutate=>require('./helpers/checkpoint.cjs')(RF,structuredClone(checkpoint),mutate);
  assert.throws(()=>program.restore(corrupt(({state})=>{state.frames.length=0;})),/suspended stack/);
  assert.throws(()=>program.restore(corrupt(({state})=>{state.frames[0]=[0];})),/frame/);
  assert.throws(()=>program.restore(corrupt(({environments})=>{environments[0].values.length=0;})),/lexical environment/);
  const changed=program.restore(corrupt(({environments})=>{environments[0].values[0]=[7];}));changed.resume();assert.deepEqual(changed.result,[7]);
});

test('retained disposal cannot mutate a reactive calculation or invalidate its journal', () => {
  const host=forge(),run=host.compile('one','return 1;').createExecution(),receipt=RF.transaction(()=>run.start());
  assert.throws(()=>RF.Extensions.readOperationCalculation(()=>{run.dispose();return true;},RF.VariableType.BOOLEAN),/calculation/);
  assert.equal(run.status,'finished');receipt.journal.undo();assert.equal(run.status,'ready');
  assert.throws(()=>RF.Extensions.readOperationCalculation(()=>{host.dispose();return true;},RF.VariableType.BOOLEAN),/calculation/);
  assert.equal(host.compile('still-active','return 2;').run(),2);
});

test('temporary calculations preserve RF dependency discovery and reject authoritative mutations', () => {
  const host=forge(),gold=new RF.NumberVariable('gold',2);host.globals.register('Gold',gold);
  const calculation=host.compile('calculation','return Gold*3;'),value=new RF.DependentVariable('value',()=>calculation.run(),{type:RF.VariableType.NUMBER}),reader=new RF.ManualVariable(value);
  assert.equal(reader.value,6);gold.value=4;assert.equal(reader.value,12);
  const mutation=host.compile('mutation','Gold=99;return Gold;');
  assert.throws(()=>RF.Extensions.readOperationCalculation(()=>mutation.run(),RF.VariableType.NUMBER),/calculation/);assert.equal(gold.value,4);reader.dispose();
});

test('method getters returning script closures cannot retain a mutable continuation alias', async () => {
  const program=await prepared(forge(),'function one(){return 1;}if(exporting){return one;}let items=[1];items.tap();yield("later");return items[0];',{parameters:['exporting']});
  const closure=program.start({exporting:true}).result;let borrowed;
  Object.defineProperty(Array.prototype,'tap',{configurable:true,get(){borrowed=this;return closure;}});
  try{const run=program.start({exporting:false}),before=run.save();borrowed[0]=9;assert.equal(run.save(),before);run.resume();assert.equal(run.result,1);}
  finally{delete Array.prototype.tap;}
});

test('stale snapshot helpers cannot resurrect disposed executions and captures are detached', async () => {
  const program=await prepared(forge(),'let items=[1];yield(items);return items[0];'),run=program.start(),helper=run.createSnapshotHelper('owned');
  const saved=helper.capture(),before=run.save();assert.throws(()=>{saved.environments.push(999);},TypeError);assert.equal(run.save(),before);
  run.dispose();assert.throws(()=>helper.restore(saved),/disposed/);assert.equal(run.status,'disposed');
});

test('foreign closures cannot be rebranded by checkpoint restore', async () => {
  const first=await prepared(forge(),'function f(){return 1;}let external=f;return external;');
  const external=first.start().result,host=forge({functions:{getForeign:()=>external}});
  const second=await prepared(host,'function f(){return 2;}let external=getForeign();yield(0);return external();');
  assert.throws(()=>second.start(),/different compiled program/);
  const borrowed=second.start({}, {borrowInputs:true});assert.throws(()=>borrowed.checkpoint(),/transient/);
});

test('temporary runs keep gameplay journals without retaining interpreter state', () => {
  const host=forge(),gold=new RF.NumberVariable('gold',0);host.globals.register('Gold',gold);
  const program=host.compile('effect','Gold=Gold+1;return Gold;');
  const receipt=RF.transaction(()=>program.run());
  assert.equal(receipt.result,1);assert.equal(gold.value,1);
  receipt.journal.undo();assert.equal(gold.value,0);receipt.journal.redo();assert.equal(gold.value,1);
  const retained=program.createExecution();const owned=RF.transaction(()=>retained.start());
  assert.equal(retained.status,'finished');owned.journal.undo();assert.equal(retained.status,'ready');
});

test('synchronous temporary effects reject suspension atomically and preserve nested savepoints', () => {
  const host=forge(),gold=new RF.NumberVariable('gold',0);host.globals.register('Gold',gold);
  const pause=host.compile('pause','Gold=20;yield("later");');
  RF.transaction(()=>{gold.value=2;assert.throws(()=>pause.run(),/cannot suspend/);assert.equal(gold.value,2);gold.value=3;});
  assert.equal(gold.value,3);
  const execution=host.compile('tiny','return 1;').createExecution({lifetime:'transient'});
  assert.throws(()=>execution.createSnapshotHelper('temporary'),/transient|temporary/);execution.dispose();
});

test('existing command bindings execute one authoritative admission with dynamic context and arguments', () => {
  const host=forge({context:{delta:3}}),counts={validate:0,prepare:0,execute:0},total=new RF.NumberVariable('total',0);
  const command=new RF.Command('bound',{validate:(context,args)=>{counts.validate++;return args.amount>0;},prepare:(context,args)=>{counts.prepare++;return args.amount+context.delta;},execute:plan=>{counts.execute++;total.value+=plan;return plan;}});
  host.defineAction('Add',{command,parameters:[{name:'amount'}],arguments:args=>({amount:args[0]}),context:context=>context.host,returnsValue:true});
  const program=host.compile('bound','return @Add(2);');assert.equal(program.run(),5);
  assert.deepEqual(counts,{validate:1,prepare:1,execute:1});
  assert.equal(host.compile('preview','return @Add?(2);').run(),true);assert.equal(counts.execute,1);
});

test('disposing a retained execution invalidates old journal replay before gameplay changes', () => {
  const host=forge(),gold=new RF.NumberVariable('gold',0);host.globals.register('Gold',gold);
  const run=host.compile('effect','Gold=1;return 3;').createExecution(),receipt=RF.transaction(()=>run.start());
  run.dispose();assert.throws(()=>receipt.journal.undo(),/conflict|changed|version/i);assert.equal(gold.value,1);assert.equal(run.status,'disposed');
});

test('unjournaled retained progress invalidates earlier receipts before any gameplay replay', async () => {
  const host=forge(),gold=new RF.NumberVariable('gold',0),program=await prepared(host,'yield("later");return 4;');
  const run=program.createExecution(),receipt=RF.transaction(()=>{gold.value=1;run.start();});
  run.resume();assert.equal(run.result,4);assert.throws(()=>receipt.journal.undo(),/conflict|changed|version/i);assert.equal(gold.value,1);assert.equal(run.status,'finished');
  const other=program.createExecution(),saved=program.start().save(),restoreReceipt=RF.transaction(()=>{gold.value=2;other.start();});
  other.restore(saved);assert.throws(()=>restoreReceipt.journal.undo(),/conflict|changed|version/i);assert.equal(gold.value,2);assert.equal(other.status,'yielded');
});

test('disposing a nonportable suspended execution closes its native iterator exactly once', () => {
  let closed=0;const values={*[Symbol.iterator](){try{yield 1;yield 2;}finally{closed++;}}};
  const program=forge().compile('iterator','foreach(item in values){yield(item);}',{parameters:['values'],portable:false});
  const run=program.start({values},{borrowInputs:true});assert.equal(closed,0);run.dispose();run.dispose();assert.equal(closed,1);
});
