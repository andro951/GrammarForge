'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {RF,GF}=require('./helpers/load.cjs');
const reference=require('../examples/fixtures/reference-zonscript.json');

test('original operator-rule callbacks retain selection, operand ordering and RF rollback',()=>{
  const source=require('../examples/fixtures/reference-grammars.json').fixtures.find(fixture=>fixture.name==='zon').grammar;
  for(const fixture of reference.operatorCallbacks.cases){
    const events=[],grammar=new GF.Grammar(source,{functions:[
      new GF.RuleFunctionDefinition('num','INT',node=>{const value=node.exec();events.push(value);return value;}),
      new GF.RuleFunctionDefinition(fixture.operatorRule,fixture.operatorExpression,()=>{events.push('operator');return fixture.selected;})
    ]});
    grammar.exec(fixture.source);assert.deepEqual(grammar.lastExecution.output,fixture.output);assert.deepEqual(events,fixture.events);
    if(fixture.name==='binary-selector'){
      grammar.replaceOpFunction('-',(left,right)=>left*right);grammar.exec(fixture.source);assert.deepEqual(grammar.lastExecution.output,[27]);
    }
    if(fixture.name==='unary-selector'){
      grammar.replaceOpFunction('+#',value=>value*2);grammar.exec(fixture.source);assert.deepEqual(grammar.lastExecution.output,[6]);
    }
  }
  const changed=new RF.NumberVariable('operator-effects',0),grammar=new GF.Grammar(source,{functions:[
    new GF.RuleFunctionDefinition('op_add','ADD',()=>{changed.value=7;throw new Error('selector failed');})
  ]});
  assert.throws(()=>grammar.compile('print(9+3);').start(),/selector failed/);assert.equal(changed.value,0);
});

// These sources and expected outputs were captured without editing from the
// byte-verified authoritative revision. Existing uppercase variable inputs are
// explicitly registered in the new shared RF global registry.
for(const fixture of reference.programs)test(`authoritative ZonScript program ${fixture.index+1} preserves its output`,()=>{
  const globals=new RF.GlobalVariableRegistry(`reference-${fixture.index}`),forge=new GF.ScriptForge({globals});
  let actionCalls=0;
  forge.defineAction('testAction',{execute:()=>{actionCalls++;}});
  forge.defineAction('testAction2',{execute:()=>{actionCalls++;}});
  forge.defineAction('testAction3',{execute:()=>{actionCalls++;},available:()=>false});
  forge.defineAction('testSpend',{execute:()=>{},available:([amount,reserve=0])=>amount+reserve<=5,
    parameters:[{name:'amount'},{name:'reserve',optional:true}]});
  for(const [name,value] of fixture.variables)globals.register(name,new RF.Variable(name,value,{type:RF.VariableType.ARRAY}));
  const execution=forge.compile(`ZonScript${fixture.index+1}`,fixture.source).start();
  assert.deepEqual(execution.output,fixture.expected);assert.equal(execution.status,'finished');
  if(fixture.index===12)assert.equal(actionCalls,6);
  forge.dispose();
});

const rules=reference.checkpoint.drawSource.replace(/\bDraws\b/g,'draws');
const initialGame=()=>({deck:['A','B','C','D','E','F'],hand:[],events:[]});
async function makeDrawGame(game=initialGame(),origin=0,hostVersion='draw-test-1'){
  let now=origin;
  const globals=new RF.GlobalVariableRegistry('draw'),forge=new GF.ScriptForge({globals,hostVersion});
  const fields=Object.fromEntries(Object.entries(game).map(([key,value])=>[key,new RF.Variable(key,value,{type:RF.VariableType.ARRAY})]));
  const event=text=>{fields.events.value=[...fields.events.value,text];};
  const action=(name,execute)=>forge.defineAction(name,{execute:args=>{now+=2;execute(args);}});
  forge.defineGetter('TopCards',()=>fields.deck.value.slice(0,2),{type:RF.VariableType.ARRAY});
  action('BeginDraw',()=>event('begin draw'));
  action('LookAtTop',([count])=>event(`looked at ${fields.deck.value.slice(0,count).join(',')}`));
  action('PutFirst',([card])=>{
    const cards=[...fields.deck.value],index=cards.indexOf(card);
    assert.ok(index===0||index===1,'Chosen card is among the two shown.');
    cards.splice(index,1);cards.unshift(card);fields.deck.value=cards;event(`put ${card} first`);
  });
  action('MoveTopToHand',()=>{
    const [card,...rest]=fields.deck.value;fields.deck.value=rest;fields.hand.value=[...fields.hand.value,card];event(`drew ${card}`);
  });
  action('FinishDraw',()=>event('finish draw'));
  const build=async(source=rules,parameters=['draws'])=>{
    const program=forge.compile('draw-test',source,{parameters});await program.prepare();return program;
  };
  return {forge,program:await build(),build,clock:{now:()=>now},idle:amount=>{now+=amount;},game:()=>Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,value.value]))};
}
const chooseSecond=execution=>{const decision=execution.getDecision('player');execution.answer('player',decision.id,decision.choices[1]);};

