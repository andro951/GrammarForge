'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {RF,GF}=require('./helpers/load.cjs');
const create=(options={})=>new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('test'),...options});
const prepare=async(source,options={},forge=create())=>{const program=forge.compile(options.name??'test',source,options);await program.prepare();return program;};

test('compiled statements preserve precedence, loops, break, continue and keyword-prefixed identifiers',()=>{
  const forge=create();
  const program=forge.compile('control',`let letter=0; let returnValue=2; let foreacher=0; let trueValue=true;
    while(letter<6){letter++; if(letter==2) continue; if(letter==5) break; foreacher=foreacher+letter;}
    if(trueValue) print(foreacher); return letter + returnValue;`);
  const run=program.start();assert.equal(run.result,7);assert.deepEqual(run.output,[8]);assert.equal(run.status,'finished');
  assert.equal(forge.compile('power','return -2^2 + 2^3^2;').start().result,508);
  assert.equal(forge.compile('power-stars','return -2**2 + 2**3**2;').start().result,508);
});

test('functions, recursion, nested lexical scopes, mutual calls and recursion policy',()=>{
  const source=`function fact(n){if(n<=1)return 1;return n*fact(n-1);} return fact(6);`;
  assert.equal(create().compile('factorial',source).start().result,720);
  assert.throws(()=>create().compile('no-recursion',source,{allowRecursion:false}).start(),/Recursion detected/);
  const nested=`function sum(n){let total=0;function add(x){total=total+x;} foreach(i in [1,2,3])add(i);return total+n;}return sum(4);`;
  assert.equal(create().compile('nested',nested).start().result,10);
  const mutual=`function odd(n){if(n==0)return false;return even(n-1);}function even(n){if(n==0)return true;return odd(n-1);}return even(12);`;
  assert.equal(create().compile('mutual',mutual).start().result,true);
  assert.throws(()=>create().compile('shadow','let x=1;{let x=2;}'),/shadowing/);
  assert.equal(create().compile('shadow-ok','let x=1;{let x=2;print(x);}return x;',{allowShadowing:true}).start().result,1);
});

test('exact numeric domains use RF Fractions, BigFractions and BigNumbers',()=>{
  const forge=create();
  const value=forge.compile('fractions','return 0.1 + 0.2;',{numericType:'fraction'}).start().result;
  assert.ok(value instanceof RF.FractionBase);assert.equal(value.toString(),'3/10');
  const large=forge.compile('large','return 9007199254740993 + 1;',{numericType:'fraction'}).start().result;
  assert.equal(String(large.numerator),'9007199254740994');assert.equal(String(large.denominator),'1');
  assert.equal(forge.compile('radix','return 0x10 + 0b11 + 0o7;').start().result,26);
  assert.equal(forge.compile('radix-exact','return 0x20000000000001 + 1;',{numericType:'fraction'}).start().result.toString(),'9007199254740994');
  const big=forge.compile('big','return 1e50 * 1e50;',{numericType:'bigNumber'}).start().result;
  assert.ok(big instanceof RF.BigNumber);assert.ok(Math.abs(big.toNumber()/1e100-1)<1e-13);
});

test('one global registry is shared and names resolve without stale bindings',async()=>{
  const forge=create(),gold=new RF.NumberVariable('Gold',5);forge.globals.register('Gold',gold);
  const program=await prepare('Gold = Gold + bonus; let answer=yield("continue"); return Gold + answer;',{parameters:['bonus']},forge);
  const run=program.start({bonus:2});assert.equal(gold.value,7);
  const replacement=new RF.NumberVariable('NewGold',20);forge.globals.replace('Gold',replacement);run.resume(1);assert.equal(run.result,21);
  forge.globals.remove('Gold');assert.throws(()=>program.start({bonus:2}),/Unresolved global variable 'Gold'/);
  assert.throws(()=>forge.compile('bad','let Gold=1;'),/uppercase|Uppercase/);
  assert.throws(()=>forge.compile('local','return missing;'),/Unresolved local/);
  assert.throws(()=>forge.compile('parameter','return gold;',{parameters:['Gold']}),/lowercase/);
  assert.equal(new GF.ScriptForge().globals,RF.Globals);
});

