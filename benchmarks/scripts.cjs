'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {webcrypto,createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {loadReference,reference}=require('./reference.cjs');
const median=values=>[...values].sort((a,b)=>a-b)[values.length>>1];
function measureKernel(name,execute,iterations,samples){
  // Each pair receives an independent monomorphic hot loop. A shared driver
  // call site otherwise penalizes the first tiny kernel after seeing different
  // function shapes, while the later batch row can inline that same kernel.
  const loop=Function('execute','iterations','return function(){for(let index=0;index<iterations;index++)execute();}')(execute,iterations);
  for(let index=0;index<3;index++)loop();
  const values=[];for(let sample=0;sample<samples;sample++){const start=performance.now();loop();values.push((performance.now()-start)/iterations);}
  return {name,medianMs:median(values),sampleMs:values,iterations};
}
async function measureAsync(name,fn,iterations,samples){
  for(let i=0;i<Math.min(20,iterations);i++)await fn();
  const values=[];
  for(let sample=0;sample<samples;sample++){
    const start=performance.now();for(let i=0;i<iterations;i++)await fn();values.push((performance.now()-start)/iterations);
  }
  return {name,medianMs:median(values),sampleMs:values,iterations};
}
async function runScriptBenchmarks({referenceDir,quick=false}={}){
  // Verify every original byte using the common reference loader, then load
  // both runtimes in this process's ordinary realm. A private function scope
  // isolates the original lexical names without vm-context global proxies.
  loadReference(referenceDir);
  const directory=referenceDir??process.env.GF_REFERENCE_DIR??path.resolve(__dirname,'../../GrammarForgeTesting');
  const loader=fs.readFileSync(path.join(directory,'grammarForgeDevBundle.js'),'utf8');
  const files=[...loader.matchAll(/'\.\/([^']+\.js)'/g)].map(match=>match[1]);
  files.push('zonGrammar/zonGrammar.js','zonScript/zonScript.js');
  const quiet={log(){},warn(){},error:console.error};
  const old=Function('console','performance','crypto','TextEncoder',files.map(file=>fs.readFileSync(path.join(directory,file),'utf8')).join('\n')+'\nreturn {GrammarForge,ScriptForge,ZonGrammar,ZonScript};')(quiet,performance,webcrypto,TextEncoder);
  const {RF,GF}=require('../testing/helpers/load.cjs');
  const source={
    pure:'Triggers: Manual\n---\nlet total=1;let result=total+x*2;print(result);',
    effect:'Triggers: Manual\n---\n@Store(x+1);',
    loop:'Triggers: Manual\n---\nlet total=0;foreach(item in items){total=total+item;}@Store(total);',
    checkpoint:'Triggers: Manual\n---\n@Store(1);let choice=@Decide("player","Pick",choices);@Store(2);',
    recursive:'fact(n){if(n<=1)return 1;return n*fact(n-1);}print(fact(8));',
    nested:'outer(n){let total=0;add(x){total=total+x;}while(n>0){add(n);n=n-1;}return total;}print(outer(10));'
  };
  const oldApi=await Function('GrammarForge','ScriptForge','ZonGrammar','ZonScript','sources',`return (async()=>{
    const sf=new ScriptForge(ZonScript.gf,{disableTryCatch:true});let observed;
    sf.defineScriptAction('Store',([value])=>{observed=value;},()=>true,'benchmark');
    const make=async(name,source,parameters)=>sf.compileScript(new ScriptForge.Script(name,source,sf),{parameters,hostVersion:'benchmark'});
    const pure=await make('pure',sources.pure,['x']),effect=await make('effect',sources.effect,['x']);
    const loop=await make('loop',sources.loop,['items']),checkpoint=await make('checkpoint',sources.checkpoint,['choices']);
    const args={x:3},items=new Map([100,1000,10000].map(n=>[n,{items:Array.from({length:n},(_,i)=>i)}])),decisionArgs={choices:['yes','no']};
    const waiting=checkpoint.start(decisionArgs),saved=waiting.save();
    const gf=new GrammarForge(ZonGrammar.grammar,ZonGrammar.functions),recursive=gf.parse(sources.recursive),nested=gf.parse(sources.nested);
    return {pure:()=>pure.start(args),effect:()=>effect.start(args),loop:n=>loop.start(items.get(n),{instructionLimit:1000000}),
      compile:()=>make('compile',sources.loop,['items']),recursive:()=>gf.exec(recursive,null,null,false),nested:()=>gf.exec(nested,null,null,false),
      save:()=>waiting.save(),restore:()=>checkpoint.load(saved),waiting:()=>checkpoint.start(decisionArgs),checkpointBytes:saved.length,
      roundtrip:()=>{const run=checkpoint.load(checkpoint.start(decisionArgs).save()),d=run.getDecision('player');run.answer('player',d.id,'yes');},
      observed:()=>observed};
  })()`)(old.GrammarForge,old.ScriptForge,old.ZonGrammar,old.ZonScript,source);
  const newApi=await Function('GrammarForge','ReactionForge','grammarSource','sources',`return (async()=>{
    const GF=GrammarForge,RF=ReactionForge,sf=new GF.ScriptForge({hostVersion:'benchmark'});let observed;
    sf.defineAction('Store',{execute:([value])=>{observed=value;}});
    const make=async(name,source,parameters)=>{const p=sf.compile(name,source,{parameters});await p.prepare();return p;};
    const pure=await make('pure',sources.pure,['x']),effect=await make('effect',sources.effect,['x']);
    const loop=await make('loop',sources.loop,['items']),checkpoint=await make('checkpoint',sources.checkpoint,['choices']);
    const args={x:3},items=new Map([100,1000,10000].map(n=>[n,{items:Array.from({length:n},(_,i)=>i)}])),decisionArgs={choices:['yes','no']};
    const waiting=checkpoint.start(decisionArgs),saved=waiting.save();
    const grammar=new GF.Grammar(grammarSource),recursive=grammar.compile(sources.recursive),nested=grammar.compile(sources.nested);
    return {pure:()=>pure.start(args),effect:()=>effect.start(args),loop:n=>loop.start(items.get(n),{instructionLimit:1000000}),
      compile:()=>make('compile',sources.loop,['items']),recursive:()=>recursive.start(),nested:()=>nested.start(),
      save:()=>waiting.save(),restore:()=>checkpoint.restore(saved),waiting:()=>checkpoint.start(decisionArgs),checkpointBytes:saved.length,
      roundtrip:()=>{const run=checkpoint.restore(checkpoint.start(decisionArgs).save()),d=run.getDecision('player');run.answer('player',d.id,'yes');},
      observed:()=>observed};
  })()`)(GF,RF,old.ZonGrammar.grammar,source);
  const rows=[],samples=quick?3:5;
  // Warm every execution shape before any steady-state measurement. The old
  // executor installs per-instance method closures; warming only twenty calls
  // leaves its first tiny-run row at a different JIT tier than later batches.
  for(const api of [oldApi,newApi]){
    for(const name of ['pure','effect','recursive','nested'])for(let index=0;index<(quick?1000:name==='pure'?30000:10000);index++)api[name]();
    for(const count of [100,1000,10000])for(let index=0;index<(quick?2:20);index++)api.loop(count);
    for(const name of ['save','restore','roundtrip'])for(let index=0;index<(quick?50:1000);index++)api[name]();
  }
  const pair=(name,before,after,iterations)=>{
    const a=measureKernel(name,before,iterations,samples),b=measureKernel(name,after,iterations,samples);
    rows.push({name,baselineMs:a.medianMs,rebuiltMs:b.medianMs,speedup:a.medianMs/b.medianMs,baselineSamples:a.sampleMs,rebuiltSamples:b.sampleMs});
  };
  const a=await measureAsync('compile-script-plan',oldApi.compile,quick?30:250,samples),b=await measureAsync('compile-script-plan',newApi.compile,quick?30:250,samples);
  rows.push({name:a.name,baselineMs:a.medianMs,rebuiltMs:b.medianMs,speedup:a.medianMs/b.medianMs,baselineSamples:a.sampleMs,rebuiltSamples:b.sampleMs});
  for(const name of ['pure','effect','recursive','nested'])pair(`execute-${name}`,oldApi[name],newApi[name],quick?300:5000);
  for(const count of [100,1000,10000])pair(`foreach-${count}`,()=>oldApi.loop(count),()=>newApi.loop(count),quick?5:count===100?500:count===1000?50:5);
  pair('checkpoint-save',oldApi.save,newApi.save,quick?100:1000);
  pair('checkpoint-restore',oldApi.restore,newApi.restore,quick?100:1000);
  pair('checkpoint-full-roundtrip',oldApi.roundtrip,newApi.roundtrip,quick?100:1000);
  for(const count of [64,1024])pair(`independent-pure-batch-${count}`,()=>{for(let i=0;i<count;i++)oldApi.pure();},()=>{for(let i=0;i<count;i++)newApi.pure();},quick?2:count===64?50:10);
  const memory=[];
  if(global.gc){
    for(const count of quick?[1000]:[1000,10000])for(const kind of ['pure','waiting'])for(const [runtime,api] of [['baseline',oldApi],['rebuilt',newApi]]){
      for(let i=0;i<1000;i++)api[kind]();global.gc();const before=process.memoryUsage().heapUsed,held=[];
      for(let i=0;i<count;i++)held.push(api[kind]());global.gc();
      const retainedHeapBytes=process.memoryUsage().heapUsed-before;
      memory.push({runtime,kind,count,retainedHeapBytes,bytesPerRun:retainedHeapBytes/count});
      if(held.length!==count||!held[0])throw new Error('Lost retained executions.');held.length=0;global.gc();
    }
  }
  const manifest=require('../src/script/manifest.json'),scriptHash=createHash('sha256');for(const file of manifest.files)scriptHash.update(file+'\0').update(fs.readFileSync(path.join(__dirname,'../src/script',file)));
  const installedRfBundle=path.join(__dirname,'../vendor/reaction-forge/reactionForge.js');
  // RF installs one global instance and intentionally has no CommonJS export.
  // Resolve its loaded bundle from the cache instead of silently attributing
  // an explicit --require candidate preload to the installed vendor copy.
  const loadedRfBundles=Object.values(require.cache).filter(module=>path.basename(module.filename)==='reactionForge.js');
  if(loadedRfBundles.length!==1)throw new Error('Benchmark provenance requires exactly one loaded ReactionForge bundle.');
  const loadedRfBundle=loadedRfBundles[0].filename;
  const hashFile=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return {reference:reference.revision,node:process.version,platform:process.platform,architecture:process.arch,measuredAt:new Date().toISOString(),
    scriptSourceSha256:scriptHash.digest('hex'),bundleSha256:hashFile(path.join(__dirname,'../dist/grammarForge.js')),rfBundleSha256:hashFile(loadedRfBundle),rfBundlePath:loadedRfBundle,installedRfBundleSha256:hashFile(installedRfBundle),
    method:'One ordinary JavaScript realm, original lexical names isolated in a private function scope, byte-verified original. Each kernel has an independent monomorphic inner loop; all execution shapes warmed before five-sample steady-state medians, including 30000 tiny runs and 10000 action/function runs per implementation. Identical sources and arrays; rebuilt effect actions additionally include RF command admission and atomic transactions. workTime excluded from durable state. No timing assertions.',
    rows,memory,checkpointBytes:{baseline:oldApi.checkpointBytes,rebuilt:newApi.checkpointBytes},observed:{baseline:oldApi.observed(),rebuilt:newApi.observed()}};
}
module.exports={runScriptBenchmarks};
if(require.main===module){
  const referenceArg=process.argv.find(arg=>arg.startsWith('--reference=')),output=process.argv.find(arg=>arg.startsWith('--output='));
  runScriptBenchmarks({referenceDir:referenceArg?.slice(12),quick:process.argv.includes('--quick')}).then(result=>{const json=JSON.stringify(result,null,2)+'\n';if(output)fs.writeFileSync(output.slice(9),json);else process.stdout.write(json);}).catch(error=>{console.error(error);process.exitCode=1;});
}