test('original checkpoint draw scenario preserves all effects, scopes, loop positions and player decisions across a fresh host',async()=>{
  const args={draws:[1,2,3]},baseline=await makeDrawGame(),uninterrupted=baseline.program.start(args,baseline.clock);
  for(let i=0;i<3;i++)chooseSecond(uninterrupted);
  const first=await makeDrawGame(),running=first.program.start(args,first.clock);chooseSecond(running);
  const decision=running.getDecision('player'),saved=running.save();
  assert.deepEqual(decision,{id:2,prompt:'Which card comes first?',choices:['A','C']});
  first.idle(60*60*1000);assert.equal(running.save(),saved,'Waiting consumes no instructions or saved time.');
  const reloaded=await makeDrawGame(first.game(),7000000),resumed=reloaded.program.restore(saved,reloaded.clock);
  assert.deepEqual(resumed.getDecision('player'),decision);assert.equal(resumed.getDecision('other'),null);
  assert.throws(()=>resumed.answer('other',decision.id,'C'),/no longer available/);
  assert.throws(()=>resumed.answer('player',decision.id,'Z'),/available choices/);
  assert.equal(resumed.save(),saved,'Invalid answers leave the committed continuation untouched.');
  chooseSecond(resumed);assert.throws(()=>resumed.answer('player',decision.id,'C'),/no longer available/);chooseSecond(resumed);
  assert.equal(resumed.status,'finished');assert.deepEqual(reloaded.game(),baseline.game());
  assert.deepEqual(reloaded.game().hand,['B','C','D']);
  assert.deepEqual(reloaded.game().events,[
    'begin draw','looked at A,B','put B first','drew B','looked at A,C','put C first','drew C',
    'looked at A,D','put D first','drew D','finish draw'
  ]);
  assert.equal(resumed.instructionsExecuted,uninterrupted.instructionsExecuted);
  // Wall-clock profiling is deliberately transient for deterministic replay;
  // unlike the old format it is not authoritative state persisted across hosts.
  assert.equal(running.workTime+resumed.workTime,uninterrupted.workTime);
  assert.equal(reloaded.program.restore(resumed.save()).status,'finished','Completed continuations are now also serializable.');
  const mismatch=await makeDrawGame(undefined,0,'changed-host-version');
  assert.throws(()=>mismatch.program.restore(saved),/same compiled script/);
  for(const host of [baseline,first,reloaded,mismatch])host.forge.dispose();
});

test('original checkpoint malformed-field, decision and foreach-range guards reject before mutation',async()=>{
  const host=await makeDrawGame(),run=host.program.start({draws:[1,2,3]}),before=run.save();
  const mutate=callback=>{
    const checkpoint=run.checkpoint(),payload=RF.SnapshotCodec.decodeGraph(checkpoint.state);callback(payload);checkpoint.state=RF.SnapshotCodec.encodeGraph(payload);return checkpoint;
  };
  assert.throws(()=>run.restore({...run.checkpoint(),unexpected:true}),/Invalid/);
  for(const mutation of [
    payload=>{payload.state.pause.request.unexpected=true;},
    payload=>{delete payload.state.pause.request.choices;},
    payload=>{
      const iterator=payload.environments.flatMap(environment=>environment.values).find(value=>value?.kind==='array'&&Array.isArray(value.items));
      iterator.index=iterator.items.length+1;
    },
    payload=>{payload.state.frames.at(-1).pc=0;}
  ]){assert.throws(()=>run.restore(mutate(mutation)),/Invalid|requires|decision/i);assert.equal(run.save(),before);}
  assert.equal(host.program.restore(before).save(),before);host.forge.dispose();
});

test('original checkpoint JSON-data protections reject hidden fields, accessors and sparse arrays without evaluating them',async()=>{
  const host=await makeDrawGame(),program=await host.build('Triggers: Manual\n---\n@Decide("player","Continue?",choices);return data;',['choices','data']);
  let accessorReads=0;
  const accessor=Object.defineProperty({},'value',{enumerable:true,get(){return ++accessorReads;}});
  const array=Object.defineProperty([],'0',{enumerable:true,get(){return ++accessorReads;}});
  const argument=Object.defineProperty({choices:['yes']},'data',{enumerable:true,get(){return ++accessorReads;}});
  assert.throws(()=>program.start({choices:['yes'],data:accessor}),/data|accessor|enumerable/);
  assert.throws(()=>program.start({choices:array,data:null}),/data|accessor|enumerable/);
  assert.throws(()=>program.start(argument),/data fields/);assert.equal(accessorReads,0);
  const extraArray=[1];extraArray.label='not JSON';
  for(const data of [{[Symbol('hidden')]:1},Object.defineProperty({},'hidden',{value:1}),extraArray,new Array(1)])assert.throws(()=>program.start({choices:['yes'],data}),/data|dense|sparse|array|field|symbol|enumerable/i);
  const data=JSON.parse('{"items":[[1],false,null],"__proto__":{"kind":"field"}}');
  const restored=program.restore(program.start({choices:['yes'],data}).save());
  restored.answer('player',restored.getDecision('player').id,'yes');
  assert.deepEqual(restored.result,data);assert.ok(Object.hasOwn(restored.result,'__proto__'));host.forge.dispose();
});