test('dependent data getters use RF tracking and reactive global replacement',()=>{
  const forge=create(),amount=new RF.NumberVariable('amount',4);
  forge.defineGetter('Total',()=>amount.value*2,{type:RF.VariableType.NUMBER});
  const program=forge.compile('read','return Total;');assert.equal(program.start().result,8);amount.value=6;assert.equal(program.start().result,12);
  const equation=new RF.NumberEquation('same','Total + bonus',{globals:forge.globals,parameters:['bonus']});assert.equal(equation.evaluate({bonus:1}),13);
  forge.globals.replace('Total',new RF.NumberVariable('replacement',30));assert.equal(program.start().result,30);assert.equal(equation.evaluate({bonus:1}),31);
  forge.dispose();assert.equal(forge.globals.read('Total'),30,'stale owned getter handle does not remove replacement');
});

test('recursive suspension checkpoints preserve call frames, operands and closure identity',async()=>{
  const source=`function recurse(n){if(n==0)return yield("base");return n+recurse(n-1);}return recurse(5);`;
  const program=await prepare(source);let run=program.start();const before=run.save();run=program.restore(before);assert.equal(run.save(),before);run.resume(7);assert.equal(run.result,22);
  const closureProgram=await prepare(`function outer(){let count=1;function next(){count=count+1;return count;}return next;}
    let next=outer();let calls=[next];yield("save");return calls[0]()+next();`);
  const closureRun=closureProgram.restore(closureProgram.start().save());closureRun.resume(null);assert.equal(closureRun.result,5);
});

test('decisions preserve exact continuation and reject stale or wrong-player responses',async()=>{
  const forge=create(),events=new RF.ReactiveList('events',[],{type:RF.VariableType.STRING});
  forge.defineAction('Record',{execute:([event])=>events.push(event)});
  const program=await prepare(`@Record("start");foreach(i in [1,2,3]){let choice=@Decide("p","Pick",["yes","no"]);@Record(choice);}return 9;`,{},forge);
  let run=program.start();const d=run.getDecision('p'),before=run.save();assert.equal(run.getDecision('other'),null);
  assert.throws(()=>run.answer('other',d.id,'yes'),/no longer available/);assert.throws(()=>run.answer('p',d.id,'bad'),/available choices/);assert.equal(run.save(),before);
  for(let i=0;i<3;i++){run=program.restore(run.save());const decision=run.getDecision('p');run.answer('p',decision.id,'yes');if(i<2)assert.throws(()=>run.answer('p',decision.id,'yes'),/no longer available/);}
  assert.equal(run.result,9);assert.deepEqual(events.toArray(),['start','yes','yes','yes']);
});

test('checkpoint values preserve aliases, cycles, special keys and exact values',async()=>{
  const forge=create({functions:{same:(a,b)=>a===b}});
  const program=await prepare(`yield("save");return same(a,b) && same(a,a.self) && a.__proto__.field == 3;`,{parameters:['a','b']},forge);
  const value=JSON.parse('{"__proto__":{"field":3}}');value.self=value;
  const run=program.restore(program.start({a:value,b:value}).save());run.resume(null);assert.equal(run.result,true);
  const fractionProgram=await prepare('let x=1/3;yield("save");return x+2/3;',{numericType:'fraction'});
  const fractionRun=fractionProgram.restore(fractionProgram.start().save());fractionRun.resume(null);assert.equal(fractionRun.result.toString(),'1');
});

test('malformed continuation frames, scopes, closures and decisions are rejected before mutation',async()=>{
  const program=await prepare(`function f(n){let choice=@Decide("p","Pick",["yes"]);return n;}return f(2);`),run=program.start(),checkpoint=run.checkpoint(),before=run.save();
  const mutate=callback=>{const data=structuredClone(checkpoint),payload=RF.SnapshotCodec.decodeGraph(data.state);callback(payload);data.state=RF.SnapshotCodec.encodeGraph(payload);return data;};
  const mutations=[
    payload=>{payload.state.frames.at(-1).pc=0;},
    payload=>{payload.state.frames[0].extra=true;},
    payload=>{payload.state.frames[0].stack.push(1);},
    payload=>{payload.environments[0].layout=999;},
    payload=>{payload.state.pause.request.choices=[];},
    payload=>{payload.state.pause.slot=999;},
    payload=>{payload.closures[0].functionId=999;},
    payload=>{payload.environments[0].parent=payload.environments[0];},
  ];
  for(const change of mutations){assert.throws(()=>run.restore(mutate(change)),/Invalid|requires|decision/i);assert.equal(run.save(),before);}
  assert.throws(()=>run.restore({...checkpoint,extra:true}),/Invalid/);
  const changed=await prepare(program.source,{hostVersion:'changed'});assert.throws(()=>changed.restore(checkpoint),/same compiled script/);
});

