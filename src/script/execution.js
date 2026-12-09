// Private continuation tuples avoid serializing field names and record-entry
// wrappers for every frame and scope. Public programs/instructions remain named
// immutable records. These slots are the single VM/checkpoint schema.
const sfState=Object.freeze({status:0,frames:1,output:2,result:3,steps:4,decisionCount:5,pause:6,uninitialized:7,literals:8});
const sfFrame=Object.freeze({functionId:0,pc:1,env:2,stack:3,returnSlot:4});
const sfEnv=Object.freeze({layout:0,parent:1,values:2});
// Closures stay opaque records: exposing them as arrays would change native
// Array.isArray/foreach semantics. Their environments remain private tuples.
const sfFn=Object.freeze({functionId:'functionId',environment:'environment'});
const sfPause=Object.freeze({kind:0,slot:1,value:2,request:2,id:3});
const sfDecision=Object.freeze({player:0,prompt:1,choices:2});
const sfIterator=Object.freeze({kind:0,items:1,iterator:1,index:2,closed:3});
const sfTuple=(value,length,label)=>{if(!Array.isArray(value)||value.length!==length)throw new TypeError(`Invalid compiled script checkpoint ${label}.`);return value;};
const sfClosureOwners = new WeakMap();
const sfEnvironments = new WeakSet();
const sfEnvironment = (program, layout, parent, uninitialized, tracked=true, initial=null) => {
  const count=program.layouts[layout].names.length;
  const values=initial?.length===count?initial:count===0?[]:count===1?[uninitialized]:new Array(count).fill(uninitialized);
  if(initial&&values!==initial)for(let index=0;index<initial.length;index++)values[index]=initial[index];
  const environment=[layout,parent,values];
  if(tracked&&program.portable)sfEnvironments.add(environment);
  return environment;
};
const sfClosure = (program, functionId, environment) => {
  const closure = Object.freeze({functionId,environment}); sfClosureOwners.set(closure,program); return closure;
};
const sfAddress = (environment, depth) => { while (depth--) environment = environment[sfEnv.parent]; return environment; };
const sfReadyState = (captureOutput=true,literals=false) => {const state=['ready',[],captureOutput?[]:null,undefined,0,0,null,sfUninitialized];if(literals)state.push(null);return state;};
const sfSharedReadyState=sfDeepFreeze(sfReadyState()),sfSharedLiteralReadyState=sfDeepFreeze(sfReadyState(true,true));

