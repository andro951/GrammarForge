"use strict";
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {performance}=require('node:perf_hooks');
const {createHash}=require('node:crypto');
const {loadReference,reference}=require('./reference.cjs');
const fixture=require('../examples/fixtures/reference-grammars.json').fixtures[0];
const median=values=>[...values].sort((a,b)=>a-b)[values.length>>1];
function measure(name,fn,iterations,samples=5){
  for(let i=0;i<Math.min(20,iterations);i++)fn();
  const values=[];
  for(let sample=0;sample<samples;sample++){
    const start=performance.now();for(let i=0;i<iterations;i++)fn();
    values.push((performance.now()-start)/iterations);
  }
  return {name,medianMs:median(values),sampleMs:values,iterations};
}
function runGrammarBenchmarks({referenceDir,quick=false,only=null,memory:trueMemory=true}={}){
  const old=loadReference(referenceDir);
  require('../vendor/reaction-forge/reactionForge.js');
  const context=vm.createContext({ReactionForge:globalThis.ReactionForge,console,performance});
  const bundle=fs.readFileSync(path.join(__dirname,'../dist/grammarForge.js'),'utf8');
  vm.runInContext(bundle,context);
  const grammarManifest=require('../src/grammar/manifest.json');
  const sourceHash=createHash('sha256');
  for(const file of grammarManifest.files)sourceHash.update(file+'\0').update(fs.readFileSync(path.join(__dirname,'../src/grammar',file)));
  const GF=context.GrammarForge,grammar=new GF.Grammar(fixture.grammar);
  const small='let a = 3; print(a * 2 + 1);',line='let a = (1 + 2) * 3; print(a);\n';
  const rows=[];
  const pair=(name,baseline,rebuilt,iterations)=>{
    if(only&&!only.includes(name))return;
    const before=measure(name,baseline,iterations,quick?3:5),after=measure(name,rebuilt,iterations,quick?3:5);
    rows.push({name,baselineMs:before.medianMs,rebuiltMs:after.medianMs,speedup:before.medianMs/after.medianMs,baselineSamples:before.sampleMs,rebuiltSamples:after.sampleMs});
  };
  pair('compile-zon',()=>new old.GrammarForge(fixture.grammar,old.ZonGrammar.functions),()=>new GF.Grammar(fixture.grammar),quick?10:30);
  pair('tokenize-small',()=>old.ZonGrammar.gf.lexer.tokenize(small),()=>grammar.tokenize(small),quick?100:1000);
  pair('parse-small',()=>old.ZonGrammar.gf.parse(small),()=>grammar.parse(small),quick?100:1000);
  for(const size of [64,256,1024]){
    const source=line.repeat(size),iterations=quick?1:3;
    pair('tokenize-'+size,()=>old.ZonGrammar.gf.lexer.tokenize(source),()=>grammar.tokenize(source),iterations);
    pair('parse-'+size,()=>old.ZonGrammar.gf.parse(source),()=>grammar.parse(source),iterations);
  }
  const memory=[];
  if(global.gc&&trueMemory){
    // Warm and measure in a fresh collection window; retain a live reference
    // through the post-GC measurement so the optimizer cannot discard results.
    for(const [label,parse] of [['baseline',()=>old.ZonGrammar.gf.parse(small)],['rebuilt-compact',()=>grammar.parse(small)],['rebuilt-full',()=>grammar.parse(small,{compact:false})]]){
      for(let i=0;i<1000;i++)parse();global.gc();
      const before=process.memoryUsage().heapUsed,held=[];
      for(let i=0;i<10000;i++)held.push(parse());global.gc();
      const bytes=process.memoryUsage().heapUsed-before;
      memory.push({name:label,asts:held.length,retainedHeapBytes:bytes,bytesPerAst:bytes/held.length});
      if(!held[0])throw Error('Missing retained AST');
      held.length=0;global.gc();
    }
  }
  return {reference:reference.revision,node:process.version,platform:process.platform,architecture:process.arch,measuredAt:new Date().toISOString(),grammarSourceSha256:sourceHash.digest('hex'),bundleSha256:createHash('sha256').update(bundle).digest('hex'),method:`Both implementations in separate Node vm contexts; ${quick?'three':'five'}-sample median, warmed kernels; no timing assertions.`,rows,memory};
}
module.exports={runGrammarBenchmarks,measure};
if(require.main===module)console.log(JSON.stringify(runGrammarBenchmarks({quick:process.argv.includes('--quick'),only:process.argv.find(x=>x.startsWith('--only='))?.slice(7).split(',')??null,memory:!process.argv.includes('--no-memory')}),null,2));