test('script parameter validation never invokes accessors and rejects unportable arrays',()=>{
  const program=create().compile('data','return a;',{parameters:['a']});let reads=0;
  const bindings={};Object.defineProperty(bindings,'a',{enumerable:true,get(){reads++;return 1;}});
  assert.throws(()=>program.start(bindings),/data fields/);assert.equal(reads,0);
  const data={};Object.defineProperty(data,'x',{enumerable:true,get(){reads++;return 1;}});
  assert.throws(()=>program.start({a:data}),/data|accessor|enumerable/);assert.equal(reads,0);
  assert.throws(()=>program.start({a:new Array(1)}),/dense|sparse|array/i);
  for(const value of [()=>1,Symbol('invalid'),NaN,Infinity])assert.throws(()=>program.start({a:value}),/portable|graph|snapshot|Nonfinite/i);
});

test('failed effects and outer transactions restore both globals and continuation bytes',async()=>{
  const forge=create(),gold=new RF.NumberVariable('Gold',1);forge.globals.register('Gold',gold);
  forge.defineAction('Fail',{execute:()=>{gold.value=100;throw new Error('effect failed');}});
  const failed=forge.compile('failed','Gold=Gold+1;@Fail();');assert.throws(()=>failed.start(),/effect failed/);assert.equal(gold.value,1);
  const program=await prepare('Gold=Gold+1;let answer=yield("next");Gold=Gold+answer;return Gold;',{},forge),run=program.start(),before=run.save();
  assert.throws(()=>RF.transaction(()=>{run.resume(5);throw new Error('outer rollback');}),/outer rollback/);
  assert.equal(gold.value,2);assert.equal(run.save(),before);run.resume(5);assert.equal(run.result,7);
});

test('overridden builtins and native property getters cannot escape rollback',()=>{
  const forge=create(),gold=new RF.NumberVariable('gold',0);
  const program=forge.compile('native','return abs(2);');forge.functions.set('abs',()=>{gold.value=5;throw new Error('override');});
  assert.throws(()=>program.start(),/override/);assert.equal(gold.value,0);
  const object={get value(){gold.value=10;throw new Error('getter');}};
  const member=forge.compile('member','return object.value;',{parameters:['object'],portable:false});
  assert.throws(()=>member.start({object},{borrowInputs:true}),/getter/);assert.equal(gold.value,0);
  const callback=forge.compile('callback','return callback();',{parameters:['callback'],portable:false});
  assert.throws(()=>callback.start({callback:()=>{gold.value=5;throw new Error('local callback');}}),/local callback/);assert.equal(gold.value,0);
  const reassigned=forge.compile('reassigned','function calculate(){return 1;} calculate=callback;return calculate();',{parameters:['callback'],portable:false});
  assert.throws(()=>reassigned.start({callback:()=>{gold.value=5;throw new Error('reassigned function');}}),/reassigned function/);assert.equal(gold.value,0);
  const iterable=forge.compile('iterable','foreach(x in source){print(x);}',{parameters:['source'],portable:false});
  const source={*[Symbol.iterator](){gold.value=7;throw new Error('native iterable');}};
  assert.throws(()=>iterable.start({source},{borrowInputs:true}),/native iterable/);assert.equal(gold.value,0);
  const coerced={toString(){gold.value=8;throw new Error('native literal');}};
  const literal=forge.compileIR('literal',{kind:'return',value:{kind:'binary',operation:'+',left:{kind:'literal',value:''},right:{kind:'literal',value:coerced}}},{identity:'literal-v1',portable:false});
  assert.throws(()=>literal.start(),/native literal/);assert.equal(gold.value,0);
});

