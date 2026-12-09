const sfProgramIdentities=new WeakMap();
let ScriptProgram = class ScriptProgram {
  constructor(forge,name,source,body,{parameters=[],numericType='number',hostVersion=forge.hostVersion,grammar=null,metadata={},portable=true,allowRecursion=true,allowShadowing=false,identity=null,operators=grammar?.operatorOverrides??grammar?.options.operators}={}) {
    if(typeof name!=='string'||!name.trim()||typeof source!=='string'||typeof hostVersion!=='string')throw new TypeError('A script requires a name, source text, and host version.');
    sfArray(parameters,'Script parameters');if(new Set(parameters).size!==parameters.length||parameters.some(name=>!sfLocalName.test(name)))throw new TypeError('Script parameters must be distinct lowercase identifiers.');
    if(!['number','fraction','bigNumber'].includes(numericType))throw new TypeError('Unknown script numeric domain.');
    const operatorMap=operators?new Map(sfEntries(operators,'Operator overrides')):null;
    if(operatorMap)for(const [tag,callback] of operatorMap)if(!sfOperatorTags.has(tag)||typeof callback!=='function')throw new TypeError(`Invalid operator override '${tag}'.`);
    const plan=new ScriptCompiler(source,{name,numericType,allowShadowing,portable,operators:operatorMap,actions:forge.actions}).compile(body,parameters);
    this.forge=forge;this.name=this.key=name;this.source=source;this.parameters=Object.freeze([...parameters]);this.numericType=numericType;
    this.hostVersion=hostVersion;this.portable=portable;this.allowRecursion=allowRecursion;this.metadata=sfDeepFreeze({...metadata});
    this.functions=plan.functions;this.layouts=plan.layouts;this.fragments=plan.fragments;this.literals=plan.literals;this.hasEffects=plan.hasEffects;this.hasCustom=plan.hasCustom;
    this._identity=JSON.stringify([2,name,source,grammar?.source??'',identity??'',parameters,numericType,hostVersion,portable,allowRecursion,allowShadowing,metadata]);
    sfProgramIdentities.set(this,{id:null,promise:null});Object.freeze(this);
  }
  get id(){return sfProgramIdentities.get(this).id;}
  prepare() {
    const identity=sfProgramIdentities.get(this);
    if(!identity.promise)identity.promise=(async()=>{
      if(!globalThis.crypto?.subtle)throw new Error('Portable script identity requires Web Crypto SHA-256.');
      // Source labels and explicit IR identities are contracts, not a hash of
      // the executable plan. Include lowered instructions/layouts so distinct
      // authored IR or tagged trees cannot share a continuation identity.
      // Callback bodies remain governed by the explicit hostVersion contract.
      // The compiler already owns the instruction/layout schema. Serialize
      // that trusted metadata directly and ask RF to encode only authored
      // values. The one value graph preserves exact atoms, undefined, -0,
      // cycles and aliases without graph-wrapping every PC and slot number.
      const values=[this.literals];
      const describe=fn=>({id:fn.id,root:fn.root,parameters:fn.parameters,code:fn.code.map(instruction=>{
        const row={};for(const key of Object.keys(instruction)){
          if(key==='value'&&instruction.literalIndex!==undefined)continue;
          if(key==='value'||key==='unit'||key==='keys'||key==='node'){
            row[key]=values.length;values.push(key==='node'?sfSyntaxIdentity(instruction.node):instruction[key]);
          }
          else if(typeof instruction[key]==='function')row[key]='host-callback';
          else row[key]=instruction[key];
        }if(sfInstructionFragments.has(instruction))row.fragments=[...sfInstructionFragments.get(instruction).values()];return row;
      })});
      const semantics=this.portable?JSON.stringify({functions:this.functions.map(describe),fragments:this.fragments.map(describe),layouts:this.layouts,values:RF.SnapshotCodec.encodeGraph(values)}):'';
      const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(this._identity+'\n'+semantics));
      identity.id=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');return this;
    })();
    return identity.promise;
  }
  createExecution(options=sfEmptyBindings){return new ScriptExecution(this,options);}
  start(bindings=sfEmptyBindings,options=sfEmptyBindings){return this.createExecution(options).start(bindings);}
  run(bindings=sfEmptyBindings,options=sfEmptyBindings){
    const execution=this.createExecution({...options,lifetime:'transient',measureTime:options.measureTime??options.now!==undefined,captureOutput:options.captureOutput??false});
    let failure=null;
    try{execution.start(bindings);return execution._state[sfState.result];}
    catch(error){failure=error;throw error;}
    finally{try{execution.dispose();}catch(error){if(failure)failure.cleanupError=error;else throw error;}}
  }
  restore(checkpoint,options={}){return this.createExecution(options).restore(checkpoint);}
  load(checkpoint,options={}){return this.restore(checkpoint,options);}
};