let ScriptExecution = class ScriptExecution {
  constructor(program, { forge = program.forge, context = forge?.context, instructionLimit = forge?.instructionLimit ?? 100000,
      maxCallDepth = forge?.maxCallDepth ?? 256, maxExecutionTime=program.metadata.maxExecutionTime??Infinity, now = sfClock, trigger = null, borrowInputs = false,
      lifetime='retained',measureTime=true,captureOutput=true } = {}) {
    if (!program || !forge || forge!==program.forge&&forge.hostVersion !== program.hostVersion)
      throw new Error('Execution requires a ScriptForge environment with the same host version as its program.');
    if (!sfInteger(instructionLimit,1) || !sfInteger(maxCallDepth,1) || !(maxExecutionTime>0) || typeof now !== 'function') throw new TypeError('Invalid script execution limits or clock.');
    if(lifetime!=='retained'&&lifetime!=='transient'||typeof measureTime!=='boolean'||typeof captureOutput!=='boolean')throw new TypeError('Invalid script execution ownership or diagnostics options.');
    if(lifetime==='retained'&&!captureOutput)throw new TypeError('Retained executions preserve their output.');
    this.program=program; this.forge=forge; this.context=context; this.instructionLimit=instructionLimit; this.maxCallDepth=maxCallDepth;
    this.trigger=trigger; this.borrowInputs=borrowInputs; this.maxExecutionTime=maxExecutionTime;this._now=now;this._lifetime=lifetime;
    this._measureTime=measureTime||maxExecutionTime!==Infinity;this._captureOutput=captureOutput;this._ownsValues=program.portable&&!borrowInputs&&lifetime==='retained';
    this._state=lifetime==='transient'?this._newState():program.literals.length?sfSharedLiteralReadyState:sfSharedReadyState; this._busy=false; this._disposed=false;this._hostReferences=false;this._hasBorrowedValues=false;
    this._snapshotRevision=null; this._snapshotHelper=null; this._lastError=null;this._workTime=0;
  }
  get status(){return this._disposed?'disposed':this._state[sfState.status];}
  get lifetime(){return this._lifetime;}
  get result(){return this._exportValue(this._state[sfState.result]);}
  get output(){return this._ownsValues?this._cloneValue(this._state[sfState.output]):this._state[sfState.output]?.slice()??[];}
  get instructionsExecuted(){return this._state[sfState.steps];}
  get workTime(){return this._workTime;}
  get error(){return this._lastError;}
  _newState(){return sfReadyState(this._captureOutput,this.program.literals.length!==0);}
  _assertUsable(){if(this._disposed)throw new Error('Script execution is disposed.');if(this._busy)throw new Error('A script execution cannot reenter itself.');this.forge._assertUsable();}
  _failure(message, instruction, cause){return new ScriptError(message,this.program.source,instruction?.position??0,this.program.name,cause);}
  start(bindings=sfEmptyBindings) {
    this._assertUsable();if(this.status!=='ready')throw new Error('This script execution has already started.');
    if(this.lifetime==='retained')RF.Extensions.assertOperationMutation();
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
    this._hasBorrowedValues=this.borrowInputs&&values.some(sfObjectValue);
    if(!this.borrowInputs&&values.some(value=>value!==null&&typeof value==='object'||this.program.portable&&(typeof value==='function'||typeof value==='symbol'||typeof value==='number'&&!Number.isFinite(value))))values=this._cloneValue(values,true);
    const state=this.lifetime==='transient'?this._state:this._newState();state[sfState.status]='running';
    const fn=this.program.functions[0],environment=sfEnvironment(this.program,fn.root,null,state[sfState.uninitialized],this.lifetime==='retained',values);
    state[sfState.frames].push([0,0,environment,[],-1]);
    this._advance(state);return this;
  }
  getDecision(player) {
    const pause=this._state[sfState.pause];
    if(this.status!=='waiting'||pause?.[sfPause.kind]!=='decision'||pause[sfPause.request][sfDecision.player]!==player)return null;
    return {id:pause[sfPause.id],prompt:pause[sfPause.request][sfDecision.prompt],choices:[...pause[sfPause.request][sfDecision.choices]]};
  }
  get yielded(){return this.status==='yielded'?this._exportValue(this._state[sfState.pause][sfPause.value]):undefined;}
  answer(player,id,choice) {
    this._assertUsable();const pause=this._state[sfState.pause];
    if(this.status!=='waiting'||pause?.[sfPause.kind]!=='decision'||pause[sfPause.id]!==id||pause[sfPause.request][sfDecision.player]!==player)throw new Error('This player decision is no longer available.');
    if(!pause[sfPause.request][sfDecision.choices].includes(choice))throw new Error('The answer is not one of the available choices.');
    return this._resume(choice);
  }
  resume(value) {
    this._assertUsable();if(this.status!=='yielded')throw new Error('Generic resume requires a yielded script; use answer for player decisions.');
    return this._resume(value);
  }
  _resume(value) {
    if(this.lifetime==='retained')RF.Extensions.assertOperationMutation();
    // A staged continuation lets a failed action roll back both RF state and PC.
    if(this.lifetime==='transient')throw new Error('A transient execution cannot resume.');
    const state=this._cloneState(this._state);
    const frame=state[sfState.frames].at(-1),pause=state[sfState.pause];
    frame[sfFrame.stack][pause[sfPause.slot]]=this._cloneValue(value,true);
    state[sfState.pause]=null;state[sfState.status]='running';this._advance(state);return this;
  }
  _advance(state) {
    const previous=this._state,started=this._measureTime?this._now():0;this._busy=true;this._lastError=null;this._segmentFirstStep=state[sfState.steps];this._hostReferences=false;let elapsed=null;
    const run=()=>{
      this._drive(state,this.instructionLimit);
      if(state[sfState.status]==='finished'&&this.program.literals.length)state[sfState.literals]=null;
      if(this.lifetime==='transient'&&state[sfState.status]!=='finished')throw new Error('Synchronous script execution cannot suspend; use a retained execution.');
      if(this._measureTime){
        elapsed=this._now()-started;
        if(!Number.isFinite(elapsed)||elapsed<0)throw new Error('The script clock moved backwards or returned a nonfinite value.');
        if(elapsed>this.maxExecutionTime)throw new Error(`Script exceeded its ${this.maxExecutionTime} millisecond execution budget.`);
      }
      // Native callbacks may mutate their borrowed arguments synchronously.
      // Once the segment publishes, retained portable state owns a detached
      // graph so a host cannot later mutate it outside RF tracking.
      if(this._ownsValues&&this._hostReferences)state=this._cloneState(state,true);
      this._replaceState(state,previous);
    };
    try {
      if(this.lifetime==='transient'&&RF.Extensions.isCalculating()||!this.program.hasEffects&&!this._hasBorrowedValues&&!this._snapshotRevision&&(this.lifetime==='transient'||!RF.Extensions.inTransaction()))run();
      else RF.transaction(run,{record:false});
    } catch(error){this._lastError=error;error.execution??=this;throw error;}
    finally{if(this._measureTime&&elapsed===null){try{elapsed=this._now()-started;}catch{elapsed=0;}}if(Number.isFinite(elapsed)&&elapsed>=0)this._workTime+=elapsed;this._busy=false;}
  }
  _replaceState(next,previous=this._state) {
    if(this.lifetime==='retained'&&RF.Extensions.inTransaction())RF.changeState(this,{apply:()=>{this._state=next;},revert:()=>{this._state=previous;},detail:{kind:'script-continuation',program:this.program.id??this.program.name}});
    else{if(this.lifetime==='retained')RF.Extensions.markStateMutation(this);this._state=next;}
    if(this._snapshotRevision)this._snapshotRevision.value=this._snapshotRevision.value===Number.MAX_SAFE_INTEGER?0:this._snapshotRevision.value+1;
  }
  _cloneValue(value,admitClosures=false){
    if(value===null||typeof value!=='object')return RF.SnapshotCodec.cloneGraph(value);
    const closures=[],environments=[];let sentinel=null;
    const result=RF.SnapshotCodec.cloneGraph(value,{onClone:(source,target)=>{
      if(source===sfUninitialized)sentinel=target;
      if(sfEnvironments.has(source)){sfEnvironments.add(target);environments.push(target);}
      if(sfClosureOwners.has(source)){
        if(sfClosureOwners.get(source)!==this.program)throw new TypeError('A script closure belongs to a different compiled program.');
        sfClosureOwners.set(target,this.program);closures.push(target);
      }
    }});
    if(admitClosures&&closures.length){
      const seen=new Set();
      for(const closure of closures){
        const fn=this.program.functions[closure[sfFn.functionId]];
        if(!fn||!sfInteger(closure[sfFn.functionId],1,this.program.functions.length-1))throw new TypeError('Invalid imported script closure.');
        let environment=closure[sfFn.environment],expected=this.program.layouts[fn.root].parent;
        while(expected!==null){
          sfTuple(environment,3,'imported closure environment');
          const layout=this.program.layouts[expected];
          if(environment[sfEnv.layout]!==expected||!Array.isArray(environment[sfEnv.values])||environment[sfEnv.values].length!==layout.names.length)throw new TypeError('Invalid imported script closure environment.');
          if(seen.has(environment))break;
          seen.add(environment);if(!sfEnvironments.has(environment)){sfEnvironments.add(environment);environments.push(environment);}
          environment=environment[sfEnv.parent];expected=layout.parent;
        }
        if(expected===null&&environment!==null)throw new TypeError('Invalid imported script closure parent.');
      }
    }
    // A closure exported from a temporary run can later enter a retained run
    // of the same program. Normalize only the branded uninitialized sentinel;
    // ordinary empty arrays remain ordinary caller data.
    if(sentinel!==null)for(const environment of environments)for(let slot=0;slot<environment[sfEnv.values].length;slot++)if(environment[sfEnv.values][slot]===sentinel)environment[sfEnv.values][slot]=sfUninitialized;
    for(const closure of closures)Object.freeze(closure);
    return result;
  }
  _cloneState(state,admitClosures=false){const next=this._cloneValue(state,admitClosures);next[sfState.uninitialized]=sfUninitialized;return next;}
  _exportValue(value){return this._ownsValues&&sfObjectValue(value)?this._cloneValue(value):value;}
  _hostValue(value){
    if(this._ownsValues&&(sfObjectValue(value)||typeof value==='symbol'||typeof value==='number'&&!Number.isFinite(value))){
      if(!sfObjectValue(value)||!Object.isFrozen(value)||!(value instanceof RF.Fraction||value instanceof RF.BigFraction||value instanceof RF.BigNumber||value instanceof RF.Color||value instanceof RF.Point))this._hostReferences=true;
    }
    return value;
  }
  _hostArguments(args){if(this._ownsValues&&!this._hostReferences)for(const value of args){this._hostValue(value);if(this._hostReferences)break;}return args;}
  _definition(frame){return frame[sfFrame.functionId]<0?this.program.fragments[-frame[sfFrame.functionId]-1]:this.program.functions[frame[sfFrame.functionId]];}
  _closeEnvironment(environment) {
    const slot=this.program.layouts[environment[sfEnv.layout]].iterator;
    if(slot===null)return;
    const iterator=environment[sfEnv.values][slot];
    if(iterator&&iterator!==this._state[sfState.uninitialized]&&iterator[sfIterator.kind]==='iterator'&&!iterator[sfIterator.closed]){iterator[sfIterator.closed]=true;iterator[sfIterator.iterator].return?.();}
  }
  _closeFrame(frame) {
    if(frame[sfFrame.functionId]<0)return;
    const root=this._definition(frame).root;
    for(let environment=frame[sfFrame.env];environment;environment=environment[sfEnv.parent]){this._closeEnvironment(environment);if(environment[sfEnv.layout]===root)break;}
  }
  _drive(state,limit,fragment=false) {
    const firstStep=state[sfState.steps],program=this.program,forge=this.forge;
    let currentInstruction=null,frame=state[sfState.frames][state[sfState.frames].length-1],code=frame?this._definition(frame).code:null,stack=frame?.[sfFrame.stack];
    try {
      while(state[sfState.frames].length&&state[sfState.pause]===null){
        if(state[sfState.steps]-firstStep>=limit)throw this._failure('The script exceeded its instruction limit without pausing.',currentInstruction);
        const instruction=code[frame[sfFrame.pc]++];
        if(!instruction)throw this._failure('Invalid instruction pointer.',currentInstruction);
        currentInstruction=instruction;state[sfState.steps]++;
        switch(instruction.op){
          case sfOps.CONST:stack.push(instruction.literalIndex===undefined?instruction.value:(state[sfState.literals]??=this._cloneValue(program.literals))[instruction.literalIndex]);break;
          case sfOps.LOAD:{const value=sfAddress(frame[sfFrame.env],instruction.depth)[sfEnv.values][instruction.slot];if(value===state[sfState.uninitialized])throw new Error(`Local variable '${instruction.name}' is not initialized.`);stack.push(value);break;}
          case sfOps.GLOBAL:stack.push(this._hostValue(forge.globals.read(instruction.name)));break;
          case sfOps.FUNCTION:{const fn=forge.functions.get(instruction.name)??RF.Expressions.getFunction(instruction.name);if(typeof fn!=='function')throw new Error(`Unresolved function '${instruction.name}'.`);stack.push(fn);break;}
          case sfOps.INIT:if(frame[sfFrame.env][sfEnv.values][instruction.slot]!==state[sfState.uninitialized])throw new Error(`Local variable '${program.layouts[frame[sfFrame.env][sfEnv.layout]].names[instruction.slot]}' is already initialized.`);else frame[sfFrame.env][sfEnv.values][instruction.slot]=stack.pop();break;
          case sfOps.STORE:{const environment=sfAddress(frame[sfFrame.env],instruction.depth);if(!instruction.initialize&&environment[sfEnv.values][instruction.slot]===state[sfState.uninitialized])throw new Error(`Local variable '${program.layouts[environment[sfEnv.layout]].names[instruction.slot]}' is not initialized.`);environment[sfEnv.values][instruction.slot]=stack.pop();break;}
          case sfOps.SETGLOBAL:forge.globals.write(instruction.name,this._hostValue(stack.pop()));break;
          case sfOps.POP:stack.pop();break;
          case sfOps.DUP:stack.push(stack.at(-1));break;
          case sfOps.UNARY:{const value=stack.pop(),result=instruction.callback?instruction.callback(this._hostValue(value)):RF.Expressions.unary(instruction.operation,value);if(result&&typeof result.then==='function')throw new TypeError('Operator callbacks must complete synchronously.');stack.push(instruction.callback?this._hostValue(result):result);break;}
          case sfOps.BINARY:{const right=stack.pop(),left=stack.pop(),result=instruction.callback?instruction.callback(this._hostValue(left),this._hostValue(right)):RF.Expressions.binary(instruction.operation,left,right);if(result&&typeof result.then==='function')throw new TypeError('Operator callbacks must complete synchronously.');stack.push(instruction.callback?this._hostValue(result):result);break;}
          case sfOps.OPERATOR:{
            let tag,left,right;
            if(instruction.unary){left=stack.pop();tag=stack.pop();}else{tag=stack.pop();right=stack.pop();left=stack.pop();}
            if(typeof tag!=='string')throw new TypeError('An operator rule callback must return an operator tag.');
            const callback=instruction.lookup?.(instruction.unary&&(tag==='+'||tag==='-')?tag+'#':tag),result=callback?(instruction.unary?callback(this._hostValue(left)):callback(this._hostValue(left),this._hostValue(right)))
              :instruction.unary?RF.Expressions.unary(tag.replace('#',''),left):RF.Expressions.binary(tag,left,right);
            if(result&&typeof result.then==='function')throw new TypeError('Operator callbacks must complete synchronously.');stack.push(callback?this._hostValue(result):result);break;
          }
          case sfOps.JUMP:frame[sfFrame.pc]=instruction.target;break;
          case sfOps.FALSE:if(!RF.Expressions.truthy(stack.pop()))frame[sfFrame.pc]=instruction.target;break;
          case sfOps.TRUE:if(RF.Expressions.truthy(stack.pop()))frame[sfFrame.pc]=instruction.target;break;
          case sfOps.NOTNULL:if(stack.pop()!=null)frame[sfFrame.pc]=instruction.target;break;
          case sfOps.ENTER:frame[sfFrame.env]=sfEnvironment(program,instruction.targetLayout,frame[sfFrame.env],state[sfState.uninitialized],this.lifetime==='retained');break;
          case sfOps.LEAVE:for(let index=0;index<instruction.count;index++){this._closeEnvironment(frame[sfFrame.env]);frame[sfFrame.env]=frame[sfFrame.env][sfEnv.parent];}break;
          case sfOps.CLOSURE:stack.push(sfClosure(program,instruction.functionId,frame[sfFrame.env]));break;
          case sfOps.CALL:{
            const count=instruction.count,argumentStart=stack.length-count,reference=stack[argumentStart-1];
            const callee=reference&&typeof reference==='object'&&reference.sfMethod===true&&sfClosureOwners.has(reference.callable)?reference.callable:reference;
            const owner=sfClosureOwners.get(callee);
            if(owner!==undefined){
              if(owner!==program)throw new Error('A script closure belongs to a different compiled program.');
              const called=program.functions[callee[sfFn.functionId]];
              if(count!==called.parameters.length)throw new Error(`Function '${called.name}' requires ${called.parameters.length} arguments, received ${count}.`);
              if(state[sfState.frames].length>=this.maxCallDepth)throw new Error(`Script call depth exceeded ${this.maxCallDepth}.`);
              if(!program.allowRecursion&&state[sfState.frames].some(active=>active[sfFrame.functionId]===callee[sfFn.functionId]))throw new Error(`Recursion detected in function '${called.name}'.`);
              const environment=sfEnvironment(program,called.root,callee[sfFn.environment],state[sfState.uninitialized],this.lifetime==='retained');
              for(let i=0;i<count;i++)environment[sfEnv.values][i]=stack[argumentStart+i];
              const returnSlot=argumentStart-1;stack.length=argumentStart;stack[returnSlot]=null;
              frame=[called.id,0,environment,[],returnSlot];state[sfState.frames].push(frame);code=called.code;stack=frame[sfFrame.stack];
            }else{
              const method=callee&&typeof callee==='object'&&callee.sfMethod===true,callable=method?callee.callable:callee;
              if(typeof callable!=='function')throw new TypeError('Attempted to call a nonfunction value.');
              const value=this._nativeCall(callable,method?callee.receiver:undefined,stack,argumentStart,count);
              stack.length=argumentStart-1;stack.push(value);
            }break;
          }
          case sfOps.CALLNAME:{
            const callable=forge.functions.get(instruction.name)??RF.Expressions.getFunction(instruction.name);
            if(typeof callable!=='function')throw new Error(`Unresolved function '${instruction.name}'.`);
            const start=stack.length-instruction.count,value=this._nativeCall(callable,undefined,stack,start,instruction.count);
            stack.length=start;stack.push(value);break;
          }
          case sfOps.RETURN:{const value=stack.pop(),returnSlot=frame[sfFrame.returnSlot];this._closeFrame(frame);state[sfState.frames].pop();if(state[sfState.frames].length){frame=state[sfState.frames][state[sfState.frames].length-1];code=this._definition(frame).code;stack=frame[sfFrame.stack];stack[returnSlot]=value;}else{state[sfState.result]=value;state[sfState.status]='finished';}break;}
          case sfOps.PRINT:{const value=stack.pop();if(state[sfState.output])state[sfState.output].push(value);break;}
          case sfOps.ARRAY:stack.push(stack.splice(stack.length-instruction.count,instruction.count));break;
          case sfOps.OBJECT:{const start=stack.length-instruction.keys.length,record={};for(let index=0;index<instruction.keys.length;index++){const key=instruction.keys[index],value=stack[start+index];Object.defineProperty(record,key,{value,enumerable:true,writable:true,configurable:true});}stack.length=start;stack.push(record);break;}
          case sfOps.MEMBER:{
            const property=stack.pop(),object=stack.pop();if(object===null||object===undefined)throw new TypeError('Cannot read a member of null or undefined.');
            this._hostValue(property);
            const descriptor=this._ownsValues&&sfObjectValue(object)?Object.getOwnPropertyDescriptor(object,property):null;
            if(descriptor&&sfOwn(descriptor,'value'))stack.push(descriptor.value);
            else{this._hostValue(object);stack.push(this._hostValue(object[property]));}
            break;
          }
          case sfOps.METHOD:{
            const property=stack.pop(),object=stack.pop();if(object===null||object===undefined)throw new TypeError('Cannot read a method of null or undefined.');
            this._hostValue(property);
            const descriptor=this._ownsValues&&sfObjectValue(object)?Object.getOwnPropertyDescriptor(object,property):null;
            if(!descriptor||!sfOwn(descriptor,'value'))this._hostValue(object);
            const callable=descriptor&&sfOwn(descriptor,'value')?descriptor.value:object[property];
            stack.push({sfMethod:true,callable,receiver:object});break;
          }
          case sfOps.UPDATE:{
            const environment=instruction.address?sfAddress(frame[sfFrame.env],instruction.address.depth):null;
            const before=environment?environment[sfEnv.values][instruction.address.slot]:forge.globals.read(instruction.name);
            if(before===state[sfState.uninitialized])throw new Error(`Local variable '${instruction.name}' is not initialized.`);
            const after=RF.Expressions.binary(instruction.operation,before,instruction.unit);
            if(environment)environment[sfEnv.values][instruction.address.slot]=after;else forge.globals.write(instruction.name,after);
            stack.push(instruction.prefix?after:before);break;
          }
          case sfOps.ACTION:case sfOps.AVAILABLE:{
            const args=this._hostArguments(stack.splice(stack.length-instruction.count,instruction.count));
            stack.push(this._hostValue(instruction.op===sfOps.AVAILABLE?forge.actionAvailable(instruction.name,args,this):forge.runAction(instruction.name,args,this)));break;
          }
          case sfOps.DECIDE:{
            if(fragment)throw new Error('A JavaScript grammar callback cannot suspend its native stack. Use tagged script functions for resumable calls.');
            const args=stack.splice(stack.length-instruction.count,instruction.count),request=new PlayerDecision(...args),slot=stack.length;
            stack.push(null);state[sfState.pause]=['decision',slot,[request.player,request.prompt,[...request.choices]],++state[sfState.decisionCount]];state[sfState.status]='waiting';break;
          }
          case sfOps.YIELD:{
            if(fragment)throw new Error('A JavaScript grammar callback cannot suspend its native stack.');
            const value=stack.pop(),slot=stack.length;stack.push(null);state[sfState.pause]=['yield',slot,value,0];state[sfState.status]='yielded';break;
          }
          case sfOps.ITER_INIT:{
            const iterable=stack.pop();
            if(Array.isArray(iterable))frame[sfFrame.env][sfEnv.values][instruction.slot]=['array',iterable,0,false];
            else if(!program.portable&&iterable&&typeof iterable[Symbol.iterator]==='function')frame[sfFrame.env][sfEnv.values][instruction.slot]=['iterator',iterable[Symbol.iterator](),0,false];
            else throw new TypeError(program.portable?'A resumable foreach requires an array.':'Foreach requires an iterable.');break;
          }
          case sfOps.ITER_NEXT:{
            const iterator=frame[sfFrame.env][sfEnv.values][instruction.slot];
            if(iterator[sfIterator.kind]==='array'){
              if(iterator[sfIterator.index]>=iterator[sfIterator.items].length){iterator[sfIterator.closed]=true;frame[sfFrame.pc]=instruction.target;}
              else frame[sfFrame.env][sfEnv.values][instruction.variable]=iterator[sfIterator.items][iterator[sfIterator.index]++];
            }else{const item=iterator[sfIterator.iterator].next();if(item.done){iterator[sfIterator.closed]=true;frame[sfFrame.pc]=instruction.target;}else frame[sfFrame.env][sfEnv.values][instruction.variable]=item.value;}break;
          }
          case sfOps.ITER_CLOSE:this._closeEnvironment(frame[sfFrame.env]);break;
          case sfOps.CUSTOM:{
            let active=true;this._hostReferences=this._ownsValues;
            const wrap=node=>{
              if(node===null)return sfEmptyNode;
              if(Array.isArray(node))return node.map(wrap);
              const handle={...node,kind:node.kind,type:node.type,value:node.value,raw:node.raw,rule:node.rule,tag:node.tag,ruleTag:node.ruleTag,metadata:node.metadata,start:node.start,end:node.end,empty:false};
              if(node.children){const children=node.children.map(wrap);handle.nodes=children.length===1?children[0]:children;handle.expression={tag:node.tag,rule:{name:node.rule}};}
              handle.exec=()=>{if(!active)throw new Error('A grammar callback handle cannot execute after its synchronous callback returns.');return this._fragment(sfInstructionFragments.get(instruction).get(node),frame[sfFrame.env],state);};
              return handle;
            };
            const children=instruction.node.children.map(wrap);let value;
            try{value=instruction.callback(children.length===1?children[0]:children);}finally{active=false;}
            if(value&&typeof value.then==='function')throw new TypeError('Grammar callbacks must complete synchronously.');
            stack.push(this._hostValue(value));break;
          }
          default:throw new Error(`Unknown script opcode ${instruction.op}.`);
        }
      }
    }catch(error){
      for(const frame of state[sfState.frames]){try{this._closeFrame(frame);}catch{/* Preserve the original failure. */}}
      if(error instanceof ScriptError)throw error;throw this._failure(error?.message??String(error),currentInstruction,error);
    }
  }
  _nativeCall(callable,receiver,stack,start,count){
    if(this._ownsValues&&!this._hostReferences){
      this._hostValue(receiver);
      for(let index=0;index<count&&!this._hostReferences;index++)this._hostValue(stack[start+index]);
    }
    let value;
    if(receiver===undefined&&count<4){
      switch(count){
        case 0:value=callable();break;
        case 1:value=callable(stack[start]);break;
        case 2:value=callable(stack[start],stack[start+1]);break;
        case 3:value=callable(stack[start],stack[start+1],stack[start+2]);break;
      }
    }else{const args=new Array(count);for(let index=0;index<count;index++)args[index]=stack[start+index];value=Reflect.apply(callable,receiver,args);}
    if(value&&typeof value.then==='function')throw new TypeError('Native script functions must complete synchronously; suspend with yield or @Decide.');
    return this._hostValue(value);
  }
  _fragment(fragmentId,environment,parent) {
    if(!sfInteger(fragmentId,0,this.program.fragments.length-1))throw new Error('This callback child has no compiled expression.');
    const state=['running',[[-fragmentId-1,0,environment,[],-1]],parent[sfState.output],undefined,parent[sfState.steps],0,null,parent[sfState.uninitialized]];if(this.program.literals.length)state.push(parent[sfState.literals]);
    try{this._drive(state,Math.max(1,this.instructionLimit-(parent[sfState.steps]-this._segmentFirstStep)),true);return state[sfState.result];}
    finally{parent[sfState.steps]=state[sfState.steps];if(this.program.literals.length)parent[sfState.literals]=state[sfState.literals];}
  }
  _encodeState(state){
    const environments=[],closures=[];
    const graph=RF.SnapshotCodec.encodeGraph(state,{onNode:(value,index)=>{
      if(sfEnvironments.has(value))environments.push(index);
      if(sfClosureOwners.has(value)){
        if(sfClosureOwners.get(value)!==this.program)throw new TypeError('A script closure belongs to a different compiled program.');
        closures.push(index);
      }
    }});
    return {state:graph,environments,closures};
  }
  _brandState(payload){
    const sentinel=payload.state[sfState.uninitialized];
    for(const environment of payload.environments){
      sfEnvironments.add(environment);
      for(let slot=0;slot<environment[sfEnv.values].length;slot++)if(environment[sfEnv.values][slot]===sentinel)environment[sfEnv.values][slot]=sfUninitialized;
    }
    payload.state[sfState.uninitialized]=sfUninitialized;
    payload.closures.forEach(value=>{sfClosureOwners.set(value,this.program);Object.freeze(value);});
  }
  _decodeState(encoded,environmentIds,closureIds) {
    sfArray(environmentIds,'Checkpoint environment indices');sfArray(closureIds,'Checkpoint closure indices');
    const nodes=[];
    const decoded=RF.SnapshotCodec.decodeGraph(encoded,{onNode:(value,index)=>{nodes[index]=value;}});
    const resolve=indices=>indices.map(index=>{if(!sfInteger(index,0,nodes.length-1))throw new TypeError('Invalid compiled script checkpoint node index.');return nodes[index];});
    const payload={state:decoded,environments:resolve(environmentIds),closures:resolve(closureIds)};
    const state=payload.state;sfTuple(state,this.program.literals.length?9:8,'state');
    if(this.program.literals.length&&state[sfState.literals]!==null&&(!Array.isArray(state[sfState.literals])||state[sfState.literals].length!==this.program.literals.length))throw new TypeError('Invalid compiled script checkpoint literal pool.');
    if(!['ready','waiting','yielded','finished'].includes(state[sfState.status])||!sfInteger(state[sfState.steps])||!sfInteger(state[sfState.decisionCount])||state[sfState.decisionCount]>state[sfState.steps])throw new TypeError('Invalid compiled script checkpoint state.');
    sfTuple(state[sfState.uninitialized],0,'local sentinel');
    const environments=sfDecodedArray(payload.environments),closures=sfDecodedArray(payload.closures),frames=sfDecodedArray(state[sfState.frames]);sfDecodedArray(state[sfState.output]);
    if(frames.length>this.maxCallDepth)throw new TypeError('Invalid compiled script checkpoint: call stack exceeds the configured maximum depth.');
    if(new Set(environments).size!==environments.length||new Set(closures).size!==closures.length)throw new TypeError('Invalid duplicate checkpoint references.');
    const environmentSet=new Set(environments),closureSet=new Set(closures);
    for(const environment of environments){
      sfTuple(environment,3,'lexical environment');const layout=this.program.layouts[environment[sfEnv.layout]];
      if(!sfInteger(environment[sfEnv.layout],0,this.program.layouts.length-1)||!layout||sfDecodedArray(environment[sfEnv.values]).length!==layout.names.length||
          (layout.parent===null?environment[sfEnv.parent]!==null:!environmentSet.has(environment[sfEnv.parent])||environment[sfEnv.parent][sfEnv.layout]!==layout.parent))throw new TypeError('Invalid compiled script checkpoint lexical environment.');
      if(layout.iterator!==null){const iterator=environment[sfEnv.values][layout.iterator];if(iterator!==state[sfState.uninitialized]){sfTuple(iterator,4,'foreach state');if(iterator[sfIterator.kind]!=='array'||!Array.isArray(iterator[sfIterator.items])||!sfInteger(iterator[sfIterator.index],0,iterator[sfIterator.items].length)||typeof iterator[sfIterator.closed]!=='boolean')throw new TypeError('Invalid compiled script checkpoint foreach state.');}}
    }
    for(const closure of closures){
      sfDecodedFields(closure,['functionId','environment'],'closure');const fn=this.program.functions[closure[sfFn.functionId]];
      if(!sfInteger(closure[sfFn.functionId],1,this.program.functions.length-1)||!environmentSet.has(closure[sfFn.environment])||this.program.layouts[fn.root].parent!==closure[sfFn.environment][sfEnv.layout])throw new TypeError('Invalid compiled script checkpoint closure.');
    }
    for(let index=0;index<frames.length;index++){
      const frame=frames[index];sfTuple(frame,5,'frame');const fn=this.program.functions[frame[sfFrame.functionId]];
      if(!sfInteger(frame[sfFrame.functionId],0,this.program.functions.length-1)||!fn||!sfInteger(frame[sfFrame.pc],1,fn.code.length-1)||!environmentSet.has(frame[sfFrame.env]))throw new TypeError('Invalid compiled script checkpoint frame.');
      const next=fn.code[frame[sfFrame.pc]],previous=fn.code[frame[sfFrame.pc]-1];
      if(next.layout!==frame[sfFrame.env][sfEnv.layout]||sfDecodedArray(frame[sfFrame.stack]).length!==next.stack)throw new TypeError('Invalid compiled script checkpoint stack or scope.');
      let root=frame[sfFrame.env];while(root&&root[sfEnv.layout]!==fn.root)root=root[sfEnv.parent];if(!root)throw new TypeError('Invalid compiled script checkpoint function scope.');
      if(index===0){if(frame[sfFrame.functionId]!==0||frame[sfFrame.returnSlot]!==-1)throw new TypeError('Invalid compiled script checkpoint entry frame.');}
      else{const parent=frames[index-1];if(frame[sfFrame.returnSlot]!==parent[sfFrame.stack].length-1||parent[sfFrame.stack][frame[sfFrame.returnSlot]]!==null)throw new TypeError('Invalid compiled script checkpoint return slot.');}
      if(index<frames.length-1&&previous.op!==sfOps.CALL)throw new TypeError('Invalid compiled script checkpoint call continuation.');
    }
    if(state[sfState.status]==='waiting'||state[sfState.status]==='yielded'){
      if(!frames.length||state[sfState.steps]<1)throw new TypeError('Invalid compiled script checkpoint suspended stack.');
      const pause=state[sfState.pause],frame=frames.at(-1),instruction=this.program.functions[frame[sfFrame.functionId]].code[frame[sfFrame.pc]-1];
      if(state[sfState.status]==='waiting'){
        sfTuple(pause,4,'decision');sfTuple(pause[sfPause.request],3,'decision request');new PlayerDecision(pause[sfPause.request][sfDecision.player],pause[sfPause.request][sfDecision.prompt],pause[sfPause.request][sfDecision.choices]);
        if(pause[sfPause.kind]!=='decision'||pause[sfPause.id]!==state[sfState.decisionCount]||!sfInteger(pause[sfPause.id],1,state[sfState.steps])||instruction.op!==sfOps.DECIDE)throw new TypeError('Invalid compiled script checkpoint decision.');
      }else{sfTuple(pause,4,'yield');if(pause[sfPause.kind]!=='yield'||instruction.op!==sfOps.YIELD)throw new TypeError('Invalid compiled script checkpoint yield.');}
      if(pause[sfPause.slot]!==frame[sfFrame.stack].length-1||frame[sfFrame.stack][pause[sfPause.slot]]!==null)throw new TypeError('Invalid compiled script checkpoint suspension slot.');
    }else if(frames.length||state[sfState.pause]!==null||state[sfState.status]==='ready'&&(state[sfState.steps]!==0||state[sfState.output].length!==0||state[sfState.result]!==undefined||state[sfState.decisionCount]!==0||environments.length||closures.length)||state[sfState.status]==='finished'&&state[sfState.steps]===0)throw new TypeError('Invalid compiled script checkpoint lifecycle.');
    // No supplied object becomes an executable closure until validation finishes.
    this._brandState(payload);
    return state;
  }
  checkpoint() {
    this._assertUsable();if(!this.program.id)throw new Error('Await program.prepare() before creating portable checkpoints.');
    if(!this.program.portable||this.borrowInputs||this.lifetime==='transient')throw new Error('This transient execution does not support portable checkpoints.');
    return {version:2,program:this.program.id,...this._encodeState(this._state)};
  }
  save(){return JSON.stringify(this.checkpoint());}
  _prepareCheckpoint(checkpoint){
    if(this.lifetime==='transient')throw new Error('A transient execution cannot restore checkpoints.');
    const data=typeof checkpoint==='string'?JSON.parse(checkpoint):checkpoint;sfFields(data,['version','program','state','environments','closures']);
    if(data.version!==2||!this.program.id||data.program!==this.program.id)throw new Error('The checkpoint requires the same compiled script and host version.');
    return this._decodeState(data.state,data.environments,data.closures);
  }
  restore(checkpoint){this._assertUsable();if(this.lifetime==='retained')RF.Extensions.assertOperationMutation();const state=this._prepareCheckpoint(checkpoint);if(this._snapshotRevision||RF.Extensions.inTransaction())RF.transaction(()=>this._replaceState(state),{record:false});else this._replaceState(state);return this;}
  get snapshotSources(){this._assertUsable();if(this.lifetime==='transient')throw new Error('A transient execution cannot be tracked by snapshots.');if(!this._snapshotRevision)this._snapshotRevision=new RF.IntegerVariable(`${this.program.name}.continuation`,0);return [this._snapshotRevision];}
  createSnapshotHelper(id){
    this.snapshotSources;
    return new RF.SnapshotHelper(id,{get:()=>this.checkpoint(),prepare:value=>{this._assertUsable();return this._prepareCheckpoint(value);},set:state=>{this._assertUsable();this._replaceState(state);},reversible:true});
  }
  dispose(){
    if(this._disposed)return;if(this._busy)throw new Error('A running script execution cannot be disposed.');
    if(this.lifetime==='retained'){RF.Extensions.assertOperationMutation();RF.Extensions.assertOutsideStateTransaction('Script execution disposal');}
    const errors=[];
    if(this.lifetime==='retained')RF.Extensions.markStateMutation(this);
    for(const frame of this._state[sfState.frames]){try{this._closeFrame(frame);}catch(error){errors.push(error);}}
    try{this._snapshotRevision?.dispose?.();}catch(error){errors.push(error);}
    this._disposed=true;this._state=sfSharedReadyState;this._lastError=null;this._snapshotRevision=null;this._snapshotHelper=null;
    if(errors.length)throw new AggregateError(errors,'Script execution resource disposal failed.');
  }
};