test('action availability, parameters, diagnostics and nonreturning actions retain contracts',()=>{
  const forge=create();let calls=0;forge.defineAction('Spend',{execute:()=>{calls++;},available:([amount])=>amount<=5,parameters:[{name:'amount'},{name:'reserve',optional:true}]});
  const run=forge.compile('actions','@Spend(8);print(@Spend?(3));@Spend(3);print(@Spend available(9));').start();
  assert.equal(calls,1);assert.deepEqual(run.output,[true,false]);
  assert.throws(()=>forge.compile('unknown','@Missing();'),/Unknown script action/);
  assert.throws(()=>forge.compile('arity','@Spend();'),/number of arguments/);
  assert.throws(()=>forge.compile('value','let x=@Spend(1);'),/does not return/);
  forge.defineAction('Value',{execute:()=>42,returnsValue:true});assert.equal(forge.compile('value-ok','return @Value();').start().result,42);
});

test('RF event triggers apply action restrictions regardless of registration order',()=>{
  const forge=create(),events=new RF.Actions.Event('trigger'),count=new RF.NumberVariable('count',0);
  forge.defineAction('Before',{execute:()=>{count.value++;}});
  forge.defineTrigger('Test',{event:events,disallowedActions:['Before','After']});forge.defineAction('After',{execute:()=>{count.value++;}});forge.defineAction('Allowed',{execute:()=>{count.value++;}});
  const bad=forge.compile('bad','@Allowed();@Before();');forge.register(bad,{triggers:['Test']});assert.throws(()=>events.call({}),/Attempted to call Before/);assert.equal(count.value,0);
  forge.unregister('bad');forge.register(forge.compile('good','@Allowed();'),{triggers:['Test']});events.call({});assert.equal(count.value,1);
  forge.unregister('good');forge.register(forge.compile('late','@After();'),{triggers:['Test']});assert.throws(()=>events.call({}),/Attempted to call After/);assert.equal(count.value,1);
  forge.dispose();events.call({});assert.equal(count.value,1);
});

test('instruction and execution-time budgets roll back observable state',()=>{
  const forge=create(),gold=new RF.NumberVariable('Gold',1);forge.globals.register('Gold',gold);
  const loop=forge.compile('loop','Gold=2;while(true){}');assert.throws(()=>loop.start({}, {instructionLimit:30}),/instruction limit/);assert.equal(gold.value,1);
  let time=0;forge.defineAction('Work',{execute:()=>{time+=20;gold.value=3;}});
  const timed=forge.compile('timed','MaxExecutionTime: 10\nTriggers: Manual\n---\n@Work();');assert.throws(()=>timed.start({}, {now:()=>time}),/execution budget/);assert.equal(gold.value,1);
});

test('prepared programs rebind to independent hosts and RF snapshot helpers retain state',async()=>{
  const forge=create({hostVersion:'host-v1'}),program=await prepare('let x=yield("later");return Gold+x;',{},forge);
  const other=create({hostVersion:'host-v1'});other.globals.register('Gold',new RF.NumberVariable('Gold',20));
  const run=program.start({}, {forge:other});assert.equal(run.forge,other);assert.throws(()=>program.createExecution({forge:create({hostVersion:'wrong'})}),/same host version/);
  const snapshots=new RF.SnapshotManager(),group=snapshots.createGroup('scripts');group.track('run',run);
  const saved=snapshots.captureAll();run.resume(2);assert.equal(run.result,22);
  snapshots.restore(saved);assert.equal(run.status,'yielded');run.resume(5);assert.equal(run.result,25);
});

test('metadata and source-position diagnostics keep CRLF offsets',()=>{
  const forge=create(),program=forge.compile('meta','Title: Example\r\nDescription: First line\r\nsecond line\r\nTriggers: Manual\r\n---\r\nreturn 2;');
  assert.equal(program.metadata.description,'First line\r\nsecond line');assert.equal(program.start().result,2);
  assert.throws(()=>forge.compile('invalid','Triggers: Manual\r\n---\r\n  @Missing();'),error=>error.line===3&&error.column>=3&&/Missing/.test(error.message));
  assert.throws(()=>forge.compile('labels','Title: a\nTitle: b\nTriggers: Manual\n---\nreturn 1;'),/Duplicate metadata/);
  assert.throws(()=>forge.compile('mix','Triggers: Manual, Tick\n---\nreturn 1;'),/additional triggers/);
});

