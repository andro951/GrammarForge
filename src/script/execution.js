const sfClosures = new WeakSet();
const sfClosureOwners = new WeakMap();
const sfEnvironments = new WeakSet();
const sfEnvironment = (program, layout, parent, uninitialized) => {
  const environment = { layout, parent, values: new Array(program.layouts[layout].names.length).fill(uninitialized) };
  sfEnvironments.add(environment); return environment;
};
const sfClosure = (program, functionId, environment) => {
  const closure = Object.freeze({ functionId, environment }); sfClosures.add(closure);sfClosureOwners.set(closure,program); return closure;
};
const sfAddress = (environment, depth) => { while (depth--) environment = environment.parent; return environment; };
const sfReadyState = () => ({ status:'ready',frames:[],output:[],result:undefined,steps:0,decisionCount:0,pause:null,uninitialized:sfUninitialized });

let ScriptExecution = class ScriptExecution {
  constructor(program, { forge = program.forge, context = forge?.context, instructionLimit = forge?.instructionLimit ?? 100000,
      maxCallDepth = forge?.maxCallDepth ?? 256, maxExecutionTime=program.metadata.maxExecutionTime??Infinity, now = sfClock, trigger = null, borrowInputs = false } = {}) {
    if (!program || !forge || forge!==program.forge&&forge.hostVersion !== program.hostVersion)
      throw new Error('Execution requires a ScriptForge environment with the same host version as its program.');
    if (!sfInteger(instructionLimit,1) || !sfInteger(maxCallDepth,1) || !(maxExecutionTime>0) || typeof now !== 'function') throw new TypeError('Invalid script execution limits or clock.');
    this.program=program; this.forge=forge; this.context=context; this.instructionLimit=instructionLimit; this.maxCallDepth=maxCallDepth;
    this.trigger=trigger; this.borrowInputs=borrowInputs; this.maxExecutionTime=maxExecutionTime;this._now=now; this._state=sfReadyState(); this._busy=false; this._disposed=false;
    this._snapshotRevision=null; this._snapshotHelper=null; this._lastError=null;this._workTime=0;
  }
  get status(){return this._disposed?'disposed':this._state.status;}
  get result(){return this._state.result;}
  get output(){return this._state.output.slice();}
  get instructionsExecuted(){return this._state.steps;}
  get workTime(){return this._workTime;}
  get error(){return this._lastError;}
  _assertUsable(){if(this._disposed)throw new Error('Script execution is disposed.');if(this._busy)throw new Error('A script execution cannot reenter itself.');this.forge._assertUsable();}
  _failure(message, instruction, cause){return new ScriptError(message,this.program.source,instruction?.position??0,this.program.name,cause);}
  start(bindings={}) {
    this._assertUsable();if(this.status!=='ready')throw new Error('This script execution has already started.');
    const parameters=this.program.parameters;let values;
    if(bindings instanceof Map){
      if(bindings.size!==parameters.length||parameters.some(name=>!bindings.has(name)))throw new TypeError('Script arguments must match the declared lowercase parameters.');
      values=parameters.map(name=>bindings.get(name));
    }else{
      if(!bindings||typeof bindings!=='object'||Array.isArray(bindings)||Reflect.ownKeys(bindings).length!==parameters.length)throw new TypeError('Script arguments must match the declared lowercase parameters.');
      values=parameters.map(name=>{
        const descriptor=Object.getOwnPropertyDescriptor(bindings,name);
        if(!descriptor||!descriptor.enumerable||!sfOwn(descriptor,'value'))throw new TypeError('Script arguments require enumerable string data fields matching the declared parameters.');
        return descriptor.value;
      });
    }
    if(!this.borrowInputs&&values.some(value=>value!==null&&typeof value==='object'||this.program.portable&&(typeof value==='function'||typeof value==='symbol'||typeof value==='number'&&!Number.isFinite(value))))values=RF.SnapshotCodec.cloneGraph(values);
    const state=sfReadyState();state.status='running';
    const fn=this.program.functions[0],environment=sfEnvironment(this.program,fn.root,null,state.uninitialized);
    for(let index=0;index<parameters.length;index++)environment.values[index]=values[index];
    state.frames.push({functionId:0,pc:0,env:environment,stack:[],returnSlot:-1});
    this._advance(state);return this;
  }
  getDecision(player) {
    const pause=this._state.pause;
    if(this.status!=='waiting'||pause?.kind!=='decision'||pause.request.player!==player)return null;
    return {id:pause.id,prompt:pause.request.prompt,choices:[...pause.request.choices]};
  }
  get yielded(){return this.status==='yielded'?this._state.pause.value:undefined;}
  answer(player,id,choice) {
    this._assertUsable();const pause=this._state.pause;
    if(this.status!=='waiting'||pause?.kind!=='decision'||pause.id!==id||pause.request.player!==player)throw new Error('This player decision is no longer available.');
    if(!pause.request.choices.includes(choice))throw new Error('The answer is not one of the available choices.');
    return this._resume(choice);
  }
  resume(value) {
    this._assertUsable();if(this.status!=='yielded')throw new Error('Generic resume requires a yielded script; use answer for player decisions.');
    return this._resume(value);
  }
  _resume(value) {
    // A staged continuation lets a failed action roll back both RF state and PC.
    const payload=RF.SnapshotCodec.cloneGraph(this._statePayload(this._state));
    const state=payload.state;this._brandState(payload);
    const frame=state.frames.at(-1),pause=state.pause;
    frame.stack[pause.slot]=RF.SnapshotCodec.cloneGraph(value);
    state.pause=null;state.status='running';this._advance(state);return this;
  }
  _advance(state) {
    const previous=this._state,started=this._now();this._busy=true;this._lastError=null;this._segmentFirstStep=state.steps;let elapsed=null;
    const run=()=>{
      this._drive(state,this.instructionLimit);
      elapsed=this._now()-started;
      if(!Number.isFinite(elapsed)||elapsed<0)throw new Error('The script clock moved backwards or returned a nonfinite value.');
      if(elapsed>this.maxExecutionTime)throw new Error(`Script exceeded its ${this.maxExecutionTime} millisecond execution budget.`);
      this._replaceState(state,previous);
    };
    try {
      if(!this.program.hasEffects&&!this.borrowInputs&&!this._snapshotRevision&&!RF.Extensions.inTransaction())run();
      else RF.transaction(run,{record:false});
    } catch(error){this._lastError=error;error.execution??=this;throw error;}
    finally{if(elapsed===null){try{elapsed=this._now()-started;}catch{elapsed=0;}}if(Number.isFinite(elapsed)&&elapsed>=0)this._workTime+=elapsed;this._busy=false;}
  }
  _replaceState(next,previous=this._state) {
    if(RF.Extensions.inTransaction())RF.changeState(this,{apply:()=>{this._state=next;},revert:()=>{this._state=previous;},detail:{kind:'script-continuation',program:this.program.id??this.program.name}});
    else this._state=next;
    if(this._snapshotRevision)this._snapshotRevision.value=this._snapshotRevision.value===Number.MAX_SAFE_INTEGER?0:this._snapshotRevision.value+1;
  }
  _definition(frame){return frame.functionId<0?this.program.fragments[-frame.functionId-1]:this.program.functions[frame.functionId];}
  _closeEnvironment(environment) {
    const slot=this.program.layouts[environment.layout].iterator;
    if(slot===null)return;
    const iterator=environment.values[slot];
    if(iterator&&iterator!==this._state.uninitialized&&iterator.kind==='iterator'&&!iterator.closed){iterator.closed=true;iterator.iterator.return?.();}
  }
  _closeFrame(frame) {
    if(frame.functionId<0)return;
    const root=this._definition(frame).root;
    for(let environment=frame.env;environment;environment=environment.parent){this._closeEnvironment(environment);if(environment.layout===root)break;}
  }
  _drive(state,limit,fragment=false) {
    const firstStep=state.steps,program=this.program,forge=this.forge;
    let currentInstruction=null;
    try {
      while(state.frames.length&&state.pause===null){
        if(state.steps-firstStep>=limit)throw this._failure('The script exceeded its instruction limit without pausing.',currentInstruction);
        const frame=state.frames.at(-1),fn=this._definition(frame),instruction=fn.code[frame.pc++],stack=frame.stack;
        if(!instruction)throw this._failure('Invalid instruction pointer.',currentInstruction);
        currentInstruction=instruction;state.steps++;
        switch(instruction.op){
          case sfOps.CONST:stack.push(instruction.value);break;
          case sfOps.LOAD:{const value=sfAddress(frame.env,instruction.depth).values[instruction.slot];if(value===state.uninitialized)throw new Error(`Local variable '${instruction.name}' is not initialized.`);stack.push(value);break;}
          case sfOps.GLOBAL:stack.push(forge.globals.read(instruction.name));break;
          case sfOps.FUNCTION:{const fn=forge.functions.get(instruction.name)??RF.Expressions.getFunction(instruction.name);if(typeof fn!=='function')throw new Error(`Unresolved function '${instruction.name}'.`);stack.push(fn);break;}
          case sfOps.INIT:if(frame.env.values[instruction.slot]!==state.uninitialized)throw new Error(`Local variable '${program.layouts[frame.env.layout].names[instruction.slot]}' is already initialized.`);else frame.env.values[instruction.slot]=stack.pop();break;
          case sfOps.STORE:{const environment=sfAddress(frame.env,instruction.depth);if(!instruction.initialize&&environment.values[instruction.slot]===state.uninitialized)throw new Error(`Local variable '${program.layouts[environment.layout].names[instruction.slot]}' is not initialized.`);environment.values[instruction.slot]=stack.pop();break;}
          case sfOps.SETGLOBAL:forge.globals.write(instruction.name,stack.pop());break;
          case sfOps.POP:stack.pop();break;
          case sfOps.DUP:stack.push(stack.at(-1));break;
          case sfOps.UNARY:{const value=stack.pop(),result=instruction.callback?instruction.callback(value):RF.Expressions.unary(instruction.operation,value);if(result&&typeof result.then==='function')throw new TypeError('Operator callbacks must complete synchronously.');stack.push(result);break;}
          case sfOps.BINARY:{const right=stack.pop(),left=stack.pop(),result=instruction.callback?instruction.callback(left,right):RF.Expressions.binary(instruction.operation,left,right);if(result&&typeof result.then==='function')throw new TypeError('Operator callbacks must complete synchronously.');stack.push(result);break;}
          case sfOps.OPERATOR:{
            let tag,left,right;
            if(instruction.unary){left=stack.pop();tag=stack.pop();}else{tag=stack.pop();right=stack.pop();left=stack.pop();}
            if(typeof tag!=='string')throw new TypeError('An operator rule callback must return an operator tag.');
            const callback=instruction.lookup?.(instruction.unary&&(tag==='+'||tag==='-')?tag+'#':tag),result=callback?(instruction.unary?callback(left):callback(left,right))
              :instruction.unary?RF.Expressions.unary(tag.replace('#',''),left):RF.Expressions.binary(tag,left,right);
            if(result&&typeof result.then==='function')throw new TypeError('Operator callbacks must complete synchronously.');stack.push(result);break;
          }
          case sfOps.JUMP:frame.pc=instruction.target;break;
          case sfOps.FALSE:if(!RF.Expressions.truthy(stack.pop()))frame.pc=instruction.target;break;
          case sfOps.TRUE:if(RF.Expressions.truthy(stack.pop()))frame.pc=instruction.target;break;
          case sfOps.NOTNULL:if(stack.pop()!=null)frame.pc=instruction.target;break;
          case sfOps.ENTER:frame.env=sfEnvironment(program,instruction.targetLayout,frame.env,state.uninitialized);break;
          case sfOps.LEAVE:for(let index=0;index<instruction.count;index++){this._closeEnvironment(frame.env);frame.env=frame.env.parent;}break;
          case sfOps.CLOSURE:stack.push(sfClosure(program,instruction.functionId,frame.env));break;
          case sfOps.CALL:{
            const args=stack.splice(stack.length-instruction.count,instruction.count),reference=stack.pop();
            const callee=reference&&typeof reference==='object'&&reference.sfMethod===true&&sfClosures.has(reference.callable)?reference.callable:reference;
            if(sfClosures.has(callee)){
              if(sfClosureOwners.get(callee)!==program)throw new Error('A script closure belongs to a different compiled program.');
              const called=program.functions[callee.functionId];
              if(args.length!==called.parameters.length)throw new Error(`Function '${called.name}' requires ${called.parameters.length} arguments, received ${args.length}.`);
              if(state.frames.length>=this.maxCallDepth)throw new Error(`Script call depth exceeded ${this.maxCallDepth}.`);
              if(!program.allowRecursion&&state.frames.some(active=>active.functionId===callee.functionId))throw new Error(`Recursion detected in function '${called.name}'.`);
              const environment=sfEnvironment(program,called.root,callee.environment,state.uninitialized);
              for(let i=0;i<args.length;i++)environment.values[i]=args[i];
              const returnSlot=stack.length;stack.push(null);state.frames.push({functionId:called.id,pc:0,env:environment,stack:[],returnSlot});
            }else{
              const method=callee&&typeof callee==='object'&&callee.sfMethod===true;
              const callable=method?callee.callable:callee;
              if(typeof callable!=='function')throw new TypeError('Attempted to call a nonfunction value.');
              const value=Reflect.apply(callable,method?callee.receiver:undefined,args);
              if(value&&typeof value.then==='function')throw new TypeError('Native script functions must complete synchronously; suspend with yield or @Decide.');
              stack.push(value);
            }break;
          }
          case sfOps.CALLNAME:{
            const args=stack.splice(stack.length-instruction.count,instruction.count),callable=forge.functions.get(instruction.name)??RF.Expressions.getFunction(instruction.name);
            if(typeof callable!=='function')throw new Error(`Unresolved function '${instruction.name}'.`);
            const value=callable(...args);if(value&&typeof value.then==='function')throw new TypeError('Native script functions must complete synchronously; suspend with yield or @Decide.');stack.push(value);break;
          }
          case sfOps.RETURN:{const value=stack.pop();this._closeFrame(frame);state.frames.pop();if(state.frames.length)state.frames.at(-1).stack[frame.returnSlot]=value;else{state.result=value;state.status='finished';}break;}
          case sfOps.PRINT:state.output.push(stack.pop());break;
          case sfOps.ARRAY:stack.push(stack.splice(stack.length-instruction.count,instruction.count));break;
          case sfOps.OBJECT:{const values=stack.splice(stack.length-instruction.keys.length,instruction.keys.length),record={};instruction.keys.forEach((key,index)=>Object.defineProperty(record,key,{value:values[index],enumerable:true,writable:true,configurable:true}));stack.push(record);break;}
          case sfOps.MEMBER:{const property=stack.pop(),object=stack.pop();if(object===null||object===undefined)throw new TypeError('Cannot read a member of null or undefined.');stack.push(object[property]);break;}
          case sfOps.METHOD:{const property=stack.pop(),object=stack.pop();if(object===null||object===undefined)throw new TypeError('Cannot read a method of null or undefined.');stack.push({sfMethod:true,callable:object[property],receiver:object});break;}
          case sfOps.UPDATE:{
            const environment=instruction.address?sfAddress(frame.env,instruction.address.depth):null;
            const before=environment?environment.values[instruction.address.slot]:forge.globals.read(instruction.name);
            if(before===state.uninitialized)throw new Error(`Local variable '${instruction.name}' is not initialized.`);
            const after=RF.Expressions.binary(instruction.operation,before,instruction.unit);
            if(environment)environment.values[instruction.address.slot]=after;else forge.globals.write(instruction.name,after);
            stack.push(instruction.prefix?after:before);break;
          }
          case sfOps.ACTION:case sfOps.AVAILABLE:{
            const args=stack.splice(stack.length-instruction.count,instruction.count);
            stack.push(instruction.op===sfOps.AVAILABLE?forge.actionAvailable(instruction.name,args,this):forge.runAction(instruction.name,args,this));break;
          }
          case sfOps.DECIDE:{
            if(fragment)throw new Error('A JavaScript grammar callback cannot suspend its native stack. Use tagged script functions for resumable calls.');
            const args=stack.splice(stack.length-instruction.count,instruction.count),request=new PlayerDecision(...args),slot=stack.length;
            stack.push(null);state.pause={kind:'decision',id:++state.decisionCount,slot,request:{player:request.player,prompt:request.prompt,choices:[...request.choices]}};state.status='waiting';break;
          }
          case sfOps.YIELD:{
            if(fragment)throw new Error('A JavaScript grammar callback cannot suspend its native stack.');
            const value=stack.pop(),slot=stack.length;stack.push(null);state.pause={kind:'yield',slot,value};state.status='yielded';break;
          }
          case sfOps.ITER_INIT:{
            const iterable=stack.pop();
            if(Array.isArray(iterable))frame.env.values[instruction.slot]={kind:'array',items:iterable,index:0,closed:false};
            else if(!program.portable&&iterable&&typeof iterable[Symbol.iterator]==='function')frame.env.values[instruction.slot]={kind:'iterator',iterator:iterable[Symbol.iterator](),closed:false};
            else throw new TypeError(program.portable?'A resumable foreach requires an array.':'Foreach requires an iterable.');break;
          }
          case sfOps.ITER_NEXT:{
            const iterator=frame.env.values[instruction.slot];
            if(iterator.kind==='array'){
              if(iterator.index>=iterator.items.length){iterator.closed=true;frame.pc=instruction.target;}
              else frame.env.values[instruction.variable]=iterator.items[iterator.index++];
            }else{const item=iterator.iterator.next();if(item.done){iterator.closed=true;frame.pc=instruction.target;}else frame.env.values[instruction.variable]=item.value;}break;
          }
          case sfOps.ITER_CLOSE:this._closeEnvironment(frame.env);break;
          case sfOps.CUSTOM:{
            const wrap=node=>{
              if(node===null)return sfEmptyNode;
              if(Array.isArray(node))return node.map(wrap);
              const handle={...node,kind:node.kind,type:node.type,value:node.value,raw:node.raw,rule:node.rule,tag:node.tag,ruleTag:node.ruleTag,metadata:node.metadata,start:node.start,end:node.end,empty:false};
              if(node.children){const children=node.children.map(wrap);handle.nodes=children.length===1?children[0]:children;handle.expression={tag:node.tag,rule:{name:node.rule}};}
              handle.exec=()=>this._fragment(instruction.fragments.get(node),frame.env,state);
              return handle;
            };
            const children=instruction.node.children.map(wrap),value=instruction.callback(children.length===1?children[0]:children);
            if(value&&typeof value.then==='function')throw new TypeError('Grammar callbacks must complete synchronously.');
            stack.push(value);break;
          }
          default:throw new Error(`Unknown script opcode ${instruction.op}.`);
        }
      }
    }catch(error){
      for(const frame of state.frames){try{this._closeFrame(frame);}catch{/* Preserve the original failure. */}}
      if(error instanceof ScriptError)throw error;throw this._failure(error?.message??String(error),currentInstruction,error);
    }
  }
  _fragment(fragmentId,environment,parent) {
    if(!sfInteger(fragmentId,0,this.program.fragments.length-1))throw new Error('This callback child has no compiled expression.');
    const state={...sfReadyState(),status:'running',uninitialized:parent.uninitialized,steps:parent.steps,output:parent.output,frames:[{functionId:-fragmentId-1,pc:0,env:environment,stack:[],returnSlot:-1}]};
    try{this._drive(state,Math.max(1,this.instructionLimit-(parent.steps-this._segmentFirstStep)),true);return state.result;}finally{parent.steps=state.steps;}
  }
  _statePayload(state) {
    const environments=[],closures=[],seen=new Set();
    const visit=value=>{
      if(value===null||typeof value!=='object'||seen.has(value))return;
      seen.add(value);if(sfEnvironments.has(value))environments.push(value);if(sfClosures.has(value))closures.push(value);
      if(!Array.isArray(value)&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))return;
      for(const key of Reflect.ownKeys(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(sfOwn(descriptor,'value'))visit(descriptor.value);}
    };
    visit(state);return {state,environments,closures};
  }
  _encodeState(state){return RF.SnapshotCodec.encodeGraph(this._statePayload(state));}
  _brandState(payload){payload.environments.forEach(value=>sfEnvironments.add(value));payload.closures.forEach(value=>{sfClosures.add(value);sfClosureOwners.set(value,this.program);});}
  _decodeState(encoded) {
    const payload=RF.SnapshotCodec.decodeGraph(encoded);sfFields(payload,['state','environments','closures']);
    const state=payload.state;sfFields(state,['status','frames','output','result','steps','decisionCount','pause','uninitialized']);
    if(!['ready','waiting','yielded','finished'].includes(state.status)||!sfInteger(state.steps)||!sfInteger(state.decisionCount)||state.decisionCount>state.steps)throw new TypeError('Invalid compiled script checkpoint state.');
    sfFields(state.uninitialized,['kind']);if(state.uninitialized.kind!=='ScriptForge.uninitialized')throw new TypeError('Invalid compiled script checkpoint local sentinel.');
    const environments=sfArray(payload.environments),closures=sfArray(payload.closures),frames=sfArray(state.frames);sfArray(state.output);
    if(frames.length>this.maxCallDepth)throw new TypeError('Invalid compiled script checkpoint: call stack exceeds the configured maximum depth.');
    if(new Set(environments).size!==environments.length||new Set(closures).size!==closures.length)throw new TypeError('Invalid duplicate checkpoint references.');
    const environmentSet=new Set(environments),closureSet=new Set(closures);
    for(const environment of environments){
      sfFields(environment,['layout','parent','values']);const layout=this.program.layouts[environment.layout];
      if(!sfInteger(environment.layout,0,this.program.layouts.length-1)||!layout||sfArray(environment.values).length!==layout.names.length||
          (layout.parent===null?environment.parent!==null:!environmentSet.has(environment.parent)||environment.parent.layout!==layout.parent))throw new TypeError('Invalid compiled script checkpoint lexical environment.');
      if(layout.iterator!==null){const iterator=environment.values[layout.iterator];if(iterator!==state.uninitialized){sfFields(iterator,['kind','items','index','closed']);if(iterator.kind!=='array'||!Array.isArray(iterator.items)||!sfInteger(iterator.index,0,iterator.items.length)||typeof iterator.closed!=='boolean')throw new TypeError('Invalid compiled script checkpoint foreach state.');}}
    }
    for(const closure of closures){
      sfFields(closure,['functionId','environment']);const fn=this.program.functions[closure.functionId];
      if(!sfInteger(closure.functionId,1,this.program.functions.length-1)||!environmentSet.has(closure.environment)||this.program.layouts[fn.root].parent!==closure.environment.layout)throw new TypeError('Invalid compiled script checkpoint closure.');
    }
    for(let index=0;index<frames.length;index++){
      const frame=frames[index];sfFields(frame,['functionId','pc','env','stack','returnSlot']);const fn=this.program.functions[frame.functionId];
      if(!sfInteger(frame.functionId,0,this.program.functions.length-1)||!fn||!sfInteger(frame.pc,1,fn.code.length-1)||!environmentSet.has(frame.env))throw new TypeError('Invalid compiled script checkpoint frame.');
      const next=fn.code[frame.pc],previous=fn.code[frame.pc-1];
      if(next.layout!==frame.env.layout||sfArray(frame.stack).length!==next.stack)throw new TypeError('Invalid compiled script checkpoint stack or scope.');
      let root=frame.env;while(root&&root.layout!==fn.root)root=root.parent;if(!root)throw new TypeError('Invalid compiled script checkpoint function scope.');
      if(index===0){if(frame.functionId!==0||frame.returnSlot!==-1)throw new TypeError('Invalid compiled script checkpoint entry frame.');}
      else{const parent=frames[index-1];if(frame.returnSlot!==parent.stack.length-1||parent.stack[frame.returnSlot]!==null)throw new TypeError('Invalid compiled script checkpoint return slot.');}
      if(index<frames.length-1&&previous.op!==sfOps.CALL)throw new TypeError('Invalid compiled script checkpoint call continuation.');
    }
    if(state.status==='waiting'||state.status==='yielded'){
      if(!frames.length||state.steps<1)throw new TypeError('Invalid compiled script checkpoint suspended stack.');
      const pause=state.pause,frame=frames.at(-1),instruction=this.program.functions[frame.functionId].code[frame.pc-1];
      if(state.status==='waiting'){
        sfFields(pause,['kind','id','slot','request']);sfFields(pause.request,['player','prompt','choices']);new PlayerDecision(pause.request.player,pause.request.prompt,pause.request.choices);
        if(pause.kind!=='decision'||pause.id!==state.decisionCount||!sfInteger(pause.id,1,state.steps)||instruction.op!==sfOps.DECIDE)throw new TypeError('Invalid compiled script checkpoint decision.');
      }else{sfFields(pause,['kind','slot','value']);if(pause.kind!=='yield'||instruction.op!==sfOps.YIELD)throw new TypeError('Invalid compiled script checkpoint yield.');}
      if(pause.slot!==frame.stack.length-1||frame.stack[pause.slot]!==null)throw new TypeError('Invalid compiled script checkpoint suspension slot.');
    }else if(frames.length||state.pause!==null||state.status==='ready'&&(state.steps!==0||state.output.length!==0||state.result!==undefined||state.decisionCount!==0||environments.length||closures.length)||state.status==='finished'&&state.steps===0)throw new TypeError('Invalid compiled script checkpoint lifecycle.');
    // No supplied object becomes an executable closure until validation finishes.
    this._brandState(payload);
    return state;
  }
  checkpoint() {
    this._assertUsable();if(!this.program.id)throw new Error('Await program.prepare() before creating portable checkpoints.');
    if(!this.program.portable||this.borrowInputs)throw new Error('This transient execution does not support portable checkpoints.');
    return {version:1,program:this.program.id,state:this._encodeState(this._state)};
  }
  save(){return JSON.stringify(this.checkpoint());}
  _prepareCheckpoint(checkpoint){
    const data=typeof checkpoint==='string'?JSON.parse(checkpoint):checkpoint;sfFields(data,['version','program','state']);
    if(data.version!==1||!this.program.id||data.program!==this.program.id)throw new Error('The checkpoint requires the same compiled script and host version.');
    return this._decodeState(data.state);
  }
  restore(checkpoint){this._assertUsable();const state=this._prepareCheckpoint(checkpoint);if(this._snapshotRevision||RF.Extensions.inTransaction())RF.transaction(()=>this._replaceState(state),{record:false});else this._replaceState(state);return this;}
  get snapshotSources(){if(!this._snapshotRevision)this._snapshotRevision=new RF.IntegerVariable(`${this.program.name}.continuation`,0);return [this._snapshotRevision];}
  createSnapshotHelper(id){
    this.snapshotSources;
    return new RF.SnapshotHelper(id,{get:()=>this.checkpoint(),prepare:value=>this._prepareCheckpoint(value),set:state=>{this._replaceState(state);},reversible:true});
  }
  dispose(){if(this._disposed)return;RF.Extensions.assertOutsideStateTransaction('Script execution disposal');this._snapshotRevision?.dispose?.();this._disposed=true;this._state=sfReadyState();}
};
