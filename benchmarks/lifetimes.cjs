'use strict';
// Same compiled programs on the same VM; compare the explicitly different
// ownership contracts, without a transient implementation hidden in a test.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const {RF,GF}=require('../testing/helpers/load.cjs');
const median=values=>[...values].sort((a,b)=>a-b)[values.length>>1];
function measure(execute,iterations){
  const loop=Function('execute','iterations','return function(){for(let i=0;i<iterations;i++)execute();}')(execute,iterations);
  for(let i=0;i<3;i++)loop();
  const samples=[];for(let i=0;i<5;i++){const start=performance.now();loop();samples.push((performance.now()-start)/iterations);}
  return {medianMs:median(samples),samplesMs:samples,iterations};
}
const host=new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('lifetimes'),functions:{increment:value=>value+1}});
const amount=new RF.NumberVariable('amount',0);
host.defineAction('Add',{command:new RF.Command('add',{prepare:(_,args)=>args.amount,execute:value=>{amount.value=value;return value;}}),arguments:args=>({amount:args[0]}),returnsValue:true});
const cases=[
  ['constant','return 1;',[],{}],
  ['scalar-parameter','return value*3+1;',['value'],{value:4}],
  ['native-scalar','return increment(value);',['value'],{value:4}],
  ['bound-command','return @Add(value);',['value'],{value:4}],
  ['owned-record','return [value.items,value.items];',['value'],{value:{items:[1,2,3]}}],
  ['recursive','function sum(n){if(n==0)return 0;return n+sum(n-1);}return sum(6);',[],{}]
];
const rows=[];
for(const [name,source,parameters,bindings]of cases){
  const program=host.compile(name,source,{parameters});
  const retained=()=>program.start(bindings).result,transient=()=>program.run(bindings);
  const expected=JSON.stringify(retained());if(JSON.stringify(transient())!==expected)throw new Error(`Different ${name} result.`);
  rows.push({name,retained:measure(retained,20000),transient:measure(transient,20000)});
}
const rfModules=Object.values(require.cache).filter(module=>path.basename(module.filename)==='reactionForge.js');
if(rfModules.length!==1)throw new Error('Benchmark provenance requires one loaded RF bundle.');
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const result={node:process.version,platform:process.platform,architecture:process.arch,measuredAt:new Date().toISOString(),bundleSha256:hash(path.join(__dirname,'../dist/grammarForge.js')),rfBundlePath:rfModules[0].filename,rfBundleSha256:hash(rfModules[0].filename),method:'Five independent warmed samples, 20000 operations per sample. Same compiled plan and bindings; each kernel receives a separate monomorphic loop. Retained start owns a resumable/replayable execution with output and clock diagnostics. Transient run owns temporary locals, returns the result, rejects suspension atomically and disposes; gameplay actions still use RF command admission/transactions. Default input ownership is preserved in both. No timing assertions.',rows};
const output=process.argv.find(value=>value.startsWith('--output='));
if(output)fs.writeFileSync(output.slice(9),JSON.stringify(result,null,2)+'\n');else process.stdout.write(JSON.stringify(result,null,2)+'\n');