let ScriptForge = class ScriptForge {
  constructor(options={},legacyOptions={}) {
    if(options instanceof Grammar)options={...legacyOptions,grammar:options};
    const {globals=RF.Globals,functions={},hostVersion='',context=null,instructionLimit=100000,maxCallDepth=256,grammar=null}=options;
    if(!(globals instanceof RF.GlobalVariableRegistry)||typeof hostVersion!=='string'||!sfInteger(instructionLimit,1)||!sfInteger(maxCallDepth,1))throw new TypeError('Invalid ScriptForge environment.');
    this.globals=globals;this.functions=new Map(sfEntries(functions,'Native functions'));this.hostVersion=hostVersion;this.context=context;this.instructionLimit=instructionLimit;this.maxCallDepth=maxCallDepth;this.grammar=grammar;
    for(const [name,fn] of this.functions)if(!sfLocalName.test(name)||typeof fn!=='function')throw new TypeError('Native functions require lowercase names and callbacks.');
    this.actions=new Map();this.scripts=new Map();this.triggers=new Map();this._ownedGetters=[];this._triggerStack=[];this._disposed=false;
  }
  _assertUsable(){if(this._disposed)throw new Error('ScriptForge is disposed.');}
  defineFunction(name,callback){this._assertUsable();if(!sfLocalName.test(name)||typeof callback!=='function'||this.functions.has(name))throw new Error(`Invalid or duplicate native function '${name}'.`);this.functions.set(name,callback);return ()=>this.functions.get(name)===callback&&this.functions.delete(name);}
  defineAction(name,definition) {
    this._assertUsable();if(!sfName.test(name)||name==='Decide'||this.actions.has(name))throw new Error(`Invalid or duplicate script action '${name}'.`);
    let command,metadata;
    if(definition instanceof RF.Command){command=definition;metadata={command,parameters:null,returnsValue:true};}
    else{
      if(typeof definition==='function')definition={execute:definition};
      if(!definition||!(definition.command instanceof RF.Command)&&typeof definition.execute!=='function'||definition.available!==undefined&&typeof definition.available!=='function')throw new TypeError('An action requires an RF Command or synchronous execute callback.');
      let parameters=definition.parameters??null;
      if(parameters!==null){sfArray(parameters,'Action parameters');let optional=false;for(const parameter of parameters){if(!parameter||typeof parameter.name!=='string'||optional&&!parameter.optional)throw new TypeError('Required action parameters must precede optional parameters.');optional||=!!parameter.optional;}}
      if(parameters!==null)parameters=Object.freeze(parameters.map(parameter=>Object.freeze({...parameter})));
      const minimum=parameters?.filter(parameter=>!parameter.optional).length??0,maximum=parameters?.length??Infinity;
      if(definition.command instanceof RF.Command){
        if(definition.arguments!==undefined&&typeof definition.arguments!=='function'||definition.context!==undefined&&typeof definition.context!=='function'||definition.available!==undefined||definition.execute!==undefined)
          throw new TypeError('Existing commands accept argument/context adapters; command admission and execution remain authoritative.');
        command=definition.command;
        metadata={command,parameters,returnsValue:definition.returnsValue!==false,arguments:definition.arguments,context:definition.context,minimum,maximum};
      }else{
        command=new RF.Command(`script.${name}`,{
        validate:(context,args)=>{
          if(!Array.isArray(args)||args.length<minimum||args.length>maximum)throw new TypeError(`Action '${name}' requires ${minimum===maximum?minimum:`${minimum} to ${maximum}`} arguments.`);
          return definition.available?.(args,context)===false?`Action '${name}' is unavailable.`:true;
        },
        execute:(plan,context,args)=>definition.execute(args,context)
      });
        metadata={command,parameters,returnsValue:definition.returnsValue===true};
      }
    }
    this.actions.set(name,Object.freeze(metadata));return command;
  }
  defineScriptAction(name,action,available=()=>true,description='',parameters=null){return this.defineAction(name,{execute:action,available,description,parameters});}
  _actionContext(execution){return {host:execution?.context??this.context,execution:execution??null,program:execution?.program??null,forge:this};}
  _checkAction(name,execution){
    const action=this.actions.get(name);if(!action)throw new ReferenceError(`Unknown script action '${name}'.`);
    for(const trigger of this._triggerStack)if(this.triggers.get(trigger)?.disallowedActions.has(name))throw new Error(`Attempted to call ${name} during trigger '${trigger}'.`);
    if(execution?.trigger&&this.triggers.get(execution.trigger)?.disallowedActions.has(name))throw new Error(`Attempted to call ${name} during trigger '${execution.trigger}'.`);
    return action;
  }
  _mappedAction(name,action,args,execution){
    const context=this._actionContext(execution);
    if(action.minimum!==undefined&&(!Array.isArray(args)||args.length<action.minimum||args.length>action.maximum))throw new TypeError(`Invalid number of arguments for '${name}'.`);
    if(!action.arguments&&!action.context)return {context,input:args};
    return RF.Extensions.readOperationCalculation(()=>{
      const input=action.arguments?action.arguments(args,context):args,host=action.context?action.context(context):context;
      if(input&&typeof input.then==='function'||host&&typeof host.then==='function')throw new TypeError('Script command adapters must complete synchronously.');
      return {context:host,input};
    },RF.VariableType.RECORD);
  }
  actionAvailable(name,args=[],execution=null){this._assertUsable();const action=this._checkAction(name,execution),mapped=this._mappedAction(name,action,args,execution);return action.command.inspect(mapped.context,mapped.input).allowed;}
  scriptActionAvailable(name,args=[]){return this.actionAvailable(name,args);}
  runAction(name,args=[],execution=null){
    this._assertUsable();const action=this._checkAction(name,execution),mapped=this._mappedAction(name,action,args,execution),receipt=action.command.execute(mapped.context,mapped.input);
    return receipt.result.allowed&&action.returnsValue?receipt.result.result:undefined;
  }
  runScriptAction(name,args=[]){return this.runAction(name,args);}
  defineGetter(name,getter,{type=RF.VariableType.NUMBER}={}){
    this._assertUsable();if(typeof getter!=='function')throw new TypeError('A global getter requires a calculation callback.');
    const variable=new RF.DependentVariable(name,getter,{type}),remove=this.globals.register(name,variable);
    this._ownedGetters.push({remove,variable});return variable;
  }
  compile(name,source,options={}){
    this._assertUsable();if(typeof source!=='string')throw new TypeError('Script source must be a string.');
    const numericType=options.numericType??'number',parts=sfScriptMetadata(source),grammar=options.grammar??this.grammar??sfScriptGrammar(numericType);
    let ast;
    try{ast=grammar.parse(parts.source,{numeric:numericType});if(parts.offset)ast=sfOffsetAst(ast,parts.offset);}
    catch(error){if(parts.offset&&Number.isInteger(error.start??error.position))throw new ScriptError(error.message,source,(error.start??error.position)+parts.offset,name,error);throw error;}
    if(grammar.functions.length)ast=sfOwnSyntax(ast,options.portable!==false);
    const lowerer=new ScriptLowerer(grammar,source,{name,numericType});
    return new ScriptProgram(this,name,source,lowerer.statement(ast),{...options,numericType,grammar,metadata:parts.metadata});
  }
  compileIR(name,body,options={}){
    this._assertUsable();
    if(!options.identity&&!options.source)throw new TypeError('Authored instruction IR requires stable source text or an explicit identity.');
    return new ScriptProgram(this,name,options.source??'',body,options);
  }
  compileTagged(name,ast,{grammar=this.grammar,source='',...options}={}){
    this._assertUsable();
    if(!(grammar instanceof Grammar))throw new TypeError('Tagged compilation requires its Grammar.');
    if(grammar.functions.length)ast=sfOwnSyntax(ast,options.portable!==false);
    const lowerer=new ScriptLowerer(grammar,source,{name,numericType:options.numericType??'number'});
    return new ScriptProgram(this,name,source||JSON.stringify(ast),lowerer.statement(ast),{...options,grammar});
  }
  register(program,{triggers=program.metadata.triggers??['Manual']}={}){
    this._assertUsable();if(!(program instanceof ScriptProgram)||this.scripts.has(program.name))throw new Error('Expected an unregistered ScriptProgram.');
    for(const name of triggers)if(name!=='Manual'&&!this.triggers.has(name))throw new Error(`Unknown script trigger '${name}'.`);
    this.scripts.set(program.name,program);for(const name of triggers)if(name!=='Manual')this.triggers.get(name).scripts.set(program.name,program);return program;
  }
  unregister(name){const program=this.scripts.get(name);if(!program)return false;for(const trigger of this.triggers.values())trigger.scripts.delete(name);this.scripts.delete(name);return true;}
  defineTrigger(name,{event=null,parameters=[],disallowedActions=[]}={}){
    this._assertUsable();if(!sfName.test(name)||name==='Manual'||this.triggers.has(name))throw new Error(`Invalid or duplicate trigger '${name}'.`);
    if(!Array.isArray(parameters)||parameters.some(name=>!sfLocalName.test(name)))throw new TypeError('Trigger parameter names must begin lowercase.');
    const own=event===null;event??=new RF.Actions.Event(`script.${name}`);
    if(typeof event.subscribe!=='function'||typeof event.call!=='function')throw new TypeError('Triggers require an RF Action event.');
    const trigger={name,event,parameters:Object.freeze([...parameters]),disallowedActions:new Set(disallowedActions),scripts:new Map(),fire:bindings=>event.call(bindings)};
    trigger.dispose=event.subscribe(bindings=>{
      this._assertUsable();const entries=sfEntries(bindings??{});
      if(entries.length!==parameters.length||entries.some(([key])=>!parameters.includes(key)))throw new TypeError(`Trigger '${name}' arguments do not match its parameters.`);
      this._triggerStack.push(name);
      try{RF.transaction(()=>{for(const program of trigger.scripts.values())program.run(bindings??{},{forge:this,trigger:name});},{record:false});}
      finally{this._triggerStack.pop();}
    });trigger.owned=own;this.triggers.set(name,trigger);return trigger;
  }
  dispose(){
    if(this._disposed)return;RF.Extensions.assertOperationMutation();RF.Extensions.assertOutsideStateTransaction('ScriptForge disposal');
    for(const trigger of this.triggers.values()){trigger.dispose();if(trigger.owned)trigger.event.dispose();}
    // Registration ownership is separate from variable ownership. RF releases
    // unobserved dependent inputs; callers may still own readers of a getter.
    for(const getter of this._ownedGetters)getter.remove();
    this.triggers.clear();this.actions.clear();this.scripts.clear();this.functions.clear();this._ownedGetters.length=0;this._disposed=true;
  }
};

