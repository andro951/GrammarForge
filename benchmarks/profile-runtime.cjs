'use strict';
// Profile the final accepted or optimized VM in one realm. Keep unrelated CPU
// workloads idle; timings are reported by separate benchmark harnesses.
const path=require('node:path');
const root=process.env.GF_PROFILE_ROOT||path.resolve(__dirname,'..');
const GF=require(path.join(root,'index.cjs'));
const RF=GF.reactionForge;
(async()=>{
  const host=new GF.ScriptForge({globals:new RF.GlobalVariableRegistry('profile'),hostVersion:'profile-v1'});
  let observed;host.defineAction('Store',{execute:([value])=>{observed=value;}});
  const pure=host.compile('pure','let total=1;let result=total+x*2;print(result);',{parameters:['x']});
  const action=host.compile('action','@Store(x+1);',{parameters:['x']});
  const recursive=host.compile('recursive','function fact(n){if(n<=1)return 1;return n*fact(n-1);}return fact(8);');
  const nested=host.compile('nested','function outer(n){let total=0;function add(x){total=total+x;}while(n>0){add(n);n=n-1;}return total;}return outer(10);');
  const checkpoint=host.compile('checkpoint','@Store(1);let choice=@Decide("p","Pick",choices);@Store(2);',{parameters:['choices']});
  await checkpoint.prepare();const waiting=checkpoint.start({choices:['yes','no']}),saved=waiting.save();
  const kernels={pure:()=>pure.start({x:3}),action:()=>action.start({x:3}),recursive:()=>recursive.start(),nested:()=>nested.start(),save:()=>waiting.save(),restore:()=>checkpoint.restore(saved),resume:()=>checkpoint.restore(saved).answer('p',1,'yes')};
  const multiplier=Number(process.env.GF_PROFILE_MULTIPLIER||1);
  for(const [name,count] of [['pure',250000],['action',150000],['recursive',60000],['nested',50000],['save',30000],['restore',15000],['resume',15000]]){
    const kernel=kernels[name];for(let i=0;i<5000;i++)kernel();for(let i=0;i<count*multiplier;i++)kernel();
  }
  console.log(JSON.stringify({node:process.version,root,checkpointBytes:saved.length,observed}));
})().catch(error=>{console.error(error);process.exitCode=1;});
