"use strict";
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto,createHash}=require('node:crypto');
const manifest=require('./reference-manifest.json');
function loadReference(root=process.env.GF_REFERENCE_DIR||path.resolve(__dirname,'../../GrammarForgeTesting')){
  for(const entry of manifest.files){
    const bytes=fs.readFileSync(path.join(root,entry.path));
    const sha=createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex');
    if(sha!==entry.sha)throw Error('Reference differs from '+manifest.revision+': '+entry.path);
  }
  const quiet={log(){},warn(){},error(...args){throw Error(args.join(' '));},assert(condition,...args){if(!condition)throw Error(args.join(' '));}};
  const context=vm.createContext({console:quiet,performance,crypto:webcrypto,TextEncoder});
  const run=file=>vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  const loader=fs.readFileSync(path.join(root,'grammarForgeDevBundle.js'),'utf8');
  for(const match of loader.matchAll(/'\.\/([^']+\.js)'/g))run(match[1]);
  for(const file of ['zonGrammar/zonGrammar.js','zonScript/zonScript.js','testing/grammarTesting.js','exp1/exp1.js','cuppa3/cuppa3.js','cadl/cadlGrammar.js'])run(file);
  return {...vm.runInContext('({GrammarForge,ScriptForge,ZonGrammar,ZonScript,GrammarTesting,Exp1,Cuppa3,cadl})',context),context};
}
module.exports={loadReference,reference:manifest};