// Generic grammar execution uses precisely the same compiler and VM as scripts.
Grammar.prototype.compile=function(sourceOrAst,options={}){
  const source=typeof sourceOrAst==='string'?sourceOrAst:options.source??'',ast=typeof sourceOrAst==='string'?this.parse(sourceOrAst,{numeric:options.numericType??'number'}):sourceOrAst;
  const forge=options.forge??new ScriptForge({globals:options.globals??RF.Globals,functions:options.functions??{},hostVersion:options.hostVersion??'',grammar:this});
  return forge.compileTagged(options.name??'Grammar program',ast,{...options,source,grammar:this,allowRecursion:options.allowRecursion??this.allowFunctionRecursion,portable:options.portable??false});
};
Grammar.prototype.exec=function(sourceOrAst,bindings={},options={}){
  const entries=sfEntries(bindings??{}),parameters=entries.map(([name])=>name);
  const program=this.compile(sourceOrAst,{...options,parameters});
  const run=program.start(Object.fromEntries(entries),{context:options.context,borrowInputs:true});
  if(run.status!=='finished')throw new Error('Synchronous grammar execution cannot suspend. Compile a portable program to resume it.');
  this.lastExecution=run;return run.result;
};
Grammar.prototype.replaceOpFunction=function(tag,callback){
  if(!sfOperatorTags.has(tag)||typeof callback!=='function')throw new TypeError(`Invalid operator override '${tag}'.`);
  this.operatorOverrides??=new Map(sfEntries(this.options.operators??{},'Operator overrides'));this.operatorOverrides.set(tag,callback);return this;
};
GF.ScriptForge=ScriptForge;GF.ScriptProgram=ScriptProgram;GF.ScriptExecution=ScriptExecution;GF.ScriptError=ScriptError;GF.PlayerDecision=PlayerDecision;
GF.compileScript=(source,options={})=>{const forge=options.forge??new ScriptForge(options);return forge.compile(options.name??'Script',source,options);};
GF.compileTaggedAst=(ast,options={})=>{const forge=options.forge??new ScriptForge(options);return forge.compileTagged(options.name??'Grammar program',ast,options);};
