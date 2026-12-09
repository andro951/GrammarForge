class ScriptCompiler {
  constructor(source, options = {}) {
    this.source = source; this.options = options; this.functions = []; this.layouts = []; this.fragments = [];
    this.hasEffects = false; this.hasCustom = false;this.scriptCalls=[];
  }
  error(message, node) { throw new ScriptError(message, this.source, node?.position ?? 0, this.options.name); }
  layout(parent = null, kind = 'block') {
    const layout = { id: this.layouts.length, parent: parent?.id ?? null, kind, names: [], bindings: new Map(), iterator: null, functionSlots:new Set(), writtenSlots:new Set() };
    this.layouts.push(layout); return layout;
  }
  declare(scope, name, node, { existing = false, hidden = false } = {}) {
    if (!hidden && !sfLocalName.test(name)) this.error(`Local variable '${name}' must begin with a lowercase letter. Uppercase identifiers are registered RF globals.`, node);
    if (scope.bindings.has(name)) {
      if (existing) return scope.bindings.get(name);
      this.error(`Local variable '${name}' is already declared.`, node);
    }
    // Default preserves GrammarForge's explicit no-shadowing rule.
    if (!hidden && !this.options.allowShadowing) {
      for (let parent = scope.parent === null ? null : this.layouts[scope.parent]; parent; parent = parent.parent === null ? null : this.layouts[parent.parent])
        if (parent.bindings.has(name)) this.error(`Variable shadowing is disabled: '${name}'.`, node);
    }
    const slot = scope.names.length; scope.names.push(name); scope.bindings.set(name, slot); return slot;
  }
  resolve(scope, name) {
    let depth = 0;
    for (let current = scope; current; current = current.parent === null ? null : this.layouts[current.parent], depth++)
      if (current.bindings.has(name)) return { depth, slot: current.bindings.get(name) };
    return null;
  }
  bindingScope(scope,address){for(let depth=address.depth;depth;depth--)scope=this.layouts[scope.parent];return scope;}
  markWrite(scope,address){this.bindingScope(scope,address).writtenSlots.add(address.slot);}
  elideEmptyScopes() {
    // Empty statement blocks have no bindings or iterator lifetime to own.
    // Resolve their parent relationships once instead of allocating an empty
    // environment on every loop iteration or function entry.
    const parents=this.layouts.map(layout=>layout.parent);
    const retained=this.layouts.map(layout=>layout.kind!=='block'||layout.names.length!==0);
    const nearest=id=>{while(id!==null&&!retained[id])id=parents[id];return id;};
    const nextParents=parents.map(parent=>nearest(parent));
    const walk=(id,count)=>{while(count--)id=parents[id];return id;};
    const depth=(from,to)=>{let count=0;while(from!==to){from=nextParents[from];count++;}return count;};
    for(const fn of [...this.functions,...this.fragments]){
      const old=fn.code,code=[],positions=new Array(old.length+1);fn.root=nearest(fn.root);
      for(let index=0;index<old.length;index++){
        const instruction=old[index],layout=instruction.layout,nextLayout=nearest(layout);positions[index]=code.length;
        instruction.layout=nextLayout;
        if(instruction.op===sfOps.ENTER){if(!retained[instruction.targetLayout])continue;}
        else if(instruction.op===sfOps.LEAVE){instruction.count=depth(nextLayout,nearest(walk(layout,instruction.count)));if(!instruction.count)continue;}
        else if(instruction.op===sfOps.LOAD||instruction.op===sfOps.STORE)instruction.depth=depth(nextLayout,nearest(walk(layout,instruction.depth)));
        else if(instruction.op===sfOps.UPDATE&&instruction.address)instruction.address.depth=depth(nextLayout,nearest(walk(layout,instruction.address.depth)));
        code.push(instruction);
      }
      positions[old.length]=code.length;
      for(const instruction of code)if(instruction.target!==undefined)instruction.target=positions[instruction.target];
      fn.code=code;
    }
    for(const layout of this.layouts)layout.parent=nextParents[layout.id];
  }
  compile(body, parameters = []) {
    const root = this.layout(null, 'function');
    for (const name of parameters) this.declare(root, name, body);
    const main = { id: 0, name: this.options.name ?? 'Script', parameters: [...parameters], root: root.id, code: [] };
    this.functions.push(main);
    const builder = new ScriptBuilder(this, main, root);
    builder.statement(body); builder.emit(sfOps.CONST, { value: undefined }, 1); builder.emit(sfOps.RETURN, {}, -1);
    for(const {scope,slot} of this.scriptCalls)if(!scope.functionSlots.has(slot)||scope.writtenSlots.has(slot))this.hasEffects=true;
    this.elideEmptyScopes();
    // Portable IR literals belong to the immutable plan, never to the caller.
    // Runs clone the complete literal pool lazily so aliases across literal
    // instructions remain aliases within one execution only.
    const literalSources=[],literalIndices=new Map();
    for(const fn of [...this.functions,...this.fragments])for(const instruction of fn.code){
      const value=instruction.value;
      if(instruction.op===sfOps.CONST&&this.options.portable&&(typeof value==='function'||typeof value==='symbol'||typeof value==='number'&&!Number.isFinite(value)))RF.SnapshotCodec.cloneGraph(value);
      if(instruction.op!==sfOps.CONST||value===null||typeof value!=='object'||!this.options.portable)continue;
      if((value instanceof RF.Fraction||value instanceof RF.BigFraction||value instanceof RF.BigNumber)&&Object.isFrozen(value))continue;
      let index=literalIndices.get(value);if(index===undefined){index=literalSources.length;literalIndices.set(value,index);literalSources.push(value);}
      instruction.literalIndex=index;
    }
    const literals=literalSources.length?sfDeepFreeze(RF.SnapshotCodec.cloneGraph(literalSources)):Object.freeze([]);
    for(const fn of [...this.functions,...this.fragments])for(const instruction of fn.code)if(instruction.literalIndex!==undefined)instruction.value=literals[instruction.literalIndex];
    // Public descriptors contain arrays and integers, never mutable lookup Maps.
    for (const layout of this.layouts) {
      delete layout.bindings;delete layout.functionSlots;delete layout.writtenSlots; Object.freeze(layout.names); Object.freeze(layout);
    }
    for (const fn of [...this.functions, ...this.fragments]) {
      Object.freeze(fn.parameters); fn.code.forEach(instruction=>{if(instruction.address)Object.freeze(instruction.address);Object.freeze(instruction);}); Object.freeze(fn.code); Object.freeze(fn);
    }
    return { functions: Object.freeze(this.functions), layouts: Object.freeze(this.layouts), fragments: Object.freeze(this.fragments), literals,hasEffects: this.hasEffects, hasCustom: this.hasCustom };
  }
}