test('original checkpoint preparation errors, successive answers, unused action values and synchronous branches remain explicit',async()=>{
  const host=await makeDrawGame();
  const invalidSource='Triggers: Manual\r\n---\r\n  @BeginDraw\r\n    )';
  assert.throws(()=>host.forge.compile('invalid',invalidSource),error=>error instanceof Error&&error.sourceStart===invalidSource.indexOf(')')&&error.line===4&&error.column===5);
  assert.throws(()=>host.forge.compile('metadata','Title: Incomplete\n---\nprint(1);'),/requires Triggers/);
  const unknown=rules.replace('LookAtTop','Missing');
  assert.throws(()=>host.forge.compile('unknown',unknown,{parameters:['draws']}),error=>/Missing/.test(error.message)&&error.sourceStart===unknown.indexOf('Missing')&&error.line===6&&error.column===10);
  for(const source of ['let result=@LookAtTop(2);','if(@LookAtTop(2))@FinishDraw();'])assert.throws(()=>host.forge.compile('no-value',source),/does not return a value/);
  assert.throws(()=>host.forge.compile('decision-arity','let result=@Decide("player","Pick");'),/Decide requires/);
  assert.throws(()=>host.program.start({draws:[1,2,3]},{instructionLimit:2}),/instruction limit/);
  const twoChoices=await host.build('let a=@Decide("player","First",options);let b=@Decide("player","Second",options);@PutFirst(a);@PutFirst(b);',['options']);
  const two=twoChoices.start({options:['A','B']});chooseSecond(two);
  const restored=twoChoices.restore(two.save()),decision=restored.getDecision('player');assert.equal(decision.prompt,'Second');restored.answer('player',decision.id,'A');
  assert.deepEqual(host.game().events.slice(-2),['put B first','put A first']);
  host.forge.defineAction('Effect',{execute:()=>new GF.PlayerDecision('player','Unused',['yes'])});
  assert.equal(host.forge.compile('unused-result','@Effect();').start().status,'finished');
  const branch=host.forge.compile('branch','let total=0;foreach(i in draws){if(i>1)total=total+i;}print(total);',{parameters:['draws']});
  assert.deepEqual(branch.start({draws:[1,2,3]}).output,[5]);host.forge.dispose();
});

test('original trigger/getter smoke behavior uses an RF event and explicit program registration',()=>{
  const forge=new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('trigger')}),observed=new RF.ReactiveList('observed',[],{type:RF.VariableType.NUMBER});
  forge.defineGetter('TestGlobalIterable',()=>[1,2,3,4,5],{type:RF.VariableType.ARRAY});
  forge.defineAction('Record',{execute:([value])=>observed.push(value)});
  const trigger=forge.defineTrigger('testTrigger');
  forge.register(forge.compile('triggered','foreach(item in TestGlobalIterable)@Record(item);'),{triggers:['testTrigger']});
  trigger.fire({});assert.deepEqual(observed.toArray(),[1,2,3,4,5]);forge.dispose();
});

test('logical operators preserve selected operands and use the same RF truthiness with lazy branches',()=>{
  const forge=new GF.ScriptForge({functions:{fail:()=>{throw Error('must remain lazy');}}});
  for(const [source,expected] of [['0 && fail()',0],['"chosen" || fail()','chosen'],['2 && 5',5],['0 || 7',7]]){
    assert.equal(forge.compile('logical',`return ${source};`).start().result,expected);
    assert.equal(RF.compileExpression(source,{functions:Object.fromEntries(forge.functions)}).evaluate(),expected);
  }
  for(const source of ['0 && 7','0 || 7']){
    const scripted=forge.compile('exact-logical',`return ${source};`,{numericType:'fraction'}).start().result;
    const shared=RF.compileExpression(source,{numericType:'fraction'}).evaluate();assert.equal(scripted.toString(),shared.toString());
  }
  for(const [source,expected] of [['1 ?? fail()',1],['0 ?? fail()',0],['null ?? 7',7]]){
    const program=forge.compileIR('coalesce',{kind:'return',value:RF.Expressions.parse(source)},{identity:source});
    assert.equal(program.start().result,expected);assert.equal(RF.compileExpression(source,{functions:Object.fromEntries(forge.functions)}).evaluate(),expected);
  }
  forge.dispose();
});