test('authoritative checkpoints exclude wall-clock diagnostics and replay identically',async()=>{
  const program=await prepare('let a=2;yield("save");return a;');
  let time=0;const first=program.start({}, {now:()=>time+=2});
  time=1000;const second=program.start({}, {now:()=>time+=7});
  assert.notEqual(first.workTime,second.workTime);assert.equal(first.save(),second.save());
  const saved=first.save();time+=1000000;assert.equal(first.save(),saved,'idle time does not affect a checkpoint');
  assert.equal(program.restore(saved).workTime,0,'wall-clock profiling begins again in a restored process');
});

test('authored execution tags select semantic roles independently of textual order',()=>{
  const grammar=new GF.Grammar(String.raw`
    program : stmt*
    stmt {stmt} : expr INTO variable {assign no_declare}
      | REPEAT stmt WHILE expr {while}
      | IF expr stmt {if}
      | PRINT expr {print}
      | block
    block {block} : OPEN stmt* CLOSE
    expr {exp} : atom (ADD atom)*
    atom : NUMBER | variable {get}
    variable {var} : NAME
    INTO : /into/
    REPEAT : /repeat/
    WHILE : /while/
    IF : /if/
    PRINT : /print/
    OPEN : /\{/
    CLOSE : /\}/
    ADD : /\+/
    NUMBER : /[0-9]+/ (int)
    NAME : /[a-z][a-z0-9]*/ (KEEP)
  `);
  // Assignment is expression-first; while is statement-first.
  const run=grammar.compile('1 into x repeat { print x 0 into x } while x').start();
  assert.deepEqual(run.output,[1]);
  const functions=new GF.Grammar(String.raw`
    program : stmt*
    stmt {stmt} : FN LPAREN variable... RPAREN AS variable block {func_declare}
      | PRINT expr {print}
      | RETURN expr {return}
    block {block} : OPEN stmt* CLOSE
    expr {exp} : NUMBER | variable {get}
      | CALL LPAREN expr... RPAREN OF variable {func_call}
    variable {var} : NAME
    FN : /fn/
    AS : /as/
    PRINT : /print/
    RETURN : /return/
    CALL : /call/
    OF : /of/
    LPAREN : /\(/
    RPAREN : /\)/
    OPEN : /\{/
    CLOSE : /\}/
    COMMA : /,/
    NUMBER : /[0-9]+/ (int)
    NAME : /[a-z][a-z0-9]*/ (KEEP)
  `);
  assert.deepEqual(functions.compile('fn(value) as identity {return value} print call(7) of identity').start().output,[7]);
});

test('operator overrides are compiled once and keep unrestricted host semantics transactional',()=>{
  const fixture=require('../examples/fixtures/reference-grammars.json').fixtures[0],grammar=new GF.Grammar(fixture.grammar);
  grammar.replaceOpFunction('+',(a,b)=>a*b);const first=grammar.compile('print(3+4);');
  grammar.replaceOpFunction('+',(a,b)=>a-b);const second=grammar.compile('print(3+4);');
  assert.deepEqual(first.start().output,[12]);assert.deepEqual(second.start().output,[-1]);
  const count=new RF.NumberVariable('count',0);grammar.replaceOpFunction('+',()=>{count.value=1;throw new Error('custom op failed');});
  assert.throws(()=>grammar.compile('print(1+1);').start(),/custom op failed/);assert.equal(count.value,0);
});

test('restoration respects call limits and cannot turn a completed result into ready state',async()=>{
  const program=await prepare('function f(n){if(n==0)return yield("base");return f(n-1);}return f(4);'),checkpoint=program.start().checkpoint();
  assert.throws(()=>program.restore(checkpoint,{maxCallDepth:2}),/maximum depth/);
  const finished=await prepare('return 99;'),saved=finished.start().checkpoint(),payload=RF.SnapshotCodec.decodeGraph(saved.state);
  payload.state.status='ready';payload.state.steps=0;saved.state=RF.SnapshotCodec.encodeGraph(payload);
  assert.throws(()=>finished.restore(saved),/lifecycle/);
});