class ScriptBuilder {
  constructor(compiler, fn, scope) { this.compiler = compiler; this.fn = fn; this.scope = scope; this.depth = 0; this.loops = []; }
  emit(op, fields = {}, delta = 0, node) {
    const instruction = { op, ...fields, position: node?.position ?? 0, stack: this.depth, layout: this.scope.id };
    this.fn.code.push(instruction); this.depth += delta;
    if (this.depth < 0) throw new Error('Compiler operand stack underflow.');
    return this.fn.code.length - 1;
  }
  patch(index, target = this.fn.code.length) { this.fn.code[index].target = target; }
  enter(layout, node) { this.emit(sfOps.ENTER, { targetLayout: layout.id }, 0, node); this.scope = layout; }
  leave(count = 1, node) {
    this.emit(sfOps.LEAVE, { count }, 0, node);
    for (let i = 0; i < count; i++) this.scope = this.compiler.layouts[this.scope.parent];
  }
  predeclare(statements) {
    for (const statement of statements) {
      if (statement.kind === 'function') this.scope.functionSlots.add(this.compiler.declare(this.scope, statement.name, statement, { existing: true }));
      else if (statement.kind === 'list') this.predeclare(statement.statements);
    }
  }
  statement(node) {
    const c = this.compiler;
    if (node.kind === 'list') { this.predeclare(node.statements); for (const statement of node.statements) this.statement(statement); return; }
    if (node.kind === 'block') {
      const scope = c.layout(this.scope); this.enter(scope, node); this.statement(node.body); this.leave(1, node); return;
    }
    if (node.kind === 'declare') {
      const slot = c.declare(this.scope, node.name, node); this.expression(node.value); this.emit(sfOps.INIT, { slot }, -1, node); return;
    }
    if (node.kind === 'assign') {
      if (sfGlobalName.test(node.name)) { this.expression(node.value); this.emit(sfOps.SETGLOBAL, { name: node.name }, -1, node); c.hasEffects = true; return; }
      let address = c.resolve(this.scope, node.name);
      if (!address) {
        if (!node.declare) c.error(`Unresolved local variable '${node.name}'.`, node);
        address = { depth: 0, slot: c.declare(this.scope, node.name, node) };
      }
      c.markWrite(this.scope,address);this.expression(node.value); this.emit(sfOps.STORE, { ...address, initialize: !!node.declare }, -1, node); return;
    }
    if (node.kind === 'expression') { this.expression(node.value,true); this.emit(sfOps.POP, {}, -1, node); return; }
    if (node.kind === 'print') { this.expression(node.value); this.emit(sfOps.PRINT, {}, -1, node); return; }
    if (node.kind === 'return') { this.expression(node.value); this.emit(sfOps.RETURN, {}, -1, node); return; }
    if (node.kind === 'if') {
      this.expression(node.condition); const otherwise = this.emit(sfOps.FALSE, { target: 0 }, -1, node);
      this.statement(node.then);
      if (node.otherwise) { const end = this.emit(sfOps.JUMP, { target: 0 }, 0, node); this.patch(otherwise); this.statement(node.otherwise); this.patch(end); }
      else this.patch(otherwise);
      return;
    }
    if (node.kind === 'while') {
      const condition = this.fn.code.length;
      this.expression(node.condition); const exit = this.emit(sfOps.FALSE, { target: 0 }, -1, node);
      const loop = { scope: this.scope, continueTarget: condition, breaks: [] }; this.loops.push(loop);
      this.statement(node.body); this.emit(sfOps.JUMP, { target: condition }, 0, node);
      this.patch(exit); for (const jump of loop.breaks) this.patch(jump); this.loops.pop(); return;
    }
    if (node.kind === 'foreach') {
      if(c.options.portable===false)c.hasEffects=true;
      this.expression(node.iterable);
      const loopScope = c.layout(this.scope, 'loop');
      const variable = c.declare(loopScope, node.name, node);
      const iterator = c.declare(loopScope, `$iterator${loopScope.id}`, node, { hidden: true }); loopScope.iterator = iterator;
      this.enter(loopScope, node); this.emit(sfOps.ITER_INIT, { slot: iterator }, -1, node);
      const condition = this.fn.code.length;
      const exit = this.emit(sfOps.ITER_NEXT, { slot: iterator, variable, target: 0 }, 0, node);
      const loop = { scope: this.scope, continueTarget: condition, breaks: [] }; this.loops.push(loop);
      this.statement(node.body); this.emit(sfOps.JUMP, { target: condition }, 0, node);
      this.patch(exit); for (const jump of loop.breaks) this.patch(jump);
      this.emit(sfOps.ITER_CLOSE, { slot: iterator }, 0, node); this.leave(1, node); this.loops.pop(); return;
    }
    if (node.kind === 'break' || node.kind === 'continue') {
      const loop = this.loops.at(-1); if (!loop) c.error(`${node.kind} requires an enclosing loop.`, node);
      let count = 0, scope = this.scope;
      while (scope !== loop.scope) { scope = c.layouts[scope.parent]; count++; }
      if (count) this.emit(sfOps.LEAVE, { count }, 0, node);
      const jump = this.emit(sfOps.JUMP, { target: node.kind === 'continue' ? loop.continueTarget : 0 }, 0, node);
      if (node.kind === 'break') loop.breaks.push(jump); return;
    }
    if (node.kind === 'function') {
      const slot = c.declare(this.scope, node.name, node, { existing: true });
      this.scope.functionSlots.add(slot);
      const root = c.layout(this.scope, 'function');
      for (const name of node.parameters) c.declare(root, name, node);
      const fn = { id: c.functions.length, name: node.name, parameters: [...node.parameters], root: root.id, code: [] };
      c.functions.push(fn);
      const builder = new ScriptBuilder(c, fn, root); builder.statement(node.body);
      builder.emit(sfOps.CONST, { value: undefined }, 1, node); builder.emit(sfOps.RETURN, {}, -1, node);
      this.emit(sfOps.CLOSURE, { functionId: fn.id }, 1, node); this.emit(sfOps.STORE, { depth: 0, slot, initialize: true }, -1, node); return;
    }
    c.error(`Unsupported statement kind '${node.kind}'.`, node);
  }
  reference(node, callable = false) {
    const c = this.compiler, address = c.resolve(this.scope, node.name);
    if (sfGlobalName.test(node.name)) { this.emit(sfOps.GLOBAL, { name: node.name }, 1, node);c.hasEffects=true; return; }
    if (address) { this.emit(sfOps.LOAD, { ...address, name: node.name }, 1, node); return; }
    if (callable && sfLocalName.test(node.name)) { this.emit(sfOps.FUNCTION, { name: node.name }, 1, node); return; }
    c.error(`Unresolved local variable '${node.name}'.`, node);
  }
  expression(node,discard=false) {
    const c = this.compiler;
    if (node.kind === 'literal') { if(node.value!==null&&['object','function'].includes(typeof node.value))c.hasEffects=true;this.emit(sfOps.CONST, { value: node.value }, 1, node); return; }
    if (node.kind === 'reference') { this.reference(node); return; }
    if (node.kind === 'unary') { const callback=c.options.operators?.get(node.operation==='-'||node.operation==='+'?node.operation+'#':node.operation);this.expression(node.child); this.emit(sfOps.UNARY, { operation: node.operation,callback }, 0, node);if(callback)c.hasEffects=true;return; }
    if(node.kind==='operator'){
      // The reference evaluates a custom unary selector before its operand,
      // and a binary selector after both operands. Keep that observable order.
      if(node.unary)this.expression(node.operator);
      for(const argument of node.args)this.expression(argument);
      if(!node.unary)this.expression(node.operator);
      const operators=c.options.operators;
      this.emit(sfOps.OPERATOR,{unary:node.unary,lookup:operators?tag=>operators.get(tag):null},-node.args.length,node);c.hasEffects=true;return;
    }
    if (node.kind === 'binary') {
      const callback=c.options.operators?.get(node.operation);
      this.expression(node.left);
      if (!callback&&['&&','||','??'].includes(node.operation)) {
        this.emit(sfOps.DUP, {}, 1, node);
        const end = this.emit(node.operation === '&&' ? sfOps.FALSE : node.operation==='||'?sfOps.TRUE:sfOps.NOTNULL, { target: 0 }, -1, node);
        this.emit(sfOps.POP, {}, -1, node); this.expression(node.right); this.patch(end);
      } else { this.expression(node.right); this.emit(sfOps.BINARY, { operation: node.operation,callback }, -1, node);if(callback)c.hasEffects=true; }
      return;
    }
    if (node.kind === 'conditional') {
      this.expression(node.condition); const otherwise = this.emit(sfOps.FALSE, { target: 0 }, -1, node);
      const before = this.depth; this.expression(node.whenTrue); const end = this.emit(sfOps.JUMP, { target: 0 }, 0, node);
      this.patch(otherwise); this.depth = before; this.expression(node.whenFalse); this.patch(end); return;
    }
    if (node.kind === 'array') { for (const element of node.elements) this.expression(element); this.emit(sfOps.ARRAY, { count: node.elements.length }, 1-node.elements.length, node); return; }
    if (node.kind === 'object') { for (const entry of node.entries) this.expression(entry.value); this.emit(sfOps.OBJECT, { keys: Object.freeze(node.entries.map(entry=>entry.key)) }, 1-node.entries.length, node); return; }
    if (node.kind === 'member') {
      this.expression(node.object); if (node.computed) this.expression(node.property); else this.emit(sfOps.CONST, { value: node.property }, 1, node);
      this.emit(sfOps.MEMBER, {}, -1, node); c.hasEffects=true;return;
    }
    if (node.kind === 'call') {
      const callee = node.callee ?? { kind:'reference',name:node.name,position:node.position };
      const address=callee.kind==='reference'&&!sfGlobalName.test(callee.name)?c.resolve(this.scope,callee.name):null;
      // Only a lexically declared, never reassigned script-function binding is
      // provably local. Parameter/dynamic/native calls remain transactional.
      if(address)c.scriptCalls.push({scope:c.bindingScope(this.scope,address),slot:address.slot});else c.hasEffects=true;
      if(callee.kind==='reference'&&!sfGlobalName.test(callee.name)&&!c.resolve(this.scope,callee.name)){
        if(!sfLocalName.test(callee.name))c.error(`Invalid local function name '${callee.name}'.`,node);
        for(const argument of node.args)this.expression(argument);
        this.emit(sfOps.CALLNAME,{name:callee.name,count:node.args.length},1-node.args.length,node);
        // Host code may replace a builtin before any later execution.
        c.hasEffects=true;
        return;
      }
      if (callee.kind === 'reference') {this.reference(callee, true);if(sfGlobalName.test(callee.name))c.hasEffects=true;}
      else if (callee.kind === 'member') {
        this.expression(callee.object); if (callee.computed) this.expression(callee.property); else this.emit(sfOps.CONST, {value:callee.property},1,node);
        this.emit(sfOps.METHOD, {}, -1, node);
        c.hasEffects=true;
      } else {this.expression(callee);c.hasEffects=true;}
      for (const argument of node.args) this.expression(argument);
      this.emit(sfOps.CALL, { count: node.args.length }, -node.args.length, node); return;
    }
    if (node.kind === 'action') {
      if (!sfName.test(node.name)) c.error(`Invalid action name '${node.name}'.`, node);
      if(node.name!=='Decide'){
        const action=c.options.actions?.get(node.name);
        if(!action)c.error(`Unknown script action '${node.name}'.`,node);
        if(!node.available&&!discard&&!action.returnsValue)c.error(`Script action '${node.name}' does not return a value. Use a getter to read state.`,node);
        if(action.parameters!==null){const minimum=action.parameters.filter(parameter=>!parameter.optional).length;if(node.args.length<minimum||node.args.length>action.parameters.length)c.error(`Invalid number of arguments for '${node.name}'.`,node);}
      }
      for (const argument of node.args) this.expression(argument);
      const op = node.available ? sfOps.AVAILABLE : node.name === 'Decide' ? sfOps.DECIDE : sfOps.ACTION;
      if (op === sfOps.DECIDE && node.args.length !== 3) c.error('Decide requires a player, prompt, and choices.', node);
      this.emit(op, { name: node.name, count: node.args.length }, 1-node.args.length, node);
      if (op === sfOps.ACTION) c.hasEffects = true;
      return;
    }
    if (node.kind === 'yield') { this.expression(node.value); this.emit(sfOps.YIELD, {}, 0, node); return; }
    if (node.kind === 'update') {
      if (!sfGlobalName.test(node.name) && !c.resolve(this.scope, node.name)) c.error(`Unresolved local variable '${node.name}'.`, node);
      const address=c.resolve(this.scope,node.name);if(address)c.markWrite(this.scope,address);
      this.emit(sfOps.UPDATE, { name:node.name, address, operation:node.operation, prefix:node.prefix, unit:RF.Expressions.literal('1',c.options.numericType) }, 1, node);
      if (sfGlobalName.test(node.name)) c.hasEffects = true;
      return;
    }
    if (node.kind === 'custom') {
      c.hasCustom = true; c.hasEffects = true;
      const fragments = new Map();
      const prepare = child => {
        if (child === null) return;
        if (Array.isArray(child)) { child.forEach(prepare); return; }
        if (fragments.has(child)) return;
        const fragment = { id:c.fragments.length, name:'grammar callback', root:this.scope.id, parameters:[], code:[] };
        c.fragments.push(fragment); fragments.set(child, fragment.id);
        const builder = new ScriptBuilder(c, fragment, this.scope);
        if (child.ruleTag === 'stmt' || child.ruleTag === 'block') {
          builder.statement(node.lowerer.statement(child)); builder.emit(sfOps.CONST,{value:undefined},1,node);
        } else builder.expression(node.lowerer.expression(child));
        builder.emit(sfOps.RETURN,{},-1,node);
      };
      node.node.children.forEach(prepare);
      const index=this.emit(sfOps.CUSTOM, { node:node.node, callback:node.callback }, 1, node);
      sfInstructionFragments.set(this.fn.code[index],fragments);return;
    }
    c.error(`Unsupported expression kind '${node.kind}'.`, node);
  }
}
