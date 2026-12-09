'use strict';
// Tests corrupt the decoded semantic state then regenerate index metadata.
// This preserves the original mutation cases while checkpoint v2 uses graph
// node indices instead of a second environment-discovery payload graph.
module.exports=(RF,checkpoint,mutate)=>{
  const nodes=[];
  const state=RF.SnapshotCodec.decodeGraph(checkpoint.state,{onNode:(value,index)=>{nodes[index]=value;}});
  const environments=checkpoint.environments.map(index=>nodes[index]),closures=checkpoint.closures.map(index=>nodes[index]);
  // Named test views keep corruption intent readable while v2's private
  // runtime records are compact tuples. The proxies never enter production.
  const slots={state:{status:0,frames:1,output:2,result:3,steps:4,decisionCount:5,pause:6,uninitialized:7,literals:8},frame:{functionId:0,pc:1,env:2,stack:3,returnSlot:4},environment:{layout:0,parent:1,values:2},closure:{functionId:'functionId',environment:'environment'},pause:{kind:0,slot:1,value:2,request:2,id:3},decision:{player:0,prompt:1,choices:2},iterator:{kind:0,items:1,index:2,closed:3}};
  const raw=new WeakMap(),views=new WeakMap(),lists=new WeakMap();
  const list=(value,wrap)=>{
    if(lists.has(value))return lists.get(value);
    const proxy=new Proxy(value,{
      get(target,key,receiver){const value=Reflect.get(target,key,receiver);return typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key)?wrap(value):value;},
      set(target,key,value){return Reflect.set(target,key,raw.get(value)??value);}
    });lists.set(value,proxy);raw.set(proxy,value);return proxy;
  };
  const view=(value,kind)=>{
    if(value===null)return value;if(views.has(value))return views.get(value);
    const proxy=new Proxy(value,{
      get(target,key){
        if(!Object.hasOwn(slots[kind],key))return Reflect.get(target,key);
        const result=target[slots[kind][key]];
        if(kind==='state'&&key==='frames')return list(result,value=>view(value,'frame'));
        if(kind==='state'&&key==='pause')return view(result,'pause');
        if(kind==='frame'&&key==='env'||kind==='environment'&&key==='parent'||kind==='closure'&&key==='environment')return view(result,'environment');
        if(kind==='pause'&&key==='request')return view(result,'decision');
        if(kind==='environment'&&key==='values')return list(result,value=>Array.isArray(value)&&value.length===4&&value[0]==='array'?view(value,'iterator'):value);
        return result;
      },
      set(target,key,value){if(Object.hasOwn(slots[kind],key))target[slots[kind][key]]=raw.get(value)??value;else if(Array.isArray(target))target.push(value);else target[key]=value;return true;},
      deleteProperty(target,key){if(Object.hasOwn(slots[kind],key)&&Array.isArray(target))target.splice(slots[kind][key],1);else Reflect.deleteProperty(target,key);return true;}
    });views.set(value,proxy);raw.set(proxy,value);return proxy;
  };
  mutate({state:view(state,'state'),environments:environments.map(value=>view(value,'environment')),closures:closures.map(value=>view(value,'closure'))});
  const environmentSet=new Set(environments),closureSet=new Set(closures),environmentIds=[],closureIds=[];
  checkpoint.state=RF.SnapshotCodec.encodeGraph(state,{onNode:(value,index)=>{if(environmentSet.has(value))environmentIds.push(index);if(closureSet.has(value))closureIds.push(index);}});
  checkpoint.environments=environmentIds;checkpoint.closures=closureIds;
  return checkpoint;
};
