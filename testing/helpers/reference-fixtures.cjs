"use strict";
const reference=require('../../examples/fixtures/reference-grammars.json');

function migratedSource(fixture,source){
  if(fixture.name.startsWith('generic-'))return source.replace(/\bSomeVar\b/g,'someVar');
  if(fixture.name==='cadl')return source.replace(/\b(Toby|Miso|GreenBean|Sleepy|Happy|Angry|Loving|Curious|Excited)\b/g,name=>name[0].toLowerCase()+name.slice(1));
  return source;
}
function makeFixture(GF,fixture){
  const output=[];
  const GrammarTesting={
    funcs:new Map([['abs',Math.abs],['sqrt',Math.sqrt],['round',Math.round],['add',(a,b)=>a+b]]),
    funcs2:new Map([['sum',(...args)=>args.reduce((a,b)=>a+b,0)]])
  };
  const cadl=fixture.support?{
    catTraits:new Map(fixture.support.traits.map(([key,pairs])=>[key,new Map(pairs)])),
    defaultCatTraits:new Map(fixture.support.defaults),random:()=>0.5,
  }:null;
  if(cadl){
    // These are the user's trusted authored fixtures, not runtime source input.
    cadl.makeCatString=new Function('cadl','return ('+fixture.support.rendererSource+');')(cadl);
    cadl.drawCat=traits=>output.push(cadl.makeCatString(traits));
  }
  const functions=fixture.functions.map(definition=>new GF.RuleFunctionDefinition(
    definition.ruleName,definition.expressionString,
    new Function('GrammarTesting','GrammarForge','cadl','return ('+definition.source.replace(/\bMath\.random\(\)/g,'cadl.random()')+');')
      (GrammarTesting,{...GF,NORMAL_CONTROL:undefined},cadl)
  ));
  return {grammar:new GF.Grammar(fixture.grammar,{functions}),output};
}
module.exports={reference,migratedSource,makeFixture};
